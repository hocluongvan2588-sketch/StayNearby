import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyPassword } from '@/lib/auth/password';
import { createSessionCookieValue, SESSION_COOKIE_NAME, sessionCookieOptions } from '@/lib/auth/session';
import { getConfig } from '@/lib/config';
import { dbQuery } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { errJson } from '@/lib/http';
import { consumeSharedRateLimit } from '@/lib/rate-limit-store';
import { verifyTotp } from '@/lib/totp';

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  /** P9B P1-06 — TOTP code, required once the account enrolled MFA. */
  totp: z.string().min(6).max(10).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Please enter a valid email and password.');
    }

    const email = parsed.data.email.trim().toLowerCase();
    const userRes = await dbQuery<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: string;
      mfa_secret: string | null;
      mfa_enabled_at: string | null;
      mfa_last_step: string | number | null;
    }>(
      `SELECT id, email, password_hash, full_name, role, mfa_secret, mfa_enabled_at, mfa_last_step
       FROM users WHERE LOWER(email) = $1`,
      [email],
    );

    const user = userRes.rows[0];
    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      throw new AppError('UNAUTHORIZED', 'Invalid email or password.');
    }

    const cfg = getConfig();
    const mfaRequired =
      user.role === 'admin' && (cfg.adminMfaRequired || Boolean(user.mfa_enabled_at));

    if (mfaRequired && user.mfa_enabled_at && user.mfa_secret) {
      // Second factor: a correct password alone must never mint an admin session.
      const attempt = await consumeSharedRateLimit({
        bucket: `mfa:${user.id}`,
        rule: { prefix: 'mfa', windowSec: 60, max: 8 },
      });
      if (!attempt.ok) {
        throw new AppError('RATE_LIMITED', 'Too many verification attempts. Try again shortly.', 429);
      }
      if (!parsed.data.totp) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: 'MFA_REQUIRED',
              message: 'Enter the 6-digit code from your authenticator app.',
            },
          },
          { status: 401 }
        );
      }
      const verified = verifyTotp(user.mfa_secret, parsed.data.totp);
      const lastStep = user.mfa_last_step === null ? 0 : Number(user.mfa_last_step);
      if (!verified.ok || (verified.step ?? 0) <= lastStep) {
        // Same code cannot be replayed within its 30-second window.
        throw new AppError('MFA_INVALID', 'That code is not valid. Try the current one.', 401);
      }
      await dbQuery('UPDATE users SET mfa_last_step = $2 WHERE id = $1', [user.id, verified.step]);
    }

    // Only an enrolled account can hold an MFA-verified session. An admin who
    // has not enrolled gets a restricted session that can reach /admin/security
    // and nothing else in the BOS.
    const token = createSessionCookieValue(user.id, { mfa: Boolean(user.mfa_enabled_at) });
    const setupRequired = user.role === 'admin' && cfg.adminMfaRequired && !user.mfa_enabled_at;
    const res = NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
      },
      // Admin must finish TOTP enrolment before the console opens.
      mfaSetupRequired: setupRequired,
    });
    // Secure outside local dev; attributes come from one place so a new login
    // route can never ship without them.
    res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return res;
  } catch (err) {
    return errJson(err);
  }
}
