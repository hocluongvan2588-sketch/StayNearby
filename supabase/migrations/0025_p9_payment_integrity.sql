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
