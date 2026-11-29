import { dbQuery } from '@/lib/db';
import { consumeRateLimit, type RateLimitResult, type RateLimitRule } from '@/lib/rate-limit';

/**
 * Shared (database-backed) rate limiting for the endpoints that actually defend
 * an account: login, registration, password reset, MFA.
 *
 * The in-memory limiter in `rate-limit.ts` still guards the generic API surface
 * from the proxy (it is edge-safe and cheap), but per-instance counters are
 * worthless against credential stuffing spread across lambdas — that is P9B
 * P1-06. Postgres is already a hard dependency of every one of these routes, so
 * a one-row-per-bucket table costs nothing and needs no new vendor.
 *
 * Failure policy: if the store cannot be reached we fall back to the in-process
 * limiter. Failing closed here would take down login during a database blip,
 * and login already needs the database to verify the password.
 */

export interface SharedRateLimitOptions {
  bucket: string;
  rule: RateLimitRule;
}

export async function consumeSharedRateLimit(
  options: SharedRateLimitOptions,
): Promise<RateLimitResult & { store: 'db' | 'memory' }> {
  const { bucket, rule } = options;
  try {
    const res = await dbQuery<{ hits: number; window_start: string }>(
      `INSERT INTO rate_limit_buckets (bucket, window_start, hits)
       VALUES ($1, NOW(), 1)
       ON CONFLICT (bucket) DO UPDATE SET
         hits = CASE
           WHEN rate_limit_buckets.window_start <= NOW() - ($2 || ' seconds')::interval THEN 1
           ELSE rate_limit_buckets.hits + 1
         END,
         window_start = CASE
           WHEN rate_limit_buckets.window_start <= NOW() - ($2 || ' seconds')::interval THEN NOW()
           ELSE rate_limit_buckets.window_start
         END
       RETURNING hits, window_start`,
      [bucket.slice(0, 200), String(rule.windowSec)],
    );
    const row = res.rows[0];
    if (!row) {
      return { ...consumeRateLimit(bucket, rule), store: 'memory' };
    }
    const hits = Number(row.hits);
    const resetAt = new Date(row.window_start).getTime() + rule.windowSec * 1000;
    return {
      ok: hits <= rule.max,
      retryAfterSec: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
      store: 'db',
    };
  } catch {
    return { ...consumeRateLimit(bucket, rule), store: 'memory' };
  }
}

/** Housekeeping: drop buckets whose window closed hours ago (called by cron). */
export async function pruneRateLimitBuckets(olderThanMinutes = 180): Promise<number> {
  const res = await dbQuery<{ count: string | number }>(
    `WITH gone AS (
       DELETE FROM rate_limit_buckets
       WHERE window_start < NOW() - ($1 || ' minutes')::interval
       RETURNING 1
     )
     SELECT COUNT(*) AS count FROM gone`,
    [olderThanMinutes],
  );
  return Number(res.rows[0]?.count ?? 0);
}
