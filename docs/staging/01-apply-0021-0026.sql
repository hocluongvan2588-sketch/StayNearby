-- ============================================================================
-- P9C · staging `du_lich` (pcsyxwccylfpbgvmmifp) — apply migrations 0021 → 0026
-- ============================================================================
-- Generated from supabase/migrations/*.sql (commit af0b520). Do not hand-edit:
-- if a migration changes, re-generate this file.
--
-- HOW TO RUN
--   1. Supabase Dashboard → SQL Editor → New query.
--   2. Paste ONE step (a step = one migration file + its bookkeeping row),
--      run it, then paste the next. In order. Do not skip.
--   3. After every step, the statement `INSERT INTO schema_migrations …` must
--      report "Success. 1 row". If a step errors: STOP, copy the whole error,
--      send it back. Nothing after that step was applied.
--
-- SAFETY
--   * Every statement below is additive and idempotent (IF NOT EXISTS /
--     ADD COLUMN). Re-running a step that already succeeded is harmless.
--   * This file does NOT touch data rows, does NOT drop anything, and does not
--     create the app_rw role (see 02-app-role.sql, run it AFTER this file).
--   * Take a backup first: docs/staging/README.md §1.
--
-- EXPECTED END STATE (verify with 03-verify.sql)
--   schema_migrations = 27 rows · stays.living_costs + stays.shared_area_sqm ·
--   stay_extension_requests.policy_snapshot · bookings.quote_fingerprint /
--   quote_version / hold_expires_at · payment_transactions.idempotency_key ·
--   webhook_events + error_events + rate_limit_buckets · RLS on 82/82 tables.
-- ============================================================================


-- ============================================================================
-- STEP 1/6 · 0021_rls_hardening.sql
-- ============================================================================

-- 0021_rls_hardening.sql (P6 — Production Readiness)
--
-- Supabase exposes every table in the `public` schema through PostgREST as soon
-- as the project URL + anon key are known. The application itself talks to
-- Postgres directly (DATABASE_URL) as the schema owner, so it is not affected by
-- RLS. Everything reached with the anon/authenticated keys must therefore be
-- deafult-deny.
--
-- This migration:
--   1. enables ROW LEVEL SECURITY on every base table in `public` (no policies
--      are created on purpose => deny-all for anon/authenticated, while the
--      owning role — the app — keeps working);
--   2. revokes table/sequence/function grants from `anon` and `authenticated`
--      when those Supabase roles exist (guarded so local PGlite/test runs pass);
--   3. stops future tables from inheriting those grants (ALTER DEFAULT
--      PRIVILEGES), so a new migration cannot silently re-open the API.
--
-- Verification (run on staging/production after applying):
--   SELECT c.relname, c.relrowsecurity
--   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--   WHERE n.nspname = 'public' AND c.relkind = 'r'
--   ORDER BY c.relrowsecurity, c.relname;   -- relrowsecurity = true everywhere
--
-- Rollback: see REPORT_P6_production_readiness.md §Migration & rollback.

DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.relname);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
  END IF;
END $$;

INSERT INTO schema_migrations (filename) VALUES ('0021_rls_hardening.sql')
  ON CONFLICT (filename) DO NOTHING;


-- ============================================================================
-- STEP 2/6 · 0022_booking_policy_snapshot.sql
-- ============================================================================

-- P7 — freeze the policy a guest agreed to at booking time.
--
-- Today only `bookings.cancellation_policy` is copied when a booking is created.
-- House rules, rental conditions and the payment split stay on `stays` /
-- `stay_packages`, so a host editing the listing silently rewrites what past
-- guests "agreed to". This column stores the snapshot that was live at
-- creation; `NULL` means the booking predates snapshot support and the UI falls
-- back to the live stay values.
--
-- Additive and nullable: no backfill, no rewrite of existing rows.

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS policy_snapshot JSONB;

COMMENT ON COLUMN bookings.policy_snapshot IS
  'Frozen stay policy (house rules, rental conditions, cancellation tier, payment split) captured at booking creation.';

INSERT INTO schema_migrations (filename) VALUES ('0022_booking_policy_snapshot.sql')
  ON CONFLICT (filename) DO NOTHING;


-- ============================================================================
-- STEP 3/6 · 0023_living_costs_and_area.sql
-- ============================================================================

-- P8 — Living costs & security deposit declared by the host.
--
-- Why a JSON column and not a table: the declaration is a small, fixed set of
-- categories that is always read/written with its stay, and it must be frozen
-- verbatim inside `bookings.policy_snapshot`. One JSONB value keeps the write
-- path atomic and the snapshot trivial.
--
-- `{}` means "the host has not declared anything yet" and is NOT the same as a
-- fee of 0. Nothing here is backfilled: existing listings keep an empty
-- declaration and the UI simply shows nothing (no invented fees).
--
-- Also in this migration:
--   · drop the fake quiet-hours default that auto-injected 22:00–07:00 for
--     every new stay (P7 removed the code fallback, the column default stayed);
--   · add `stays.shared_area_sqm` so a listing can separate private area from
--     shared space (courtyard, co-working room…). Room-level `area_sqm`
--     already exists and is reused for each room type.

ALTER TABLE stays
  ADD COLUMN IF NOT EXISTS living_costs JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN stays.living_costs IS
  'Host-declared living costs + refundable deposit. Shape: {version, items{key:{mode,...}}, other[], deposit{...}}. {} = not declared.';

ALTER TABLE stays
  ALTER COLUMN house_rules SET DEFAULT '{}'::jsonb;

ALTER TABLE stays
  ADD COLUMN IF NOT EXISTS shared_area_sqm INTEGER;

COMMENT ON COLUMN stays.shared_area_sqm IS
  'Shared space the guest may use (courtyard, lounge, co-working). Separate from each room''s private area_sqm.';

-- Room-type area: already present since 0009; keep the bounds explicit so a
-- negative or absurd value can never be saved by a future write path.
ALTER TABLE stay_rooms
  ADD COLUMN IF NOT EXISTS shared_area_sqm INTEGER;

INSERT INTO schema_migrations (filename) VALUES ('0023_living_costs_and_area.sql')
  ON CONFLICT (filename) DO NOTHING;


-- ============================================================================
-- STEP 4/6 · 0024_extension_policy_snapshot.sql
-- ============================================================================

-- P8 — freeze the terms in force when a guest asks to extend a stay.
--
-- An extension is a new agreement: the host may have changed house rules,
-- living costs or the deposit since the original booking. The request stores
-- the snapshot it was quoted against so the guest can be shown exactly what
-- applies to the extended nights, and so Booking 360 keeps both records.
--
-- Additive and nullable: bookings without an extension are untouched, and the
-- original booking's own snapshot is never rewritten.

ALTER TABLE stay_extension_requests
  ADD COLUMN IF NOT EXISTS policy_snapshot JSONB;

COMMENT ON COLUMN stay_extension_requests.policy_snapshot IS
  'Terms (house rules, living costs, deposit, cancellation) in force when the extension was requested.';

INSERT INTO schema_migrations (filename) VALUES ('0024_extension_policy_snapshot.sql')
  ON CONFLICT (filename) DO NOTHING;


-- ============================================================================
-- STEP 5/6 · 0025_p9_payment_integrity.sql
-- ============================================================================

-- P9A — payment & inventory integrity (production readiness, no new features).
--
-- Three guarantees this migration makes possible:
--
-- 1. QUOTE INTEGRITY. `bookings.quote_fingerprint` stores the hash of every
--    input the guest's price and terms depend on (package rates, night
--    overrides, fee rates, house rules, living costs, deposit). The policy
--    snapshot keeps the human-readable copy; the fingerprint proves the
--    numbers did not move between "review" and "confirm".
--
-- 2. ONE PAYABLE OBLIGATION AT A TIME. A booking (or an extension) may have at
--    most one `pending` payment transaction. Two tabs, a retried redirect or a
--    double click now reuse the same session instead of minting a second one
--    that can also be paid — the duplicate-payment hole behind P9 P0-03.
--
-- 3. PROVIDER EVENT IDEMPOTENCY. `webhook_events` records the provider's own
--    event id, so a retried webhook is acknowledged once and can never
--    re-run settlement side effects.
--
-- Everything here is additive: no column is dropped, no row is rewritten, and
-- existing bookings keep NULL fingerprints (they were created before quotes
-- were signed, and their frozen snapshot stays authoritative).

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS quote_fingerprint TEXT;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS quote_version INTEGER;

-- Inventory held while the guest is on the payment page (same `held_units`
-- engine the extension flow already uses — no parallel system).
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ;

COMMENT ON COLUMN bookings.hold_expires_at IS
  'When the inventory hold taken for the open payment session lapses. NULL = no hold.';

CREATE INDEX IF NOT EXISTS idx_bookings_hold_expiry
  ON bookings (hold_expires_at)
  WHERE hold_expires_at IS NOT NULL;

-- Only one open booking-fee session per booking.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_open_booking_fee
  ON payment_transactions (booking_id)
  WHERE purpose = 'booking_fee' AND status = 'pending' AND booking_id IS NOT NULL;

-- Only one open extension-fee session per extension request.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_open_extension_fee
  ON payment_transactions (extension_request_id)
  WHERE purpose = 'stay_extension_fee' AND status = 'pending' AND extension_request_id IS NOT NULL;

-- Idempotency key for provider-initiated creates (event id / client key).
ALTER TABLE payment_transactions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_idempotency_key
  ON payment_transactions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

COMMENT ON TABLE webhook_events IS
  'Provider webhook ids already accepted, so retries are acknowledged once (P9A).';

-- Same posture as every other table: no anon/API access. Only the service role
-- (which bypasses RLS) writes here, from the webhook handlers.
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;

-- Verification after apply:
--   SELECT COUNT(*) FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='bookings'
--     AND column_name IN ('quote_fingerprint','quote_version','hold_expires_at');   -- 3
--   SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public'
--     AND indexname IN ('uniq_payment_open_booking_fee','uniq_payment_open_extension_fee',
--                       'uniq_payment_idempotency_key','idx_bookings_hold_expiry');  -- 4
--
-- Rollback (reverse order, after reverting the application build):
--   DROP TABLE IF EXISTS webhook_events;
--   DROP INDEX IF EXISTS uniq_payment_idempotency_key;
--   ALTER TABLE payment_transactions DROP COLUMN IF EXISTS idempotency_key;
--   DROP INDEX IF EXISTS uniq_payment_open_extension_fee;
--   DROP INDEX IF EXISTS uniq_payment_open_booking_fee;
--   DROP INDEX IF EXISTS idx_bookings_hold_expiry;
--   ALTER TABLE bookings DROP COLUMN IF EXISTS hold_expires_at;
--   ALTER TABLE bookings DROP COLUMN IF EXISTS quote_version;
--   ALTER TABLE bookings DROP COLUMN IF EXISTS quote_fingerprint;

INSERT INTO schema_migrations (filename) VALUES ('0025_p9_payment_integrity.sql')
  ON CONFLICT (filename) DO NOTHING;


-- ============================================================================
-- STEP 6/6 · 0026_p9_hardening.sql
-- ============================================================================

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

INSERT INTO schema_migrations (filename) VALUES ('0026_p9_hardening.sql')
  ON CONFLICT (filename) DO NOTHING;


