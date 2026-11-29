import crypto from 'node:crypto';

/**
 * Constant-time string comparison for shared secrets (cron token, webhook
 * token). A plain `===` leaks the matching prefix length through timing, which
 * is enough to grind a token out over many requests (P6 §5 API security).
 *
 * Length differences are folded into the same code path: we hash both sides
 * first, so the comparison always runs over equal-length 32-byte digests.
 */
export function secureCompare(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
