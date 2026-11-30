/**
 * `DATABASE_URL` diagnostics.
 *
 * A past deployment died with `TypeError: Invalid URL` from a minified chunk
 * because the variable still held the placeholder copied from the Supabase
 * docs. The error must name the variable and the fix, and must never print the
 * password.
 */
import { describe, expect, it } from 'vitest';
import { parseDatabaseUrl } from '@/lib/db';

const PLACEHOLDER =
  'postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require';

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('expected the call to throw');
}

describe('parseDatabaseUrl', () => {
  it('explains a documentation placeholder instead of throwing a bare TypeError', () => {
    const message = messageOf(() => parseDatabaseUrl(PLACEHOLDER));
    expect(message).toMatch(/DATABASE_URL is unusable/i);
    expect(message).toMatch(/placeholder/i);
    expect(message).toMatch(/Transaction pooler/i);
    // Never mirrors the value (it can carry a real password later on).
    expect(message).not.toContain('aws-0-');
    expect(message).not.toContain('pooler.supabase.com');
  });

  it('accepts the real transaction-pooler URL', () => {
    const parsed = parseDatabaseUrl(
      'postgresql://app_rw.secret:pass%23word@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require',
    );
    expect(parsed.protocol).toBe('postgresql:');
    expect(parsed.hostname).toBe('aws-0-ap-southeast-1.pooler.supabase.com');
    expect(parsed.port).toBe('6543');
    expect(parsed.username).toBe('app_rw.secret');
    expect(parsed.searchParams.get('sslmode')).toBe('require');
  });

  it('flags an unencoded "#" in the password', () => {
    const message = messageOf(() =>
      parseDatabaseUrl('postgresql://app_rw:p#ss@db.example.com:6543/postgres'),
    );
    expect(message).toMatch(/%23/);
  });

  it('rejects an empty value and a non-postgres scheme', () => {
    expect(messageOf(() => parseDatabaseUrl(''))).toMatch(/it is empty/i);
    expect(messageOf(() => parseDatabaseUrl('mysql://user:pw@host:3306/db'))).toMatch(
      /expected a postgres:\/\/ URL/i,
    );
  });

  it('rejects a malformed string with the expected shape', () => {
    const message = messageOf(() => parseDatabaseUrl('not a connection string'));
    expect(message).toMatch(/not a valid URL/i);
    expect(message).toMatch(/postgresql:\/\//i);
  });

  it('marks the failure as an unconfigured deployment (503, not a 500)', () => {
    try {
      parseDatabaseUrl(PLACEHOLDER);
    } catch (err) {
      expect((err as { code?: string }).code).toBe('UNCONFIGURED');
      expect((err as { status?: number }).status).toBe(503);
    }
  });
});
