-- Journey notifications :  Guest Journey & Host Operations phase P3.
-- ADDITIVE ONLY: no existing values rewritten.
-- Depends on 0018 (booking_notifications.kind / scheduled_for / dedupe_key,
-- stay_care_checkins, stays.timezone).

-- 1) Category + anchor for scheduling/reconciliation.
--    category: business (booking, check-in/out, payment, support),
--              care (experience follow-up),
--              discovery (local places / community events suggestions).
--    anchor_date: the date a milestone was calculated from (check-in,
--                 check-out or check-in confirmation date). When the booking
--                 is re-dated, pending rows whose anchor no longer matches are
--                 cancelled instead of sent stale.
ALTER TABLE booking_notifications
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'business',
  ADD COLUMN IF NOT EXISTS anchor_date TEXT,
  -- The milestone's own due moment. `scheduled_for` is reused by the retry
  -- backoff, so it cannot be used to tell whether a delivery window was missed.
  ADD COLUMN IF NOT EXISTS milestone_due_at TIMESTAMPTZ;

-- 2) Guest notification preferences. Business messages are always delivered
--    (they carry booking/check-in/payment information); care and discovery are
--    opt-out, and discovery is additionally rate limited in the scheduler.
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('business', 'care', 'discovery')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, category)
);

-- 3) Care response note (the two-button reply may carry a short message).
ALTER TABLE stay_care_checkins
  ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';

-- 4) Index for the scheduler sweep.
CREATE INDEX IF NOT EXISTS booking_notifications_sweep_idx
  ON booking_notifications (status, scheduled_for);

-- Milestone offsets live in platform_settings.key = 'journey_milestones'
-- (JSON), read through src/modules/journey-notifications.ts. Missing keys fall
-- back to the defaults in code, so no seed row is required.
