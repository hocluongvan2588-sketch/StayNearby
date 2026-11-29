-- ============================================================================
-- P9C · staging — ROLLBACK for 0021 → 0026 (only if you must undo)
-- ============================================================================
-- Read this before running anything:
--
--   * 0021 (RLS + revoke anon/authenticated grants) is NOT rolled back here.
--     Turning it off re-opens every table through the Supabase REST API — that
--     is the vulnerability, not the fix. If you truly need it, do it by hand and
--     record why.
--   * The columns dropped below are the ones the *new* code writes. If the new
--     code already ran against this database (bookings with quote_fingerprint,
--     refunds with refund_reference…), take a dump first: dropping them throws
--     that data away for good.
--   * Order matters: drop 0026 → 0025 → 0024 → 0023 → 0022.
--   * Afterwards, remove the bookkeeping rows so `npm run db:migrate` re-applies
--     cleanly next deploy.
-- ============================================================================

-- ---------------------------------------------------------------- 0026
DROP INDEX IF EXISTS idx_refund_requests_provider_refund;
ALTER TABLE refund_requests
  DROP COLUMN IF EXISTS completed_by,
  DROP COLUMN IF EXISTS refund_attempts,
  DROP COLUMN IF EXISTS refund_error,
  DROP COLUMN IF EXISTS provider_refund_id,
  DROP COLUMN IF EXISTS refund_evidence_urls,
  DROP COLUMN IF EXISTS refund_reference;

DROP TABLE IF EXISTS error_events;
DROP TABLE IF EXISTS rate_limit_buckets;

ALTER TABLE users
  DROP COLUMN IF EXISTS mfa_last_step,
  DROP COLUMN IF EXISTS mfa_enabled_at,
  DROP COLUMN IF EXISTS mfa_secret;

-- ---------------------------------------------------------------- 0025
DROP TABLE IF EXISTS webhook_events;
DROP INDEX IF EXISTS uniq_payment_idempotency_key;
ALTER TABLE payment_transactions DROP COLUMN IF EXISTS idempotency_key;
DROP INDEX IF EXISTS uniq_payment_open_extension_fee;
DROP INDEX IF EXISTS uniq_payment_open_booking_fee;
DROP INDEX IF EXISTS idx_bookings_hold_expiry;
ALTER TABLE bookings
  DROP COLUMN IF EXISTS hold_expires_at,
  DROP COLUMN IF EXISTS quote_version,
  DROP COLUMN IF EXISTS quote_fingerprint;

-- ---------------------------------------------------------------- 0024
ALTER TABLE stay_extension_requests DROP COLUMN IF EXISTS policy_snapshot;

-- ---------------------------------------------------------------- 0023
ALTER TABLE stay_rooms DROP COLUMN IF EXISTS shared_area_sqm;
ALTER TABLE stays
  DROP COLUMN IF EXISTS shared_area_sqm,
  DROP COLUMN IF EXISTS living_costs;
-- house_rules default: left as '{}'::jsonb on purpose (the old default was the
-- fake 22:00–07:00 quiet-hours value; restoring it would re-introduce P7's bug).

-- ---------------------------------------------------------------- 0022
ALTER TABLE bookings DROP COLUMN IF EXISTS policy_snapshot;

-- ------------------------------------------------------------ bookkeeping
DELETE FROM schema_migrations
WHERE filename IN (
  '0022_booking_policy_snapshot.sql',
  '0023_living_costs_and_area.sql',
  '0024_extension_policy_snapshot.sql',
  '0025_p9_payment_integrity.sql',
  '0026_p9_hardening.sql'
);
-- 0021 is intentionally kept: RLS stays on.

-- Verify: expect 22 rows (0001→0021, counting the two 0011 files).
SELECT COUNT(*) AS migrations_after_rollback FROM schema_migrations;
