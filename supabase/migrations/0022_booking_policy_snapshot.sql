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
