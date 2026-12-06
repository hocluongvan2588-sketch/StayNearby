import crypto from 'node:crypto';
import { getConfig } from '@/lib/config';
import { dbQuery } from '@/lib/db';
import { AppError } from '@/lib/errors';

export type OAuthProvider = 'google' | 'apple';

export interface OAuthIdentity {
  provider: OAuthProvider;
  sub: string;
  email: string;
  name: string | null;
}

export interface OAuthState {
  flow: 'popup' | 'redirect';
  returnTo: string;
}

export function isOAuthConfigured(provider: OAuthProvider): boolean {
  const c = getConfig();
  if (provider === 'google') return Boolean(c.googleClientId && c.googleClientSecret);
  return Boolean(
    c.appleClientId &&
      c.appleKeyId &&
      c.appleTeamId &&
      (c.applePrivateKey || c.appleClientSecret),
  );
}

export function callbackUrl(provider: OAuthProvider): string {
  return `${getConfig().appBaseUrl}/api/auth/oauth/${provider}/callback`;
}

/** Signed state carries how to return to the page that started the login. */
export function signOAuthState(state: OAuthState): string {
  const { authSecret } = getConfig();
  const data = Buffer.from(JSON.stringify(state)).toString('base64url');
  const sig = crypto.createHmac('sha256', authSecret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyOAuthState(raw: string | null): OAuthState | null {
  if (!raw) return null;
  const { authSecret } = getConfig();
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', authSecret).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as OAuthState;
    if ((parsed.flow !== 'popup' && parsed.flow !== 'redirect') || typeof parsed.returnTo !== 'string') {
      return null;
    }
    // Only allow same-origin relative paths as return targets.
    // `//host` and `/\host` are protocol-relative URLs, not paths.
    if (
      !parsed.returnTo.startsWith('/') ||
      parsed.returnTo.startsWith('//') ||
      parsed.returnTo.startsWith('/\\')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildAuthorizeUrl(provider: OAuthProvider, state: string): string {
  const c = getConfig();
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: c.googleClientId,
      redirect_uri: callbackUrl('google'),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const params = new URLSearchParams({
    client_id: c.appleClientId,
    redirect_uri: callbackUrl('apple'),
    response_type: 'code',
    scope: 'name email',
    response_mode: 'form_post',
    state,
  });
  return `https://appleid.apple.com/auth/authorize?${params.toString()}`;
}

/** Apple requires a short-lived ES256 client_secret JWT signed with the .p8 key. */
function buildAppleClientSecret(): string {
  const c = getConfig();
  if (c.appleClientSecret) return c.appleClientSecret;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = { alg: 'ES256', kid: c.appleKeyId };
  const payload = { iss: c.appleTeamId, aud: 'https://appleid.apple.com', iat: now, exp: now + 600, sub: c.appleClientId };
  const data = `${b64(header)}.${b64(payload)}`;
  const key = c.applePrivateKey.replace(/\\n/g, '\n');
  const sig = crypto.sign('sha256', Buffer.from(data), key);
  return `${data}.${sig.toString('base64url')}`;
}

async function exchangeGoogle(code: string): Promise<OAuthIdentity> {
  const c = getConfig();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.googleClientId,
      client_secret: c.googleClientSecret,
      redirect_uri: callbackUrl('google'),
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) throw new AppError('UNAUTHORIZED', 'Google sign-in failed.');
  const tokens = (await res.json()) as { access_token?: string };
  if (!tokens.access_token) throw new AppError('UNAUTHORIZED', 'Google sign-in failed.');
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) throw new AppError('UNAUTHORIZED', 'Google sign-in failed.');
  const info = (await infoRes.json()) as { sub?: string; email?: string; name?: string };
  if (!info.sub || !info.email) throw new AppError('VALIDATION_ERROR', 'Google account has no email.');
  return { provider: 'google', sub: info.sub, email: info.email.trim().toLowerCase(), name: info.name ?? null };
}

function decodeIdToken(idToken: string): { sub?: string; email?: string; name?: string } {
  const parts = idToken.split('.');
  if (parts.length < 2) return {};
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
  } catch {
    return {};
  }
}

async function exchangeApple(code: string): Promise<OAuthIdentity> {
  const c = getConfig();
  const res = await fetch('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.appleClientId,
      client_secret: buildAppleClientSecret(),
      redirect_uri: callbackUrl('apple'),
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) throw new AppError('UNAUTHORIZED', 'Apple sign-in failed.');
  const tokens = (await res.json()) as { id_token?: string };
  if (!tokens.id_token) throw new AppError('UNAUTHORIZED', 'Apple sign-in failed.');
  const claims = decodeIdToken(tokens.id_token);
  if (!claims.sub) throw new AppError('UNAUTHORIZED', 'Apple sign-in failed.');
  const email = (claims.email || '').trim().toLowerCase();
  return {
    provider: 'apple',
    sub: claims.sub,
    // Apple may hide the address; never store a fake one that could collide.
    email: email || `apple-${claims.sub}@privaterelay.invalid`,
    name: claims.name ?? null,
  };
}

export async function exchangeCode(provider: OAuthProvider, code: string): Promise<OAuthIdentity> {
  if (provider === 'google') return exchangeGoogle(code);
  return exchangeApple(code);
}

/**
 * Reuse the existing users table: match by provider identity first, then by
 * email (link the provider to the existing account), else create a guest row
 * with a NULL password hash.
 */
export async function upsertOAuthUser(identity: OAuthIdentity): Promise<string> {
  const byIdentity = await dbQuery<{ id: string }>(
    'SELECT id FROM users WHERE oauth_provider = $1 AND oauth_sub = $2',
    [identity.provider, identity.sub],
  );
  if (byIdentity.rows[0]) return byIdentity.rows[0].id;

  const byEmail = await dbQuery<{ id: string }>('SELECT id FROM users WHERE LOWER(email) = $1', [
    identity.email,
  ]);
  if (byEmail.rows[0]) {
    await dbQuery('UPDATE users SET oauth_provider = $1, oauth_sub = $2 WHERE id = $3', [
      identity.provider,
      identity.sub,
      byEmail.rows[0].id,
    ]);
    return byEmail.rows[0].id;
  }

  const id = crypto.randomUUID();
  const fullName = (identity.name || identity.email.split('@')[0] || 'Stayora guest').slice(0, 80);
  await dbQuery(
    `INSERT INTO users (id, email, password_hash, full_name, role, nationality, crm_stage, oauth_provider, oauth_sub)
     VALUES ($1,$2,NULL,$3,'nomad','International','lead',$4,$5)`,
    [id, identity.email, fullName, identity.provider, identity.sub],
  );
  return id;
}
