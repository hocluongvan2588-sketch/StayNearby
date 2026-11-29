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
