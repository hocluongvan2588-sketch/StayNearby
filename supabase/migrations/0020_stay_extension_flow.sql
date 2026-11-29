-- P5B — Stay Extension flow
--
-- Guests extend a stay by 1+ nights (new bookings still require 7+ nights).
-- Lifecycle: pending_host -> awaiting_payment -> confirmed | rejected | cancelled | expired.
-- The original booking is only touched when the extension is fully confirmed
-- (guest paid the 12% platform fee on the incremental rent).
--
-- Reuses the existing inventory engine: room_night_locks keeps booked/blocked
-- semantics, `held_units` adds a short, explicit hold while the guest pays.

-- 1) Inventory holds -------------------------------------------------------
ALTER TABLE room_night_locks
  ADD COLUMN IF NOT EXISTS held_units INTEGER NOT NULL DEFAULT 0;

-- 2) Payment purpose for the extension platform fee ------------------------
ALTER TABLE payment_transactions
  DROP CONSTRAINT IF EXISTS payment_transactions_purpose_check;
ALTER TABLE payment_transactions
  ADD CONSTRAINT payment_transactions_purpose_check
  CHECK (purpose IN ('booking_fee', 'membership_pass', 'stay_extension_fee'));

ALTER TABLE payment_transactions
  ADD COLUMN IF NOT EXISTS extension_request_id UUID
    REFERENCES stay_extension_requests(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payment_tx_extension
  ON payment_transactions (extension_request_id);

-- 3) Invoice line type for the extension fee (rent goes to the host directly) --
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_type_check;
ALTER TABLE invoices
  ADD CONSTRAINT invoices_invoice_type_check
  CHECK (invoice_type IN ('guest_service_fee', 'host_statement', 'refund_credit_note', 'extension_fee'));

-- 4) Extension lifecycle columns ------------------------------------------
ALTER TABLE stay_extension_requests
  ADD COLUMN IF NOT EXISTS extension_nights INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nightly_rate_vnd BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rent_vnd BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS old_check_out DATE,
  ADD COLUMN IF NOT EXISTS host_response_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS guest_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS refund_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_action_by TEXT NOT NULL DEFAULT 'guest',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 5) Status model ---------------------------------------------------------
-- The old CHECK must go before legacy rows are re-labelled.
ALTER TABLE stay_extension_requests
  DROP CONSTRAINT IF EXISTS stay_extension_requests_status_check;

-- Legacy rows: 'requested' means "waiting for the host", 'approved' means the
-- host already approved before this flow existed (treated as confirmed).
UPDATE stay_extension_requests SET status = 'pending_host' WHERE status = 'requested';
UPDATE stay_extension_requests SET status = 'confirmed' WHERE status = 'approved';

UPDATE stay_extension_requests e
   SET old_check_out = b.check_out
  FROM bookings b
 WHERE b.id = e.booking_id AND e.old_check_out IS NULL;

UPDATE stay_extension_requests e
   SET extension_nights = GREATEST(0, (e.requested_check_out - e.old_check_out))
 WHERE e.old_check_out IS NOT NULL AND e.extension_nights = 0;

ALTER TABLE stay_extension_requests
  ADD CONSTRAINT stay_extension_requests_status_check
  CHECK (status IN ('pending_host', 'awaiting_payment', 'confirmed', 'rejected', 'cancelled', 'expired'));

-- One live request per booking: two guests cannot race the same booking, and a
-- previous expired/cancelled request never blocks a new one.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_extension_active_per_booking
  ON stay_extension_requests (booking_id)
  WHERE status IN ('pending_host', 'awaiting_payment');

CREATE INDEX IF NOT EXISTS idx_extension_hold
  ON stay_extension_requests (status, hold_expires_at);
