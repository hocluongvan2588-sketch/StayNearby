import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { getConfig } from '@/lib/config';
import { dbQuery, toNum } from '@/lib/db';
import { AppError } from '@/lib/errors';
import type { CurrencyCode, Locale } from '@/lib/i18n';
import { parseCurrency, parseLocale } from '@/lib/i18n';
import { effectiveMembershipTier, membershipState } from '@/lib/membership';

export const SESSION_COOKIE_NAME = 'vietnomad_session';

export type UserRole = 'nomad' | 'host' | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  nationality: string;
  preferredLocale: Locale;
  preferredCurrency: CurrencyCode;
  /**
   * The tier this session may act on. A Nomad Pass that has run out reads as
   * `free` here, so no screen offers a benefit the guest no longer has; see
   * `membershipLapsed` for telling the two apart.
   */
  membershipTier: 'free' | 'premium';
  membershipExpiresAt: string | null;
  /**
   * True when the account holds a pass whose twelve months have run out. The
   * guest is told and offered renewal instead of being shown the copy written
   * for someone who never bought one.
   */
  membershipLapsed?: boolean;
  rewardCreditVnd: number;
  vatTaxId: string | null;
  phone: string | null;
  /**
   * P9B P1-06 — true only when this session passed the second factor (or the
   * account has no MFA requirement). Admin surfaces refuse sessions without it.
   */
  mfaVerified?: boolean;
}

interface TokenPayload {
  uid: string;
  /** Issued at (ms). Used to invalidate sessions after a secret rotation. */
  iat: number;
  exp: number;
  /** Second factor satisfied for this session (absent = not verified). */
  mfa?: boolean;
}

function signToken(payload: TokenPayload): string {
  const { authSecret } = getConfig();
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', authSecret)
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const { authSecret } = getConfig();
  const expectedSig = crypto
    .createHmac('sha256', authSecret)
    .update(data)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as TokenPayload;
    if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    // Rotation: AUTH_SESSIONS_VALID_FROM invalidates every token issued before
    // it (e.g. after a leaked secret is replaced). Tokens minted before `iat`
    // existed are treated as older than any rotation cut-off.
    const validFrom = getConfig().authSessionsValidFrom;
    if (validFrom > 0) {
      const issuedAt = typeof parsed.iat === 'number' ? parsed.iat : 0;
      if (issuedAt < validFrom) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

export function createSessionCookieValue(userId: string, options?: { mfa?: boolean }): string {
  const now = Date.now();
  return signToken({
    uid: userId,
    iat: now,
    exp: now + 1000 * SESSION_TTL_SECONDS,
    ...(options?.mfa ? { mfa: true } : {}),
  });
}

/** Cookie attributes for the session token (Secure outside local dev). */
export function sessionCookieOptions(): {
  httpOnly: true;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
  secure: boolean;
} {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: getConfig().secureCookies,
  };
}

export async function loadUserById(userId: string): Promise<SessionUser | null> {
  const res = await dbQuery<{
    id: string;
    email: string;
    full_name: string;
    role: UserRole;
    nationality: string;
    preferred_locale: string;
    preferred_currency: string;
    membership_tier: 'free' | 'premium';
    membership_expires_at: string | Date | null;
    reward_credit_vnd: string | number;
    vat_tax_id: string | null;
    phone: string | null;
  }>(
    `SELECT id, email, full_name, role, nationality, preferred_locale, preferred_currency,
            membership_tier, membership_expires_at, reward_credit_vnd, vat_tax_id, phone
     FROM users
     WHERE id = $1`,
    [userId]
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    nationality: row.nationality,
    preferredLocale: parseLocale(row.preferred_locale),
    preferredCurrency: parseCurrency(row.preferred_currency),
    // A membership is a period, not a flag: read the stored tier through its
    // expiry so an expired pass cannot keep earning reward credit or VAT-free
    // invoices. The money path enforces the same rule where it prices a booking
    // (src/modules/bookings.ts), so the two can never disagree.
    membershipTier: effectiveMembershipTier(row.membership_tier, row.membership_expires_at),
    membershipLapsed:
      membershipState(row.membership_tier, row.membership_expires_at) === 'lapsed',
    membershipExpiresAt: row.membership_expires_at
      ? new Date(row.membership_expires_at).toISOString()
      : null,
    rewardCreditVnd: toNum(row.reward_credit_vnd, 0),
    vatTaxId: row.vat_tax_id,
    phone: row.phone,
    mfaVerified: false,
  };
}

/**
 * Verifies a raw session cookie value (signature, expiry, rotation cut-off).
 * Exposed so the auth guarantees can be tested without a Next request context.
 */
export function verifySessionCookieValue(raw: string): TokenPayload | null {
  return verifyToken(raw);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;
  const payload = verifyToken(raw);
  if (!payload) return null;
  const user = await loadUserById(payload.uid);
  if (!user) return null;
  // Session claims are authoritative for MFA: a stolen cookie cannot upgrade
  // itself, and enrolment hands out a fresh cookie with the flag set.
  return { ...user, mfaVerified: payload.mfa === true };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new AppError('UNAUTHORIZED', 'Please sign in to continue.');
  }
  return user;
}

export async function requireRole(roles: UserRole | UserRole[]): Promise<SessionUser> {
  const user = await requireUser();
  const allowed = Array.isArray(roles) ? roles : [roles];
  if (!allowed.includes(user.role)) {
    throw new AppError('FORBIDDEN', 'Your account role cannot access this workspace.');
  }
  return user;
}
