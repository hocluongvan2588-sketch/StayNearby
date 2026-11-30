import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser, SESSION_COOKIE_NAME, sessionCookieOptions, createSessionCookieValue } from '@/lib/auth/session';
import { dbQuery } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { consumeSharedRateLimit } from '@/lib/rate-limit-store';
import { generateTotpSecret, totpProvisioningUri, verifyTotp } from '@/lib/totp';

/**
 * Admin MFA enrolment (P9B P1-06).
 *
 * `POST` starts enrolment: generates a secret and returns it **once**, with an
 * `otpauth://` URI for the authenticator app. `PATCH` confirms a code and, on
 * success, re-issues the session cookie with the MFA claim so the BOS opens.
 *
 * Both routes deliberately require only `role === 'admin'` (not the module
 * permission check), because an unenrolled admin has a restricted session that
 * must still be able to reach this screen.
 */

const startSchema = z.object({ action: z.literal('start') });
const confirmSchema = z.object({
  action: z.literal('confirm'),
  code: z.string().min(6).max(10),
});

async function requireAdminUser() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'admin') {
    throw new AppError('UNAUTHORIZED', 'Administrator sign-in required.', 401);
  }
  return user;
}

export async function POST(req: Request) {
  try {
    const user = await requireAdminUser();
    const parsed = startSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid enrolment payload.');
    }

    const existing = await dbQuery<{ mfa_enabled_at: string | null }>(
      'SELECT mfa_enabled_at FROM users WHERE id = $1',
      [user.id],
    );
    if (existing.rows[0]?.mfa_enabled_at) {
      throw new AppError('CONFLICT', 'MFA is already enabled for this account.', 409);
    }

    const secret = generateTotpSecret();
    await dbQuery('UPDATE users SET mfa_secret = $2, mfa_enabled_at = NULL WHERE id = $1', [
      user.id,
      secret,
    ]);

    return okJson({
      secret,
      otpauthUrl: totpProvisioningUri({ secret, account: user.email }),
      // Manual entry fallback for apps that cannot scan.
      issuer: 'VietNomad Stays',
      account: user.email,
    });
  } catch (err) {
    return errJson(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireAdminUser();
    const parsed = confirmSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Enter the 6-digit code from your authenticator app.');
    }

    const limit = await consumeSharedRateLimit({
      bucket: `mfa-enrol:${user.id}`,
      rule: { prefix: 'mfa-enrol', windowSec: 60, max: 8 },
    });
    if (!limit.ok) {
      throw new AppError('RATE_LIMITED', 'Too many attempts. Try again in a minute.', 429);
    }

    const res = await dbQuery<{ mfa_secret: string | null; mfa_enabled_at: string | null }>(
      'SELECT mfa_secret, mfa_enabled_at FROM users WHERE id = $1',
      [user.id],
    );
    const row = res.rows[0];
    if (!row?.mfa_secret) {
      throw new AppError('CONFLICT', 'Start enrolment first.', 409);
    }
    if (row.mfa_enabled_at) {
      throw new AppError('CONFLICT', 'MFA is already enabled for this account.', 409);
    }

    const verified = verifyTotp(row.mfa_secret, parsed.data.code);
    if (!verified.ok) {
      throw new AppError('MFA_INVALID', 'That code is not valid. Check your device clock and retry.', 401);
    }

    await dbQuery(
      'UPDATE users SET mfa_enabled_at = NOW(), mfa_last_step = $2 WHERE id = $1',
      [user.id, verified.step ?? 0],
    );

    const response = NextResponse.json({ ok: true, mfaEnabled: true });
    // New cookie carries the MFA claim; the old restricted cookie keeps working
    // only for this screen.
    response.cookies.set(
      SESSION_COOKIE_NAME,
      createSessionCookieValue(user.id, { mfa: true }),
      sessionCookieOptions(),
    );
    return response;
  } catch (err) {
    return errJson(err);
  }
}
