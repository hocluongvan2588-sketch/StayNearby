-- 0026_p9_hardening.sql — P9B (P1 items), additive only.
--
--   1. Refund evidence: a refund may only be marked `completed` with proof that
--      money actually moved (provider refund id, bank reference, or receipt).
--   2. Shared rate-limit buckets: login/register throttling that survives
--      multiple instances (the in-memory map was per process).
--   3. Error events: in-house error capture for alerting without a paid APM.
--   4. Admin MFA (TOTP) enrolment columns.
--
-- Everything is CREATE/ADD IF NOT EXISTS so it is safe to re-run.

-- 1. REFUND EVIDENCE -------------------------------------------------------
ALTER TABLE refund_requests
  ADD COLUMN IF NOT EXISTS refund_reference TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS refund_evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS provider_refund_id TEXT,
  ADD COLUMN IF NOT EXISTS refund_error TEXT,
  ADD COLUMN IF NOT EXISTS refund_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_refund_requests_provider_refund
  ON refund_requests(provider_refund_id)
  WHERE provider_refund_id IS NOT NULL;

COMMENT ON COLUMN refund_requests.refund_reference IS
  'Bank/provider reference proving the money left (P9B P1-01). Empty means unproven.';
COMMENT ON COLUMN refund_requests.refund_evidence_urls IS
  'Receipt/screenshot URLs uploaded by ops for manual bank refunds.';

-- 2. SHARED RATE LIMIT BUCKETS ---------------------------------------------
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hits INT NOT NULL DEFAULT 0
);

COMMENT ON TABLE rate_limit_buckets IS
  'Fixed-window counters shared by every app instance (P9B P1-06).';

-- 3. ERROR EVENTS ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS error_events (
  id UUID PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  level TEXT NOT NULL DEFAULT 'error' CHECK (level IN ('error', 'warn', 'fatal')),
  source TEXT NOT NULL,
  route TEXT,
  method TEXT,
  code TEXT,
  message TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  alerted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_error_events_recent ON error_events(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_events_fingerprint ON error_events(fingerprint, occurred_at DESC);

COMMENT ON TABLE error_events IS
  'Server errors and payment/refund failures captured for alerting (P9B P1-07).';

-- 4. ADMIN MFA (TOTP) ------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mfa_secret TEXT,
  ADD COLUMN IF NOT EXISTS mfa_enabled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT;

COMMENT ON COLUMN users.mfa_secret IS
  'Base32 TOTP secret. Never sent to the client after enrolment is confirmed.';

-- Same posture as every other table: no anon/API access.
ALTER TABLE rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE error_events ENABLE ROW LEVEL SECURITY;

-- Verification after apply:
--   SELECT COUNT(*) FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='refund_requests'
--     AND column_name IN ('refund_reference','refund_evidence_urls','provider_refund_id',
--                         'refund_error','refund_attempts','completed_by');          -- 6
--   SELECT COUNT(*) FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='users'
--     AND column_name IN ('mfa_secret','mfa_enabled_at','mfa_last_step');           -- 3
--   SELECT to_regclass('public.rate_limit_buckets'), to_regclass('public.error_events');
--
-- Rollback (after reverting the application build):
--   DROP TABLE IF EXISTS error_events;
--   DROP TABLE IF EXISTS rate_limit_buckets;
--   ALTER TABLE users DROP COLUMN IF EXISTS mfa_last_step;
--   ALTER TABLE users DROP COLUMN IF EXISTS mfa_enabled_at;
--   ALTER TABLE users DROP COLUMN IF EXISTS mfa_secret;
--   DROP INDEX IF EXISTS idx_refund_requests_provider_refund;
--   ALTER TABLE refund_requests
--     DROP COLUMN IF EXISTS completed_by,
--     DROP COLUMN IF EXISTS refund_attempts,
--     DROP COLUMN IF EXISTS refund_error,
--     DROP COLUMN IF EXISTS provider_refund_id,
--     DROP COLUMN IF EXISTS refund_evidence_urls,
--     DROP COLUMN IF EXISTS refund_reference;
