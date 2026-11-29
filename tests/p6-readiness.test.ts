/**
 * P6 §5 — Production readiness guardrails that must never regress:
 * health probe, fail-closed cron auth, constant-time secret comparison,
 * demo-data guard and the env contract.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as healthCheck } from '@/app/api/health/route';
import { assertCronAuthorized } from '@/lib/cron-auth';
import { closeDb, ensureDbReady, resolveBootstrapFlags } from '@/lib/db';
import { errJson, redactForLog } from '@/lib/http';
import { secureCompare } from '@/lib/secure-compare';

let tempDir: string;

const req = (headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/health', { headers });

/** NODE_ENV is typed read-only; tests still need to simulate a production boot. */
const env = process.env as Record<string, string | undefined>;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p6-readiness-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P6 production readiness', () => {
  it('reports a migrated schema on the health probe without leaking anything sensitive', async () => {
    const res = await healthCheck();
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.schema).toBe('migrated');
    expect(['pglite', 'postgres']).toContain(body.dbMode);
    const raw = JSON.stringify(body);
    expect(raw).not.toMatch(/postgres:\/\//);
    expect(raw).not.toMatch(/secret|password|token/i);
  });

  it('redacts guest PII before an API error reaches the logs', () => {
    const message =
      'duplicate key value violates unique constraint "users_email_key" Key (email)=(elena.vance+test@example.com) already exists; phone +84 912 345 678; card 4111111111111111';
    const redacted = redactForLog(message);
    expect(redacted).not.toMatch(/elena\.vance/);
    expect(redacted).not.toMatch(/@example\.com/);
    expect(redacted).not.toMatch(/912 345 678/);
    expect(redacted).not.toMatch(/4111111111111111/);
    expect(redacted).toContain('[email]');
    expect(redacted).toContain('[number]');
  });

  it('routes unexpected API errors through the redacting log sink', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = errJson(new Error('duplicate key value: Key (email)=(a.guest@example.com) already exists'));
      expect(res.status).toBe(500);
      const logged = spy.mock.calls.flat().map(String).join(' ');
      expect(logged).not.toContain('a.guest@example.com');
      expect(logged).toContain('[email]');
      const body = (await res.json()) as { ok: boolean; error: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('INTERNAL_ERROR');
    } finally {
      spy.mockRestore();
    }
  });

  it('compares shared secrets in constant time and rejects empties', () => {
    expect(secureCompare('s3cret-token', 's3cret-token')).toBe(true);
    expect(secureCompare('s3cret-token', 's3cret-toke')).toBe(false);
    expect(secureCompare('s3cret-token', 's3cret-token2')).toBe(false);
    expect(secureCompare('', 's3cret-token')).toBe(false);
    expect(secureCompare(null, 's3cret-token')).toBe(false);
    expect(secureCompare('anything', '')).toBe(false);
  });

  it('disables cron endpoints in production when CRON_SECRET is missing', () => {
    const previous = process.env.NODE_ENV;
    const previousSecret = process.env.CRON_SECRET;
    const previousAuthSecret = process.env.AUTH_SECRET;
    try {
      env.NODE_ENV = 'production';
      // P9A/P9B: production refuses to boot without a strong AUTH_SECRET and an
      // https public URL, so provide both to reach the cron-specific check.
      process.env.AUTH_SECRET = 'F'.repeat(48);
      process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
      delete process.env.NEXT_PHASE;
      delete process.env.CRON_SECRET;
      expect(() => assertCronAuthorized(req())).toThrow(/CRON_SECRET is not configured/i);
    } finally {
      env.NODE_ENV = previous;
      if (previousSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previousSecret;
      if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = previousAuthSecret;
      if (!env.NEXT_PUBLIC_APP_URL) delete process.env.NEXT_PUBLIC_APP_URL;
    }
  });

  it('accepts only the configured cron bearer token', () => {
    const previous = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = 'cron-secret-123';
      expect(() =>
        assertCronAuthorized(req({ authorization: 'Bearer cron-secret-123' })),
      ).not.toThrow();
      expect(() => assertCronAuthorized(req({ authorization: 'Bearer nope' }))).toThrow(
        /Invalid cron authorization token/i,
      );
      expect(() => assertCronAuthorized(req())).toThrow(/Invalid cron authorization token/i);
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previous;
    }
  });

  it('keeps demo fixtures and implicit migrations off in production', () => {
    const previousEnv = process.env.NODE_ENV;
    const previousSeed = process.env.DB_SEED_DEMO;
    const previousMigrate = process.env.DB_AUTO_MIGRATE;
    try {
      env.NODE_ENV = 'production';
      delete process.env.DB_SEED_DEMO;
      delete process.env.DB_AUTO_MIGRATE;
      const flags = resolveBootstrapFlags();
      expect(flags.isProduction).toBe(true);
      expect(flags.allowDemoSeed).toBe(false);
      expect(flags.autoMigrate).toBe(false);

      process.env.DB_SEED_DEMO = '1';
      expect(resolveBootstrapFlags().allowDemoSeed).toBe(true);

      env.NODE_ENV = 'development';
      delete process.env.DB_SEED_DEMO;
      expect(resolveBootstrapFlags().allowDemoSeed).toBe(true);
    } finally {
      env.NODE_ENV = previousEnv;
      if (previousSeed === undefined) delete process.env.DB_SEED_DEMO;
      else process.env.DB_SEED_DEMO = previousSeed;
      if (previousMigrate === undefined) delete process.env.DB_AUTO_MIGRATE;
      else process.env.DB_AUTO_MIGRATE = previousMigrate;
    }
  });
});
