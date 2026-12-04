-- One imported calendar per channel, instead of one per room.
--
-- A host who lists the same room on Airbnb AND Booking.com has two calendars,
-- and each platform exports only its own: Airbnb's .ics carries Airbnb's
-- bookings plus whatever the host imported into Airbnb, Booking's carries
-- Booking's. `stay_rooms.ical_url` held exactly one of them, so the room's
-- availability on this platform was blind to the other channel — and a blind
-- calendar is how a guest arrives to a room that is already occupied.
--
-- Cross-syncing inside Airbnb/Booking does collapse both channels into one
-- feed, and a host who does that needs only one URL here. But that is the
-- host's own configuration, invisible from this side and switchable off at any
-- time, so the schema cannot assume it: the room registers the feeds it has
-- (capped in code at 4, MAX_ICAL_FEEDS_PER_ROOM) and a sync unions them.
--
-- Locks also learn where they came from. `room_night_locks.ical_feed_id` is
-- what lets a re-sync give back exactly the nights a channel released, without
-- touching a host's manual block (ical_feed_id IS NULL) or a night that already
-- carries booked_units. Before this column every iCal lock and every manual
-- block looked identical, so releasing an imported night safely was impossible
-- and stale blocks accumulated until a host noticed and cleared them by hand.
--
-- Backfill, not rewrite: every existing stay_rooms.ical_url becomes the room's
-- first feed, so rooms already syncing keep syncing with no host action. The
-- legacy columns stay in place and keep being mirrored (first feed's URL, worst
-- outcome of the run) because the catalogue, the host console and the readiness
-- algorithm all read ical_sync_status per room.
--
-- Locks that predate this migration keep ical_feed_id = NULL. That is the safe
-- reading: they are treated as manual, so no sync ever releases a night it
-- cannot prove it imported. The next successful sync of that room re-claims its
-- feed's nights with attribution, and from then on releases work normally.

CREATE TABLE IF NOT EXISTS stay_room_ical_feeds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES stay_rooms(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  -- The host's own name for the channel ("Airbnb", "Booking.com"). Display only:
  -- never parsed, never used to decide trust.
  label TEXT NOT NULL DEFAULT '',
  last_synced_at TIMESTAMPTZ,
  last_status TEXT,
  blocked_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stay_room_ical_feeds_url_not_blank CHECK (btrim(url) <> ''),
  CONSTRAINT stay_room_ical_feeds_url_len CHECK (char_length(url) <= 1000),
  CONSTRAINT stay_room_ical_feeds_label_len CHECK (char_length(label) <= 60),
  -- Registering the same channel twice must not lock its nights twice.
  UNIQUE (room_id, url)
);

CREATE INDEX IF NOT EXISTS idx_stay_room_ical_feeds_room
  ON stay_room_ical_feeds(room_id);

ALTER TABLE room_night_locks
  ADD COLUMN IF NOT EXISTS ical_feed_id UUID REFERENCES stay_room_ical_feeds(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_room_night_locks_ical_feed
  ON room_night_locks(ical_feed_id) WHERE ical_feed_id IS NOT NULL;

COMMENT ON COLUMN room_night_locks.ical_feed_id IS
  'Set when an imported calendar holds this night. NULL means a host block or a
   pre-migration lock, and neither is ever released by a sync.';

INSERT INTO stay_room_ical_feeds (room_id, url, label, last_synced_at, last_status)
SELECT sr.id, btrim(sr.ical_url), '', sr.ical_last_synced_at, sr.ical_sync_status
FROM stay_rooms sr
WHERE sr.ical_url IS NOT NULL
  AND btrim(sr.ical_url) <> ''
ON CONFLICT (room_id, url) DO NOTHING;

-- Same posture as every other internal table: no anon/API access.
ALTER TABLE stay_room_ical_feeds ENABLE ROW LEVEL SECURITY;

-- Verification after apply:
--   SELECT to_regclass('public.stay_room_ical_feeds');                              -- not null
--   SELECT column_name FROM information_schema.columns
--     WHERE table_schema='public' AND table_name='room_night_locks'
--       AND column_name='ical_feed_id';                                             -- 1 row
--   SELECT COUNT(*) FROM stay_room_ical_feeds f
--     JOIN stay_rooms sr ON sr.id = f.room_id
--     WHERE btrim(f.url) = btrim(sr.ical_url);                                      -- = feeds count
--   SELECT COUNT(*) FROM stay_rooms
--     WHERE ical_url IS NOT NULL AND btrim(ical_url) <> ''
--       AND NOT EXISTS (SELECT 1 FROM stay_room_ical_feeds f WHERE f.room_id = stay_rooms.id);  -- 0
--
-- Rollback (after reverting the application build):
--   ALTER TABLE room_night_locks DROP COLUMN IF EXISTS ical_feed_id;
--   DROP TABLE IF EXISTS stay_room_ical_feeds;
--   -- stay_rooms.ical_url / ical_sync_status / ical_last_synced_at are untouched,
--   -- so the single-feed code path resumes exactly where it left off.
