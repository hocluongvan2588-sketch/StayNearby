/**
 * P9A — session secret handling (regression tests for P9 P0-05 AUTH_SECRET).
 *
 * Before the fix the app fell back to a hard-coded development secret when
 * AUTH_SECRET was missing, so a production deploy without the variable shipped
 * a publicly known signing key: anyone could mint an admin cookie.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertAuthSecretReady, getConfig } from '@/lib/config';
import {
  createSessionCookieValue,
  sessionCookieOptions,
  verifySessionCookieValue,
} from '@/lib/auth/session';

let tempDir: string;
const env = { ...process.env };

/** `NODE_ENV` is typed read-only by Next; tests still need to switch modes. */
function setNodeEnv(value: 'production' | 'test' | 'development') {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in env)) delete process.env[key];
  }
  Object.assign(process.env, env);
}

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p9a-auth-'));
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/test';
});

afterAll(() => {
  restoreEnv();
  rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  restoreEnv();
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/test';
  delete process.env.AUTH_SECRET;
  delete process.env.AUTH_SESSIONS_VALID_FROM;
  delete process.env.VERCEL;
  // P9B P1-10 — production also refuses to boot without an https public URL.
  process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
  delete process.env.NEXT_PHASE;
});

describe('P9A — AUTH_SECRET fails closed in production', () => {
  it('refuses to boot in production without AUTH_SECRET', () => {
    setNodeEnv('production');
    // Importing config is fine (the build machine needs no secret)…

    expect(getConfig().appBaseUrl).toBeTruthy();
    // …but the health probe / any signing attempt fails closed.
    expect(() => assertAuthSecretReady()).toThrow(/AUTH_SECRET is required in production/i);
    expect(() => getConfig().authSecret).toThrow(/AUTH_SECRET is required in production/i);
  });

  it('refuses a placeholder or short secret in production', () => {
    setNodeEnv('production');
    delete process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = 'changeme';
    expect(() => assertAuthSecretReady()).toThrow(/too weak for production/i);
    process.env.AUTH_SECRET = 'dev-secret';
    expect(() => assertAuthSecretReady()).toThrow(/too weak for production/i);
  });

  it('accepts a strong secret and marks cookies Secure on https', () => {
    setNodeEnv('production');
    process.env.AUTH_SECRET = 'A'.repeat(48);
    process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
    expect(() => assertAuthSecretReady()).not.toThrow();
    const config = getConfig();
    expect(config.authSecret).toBe('A'.repeat(48));
    expect(config.secureCookies).toBe(true);
    expect(sessionCookieOptions().secure).toBe(true);
    expect(sessionCookieOptions().httpOnly).toBe(true);
  });

  it('never ships a hard-coded fallback secret in source', () => {
    const sessionSource = readFileSync(join(process.cwd(), 'src/lib/auth/session.ts'), 'utf-8');
    const configSource = readFileSync(join(process.cwd(), 'src/lib/config.ts'), 'utf-8');
    for (const source of [sessionSource, configSource]) {
      expect(source).not.toMatch(/['"`](vietnomad|staynearby)[-_]?(dev|default|fallback)?[-_]?secret['"`]/i);
      expect(source).not.toMatch(/process\.env\.AUTH_SECRET\s*\|\|/);
    }
  });

  it('generates a distinct random key outside production instead of a constant', () => {
    setNodeEnv('test');
    delete process.env.AUTH_SECRET;
    // Fresh module instance so the cached dev secret does not hide the check.
    const first = getConfig().authSecret;
    expect(first.length).toBeGreaterThanOrEqual(32);
    expect(getConfig().authSecret).toBe(first); // stable within the instance
    const raw = readFileSync(join(process.cwd(), '.data', '.auth-secret-dev'), 'utf-8').trim();
    expect(raw).toBe(first);
    expect(raw).not.toMatch(/vietnomad|staynearby/i);
  });
});

describe('P9A — session rotation cut-off', () => {
  it('invalidates every token issued before AUTH_SESSIONS_VALID_FROM', () => {
    setNodeEnv('test');
    process.env.AUTH_SECRET = 'B'.repeat(48);

    const oldToken = createSessionCookieValue('11111111-1111-1111-1111-111111111111');
    expect(verifySessionCookieValue(oldToken)).not.toBeNull();

    // Rotate the secret's generation cut-off into the future: the cookie that
    // was valid a moment ago must be rejected without touching the DB.
    process.env.AUTH_SESSIONS_VALID_FROM = new Date(Date.now() + 60_000).toISOString();
    expect(verifySessionCookieValue(oldToken)).toBeNull();

    const freshToken = createSessionCookieValue('11111111-1111-1111-1111-111111111111');
    expect(verifySessionCookieValue(freshToken)).toBeNull(); // issued before the cut-off too
  });

  it('keeps tokens valid when no rotation cut-off is configured', () => {
    setNodeEnv('test');
    process.env.AUTH_SECRET = 'C'.repeat(48);
    const token = createSessionCookieValue('22222222-2222-2222-2222-222222222222');
    expect(verifySessionCookieValue(token)?.uid).toBe('22222222-2222-2222-2222-222222222222');
  });

  it('rejects a token signed with a different secret and a tampered payload', () => {
    setNodeEnv('test');
    process.env.AUTH_SECRET = 'D'.repeat(48);
    const token = createSessionCookieValue('33333333-3333-3333-3333-333333333333');

    process.env.AUTH_SECRET = 'E'.repeat(48);
    expect(verifySessionCookieValue(token)).toBeNull();

    process.env.AUTH_SECRET = 'D'.repeat(48);
    const [body, sig] = token.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as Record<string, unknown>;
    const forged = Buffer.from(
      JSON.stringify({ ...payload, uid: '44444444-4444-4444-4444-444444444444' }),
    ).toString('base64url');
    expect(verifySessionCookieValue(`${forged}.${sig}`)).toBeNull();
  });
});
