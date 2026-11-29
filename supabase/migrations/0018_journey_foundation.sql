-- Journey foundation — Guest Journey & Host Operations phase P1.
-- ADDITIVE ONLY: no existing column values are rewritten.

-- 1) Journey notification scheduling columns (used from P2 onward).
--    Immediate (action-driven) notifications also write here with a dedupe key.
ALTER TABLE booking_notifications
  ADD COLUMN IF NOT EXISTS kind TEXT,
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dedupe_key TEXT,
  ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS booking_notifications_pending_idx
  ON booking_notifications (scheduled_for)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS booking_notifications_dedupe_uq
  ON booking_notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

-- 2) Arrival information + explicit check-in/out confirmations.
--    NEVER derived from the calendar date: both sides confirm explicitly.
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS expected_arrival_time TIME,
  ADD COLUMN IF NOT EXISTS arrival_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS flight_info TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS guest_checkin_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS host_checkin_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS checkout_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS no_show_reported_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS no_show_note TEXT NOT NULL DEFAULT '';

-- 3) Stay extension requests. The original booking only changes after a
--    valid approval (availability + price + platform fee confirmed first).
--    Extensions may be shorter than7 nights; NEW bookings keep nights >=7.
CREATE TABLE IF NOT EXISTS stay_extension_requests (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  requested_check_out DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled')),
  quoted_total_vnd BIGINT NOT NULL DEFAULT 0,
  fee_vnd BIGINT NOT NULL DEFAULT 0,
  guest_note TEXT NOT NULL DEFAULT '',
  host_note TEXT NOT NULL DEFAULT '',
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- requested_check_out > bookings.check_out is enforced in the service layer
-- (PostgreSQL CHECK cannot reference another table).

CREATE INDEX IF NOT EXISTS idx_extension_requests_status
  ON stay_extension_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_extension_requests_booking
  ON stay_extension_requests (booking_id);

-- 4) Post check-in care check-in (T+24h question, two-button response).
CREATE TABLE IF NOT EXISTS stay_care_checkins (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'post_checkin_24h',
  response TEXT CHECK (response IN ('ok', 'need_help')),
  ticket_id UUID REFERENCES support_tickets(id),
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, kind)
);

-- 5) Stay timezone for every scheduled reminder (default Vietnam time).
ALTER TABLE stays ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh';
