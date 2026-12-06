-- Advertising analytics (owner decision 2026-12-06, item 1).
--
-- Stayora sells attention, so it has to measure attention: what a paid
-- placement really delivered for a listing. This reuses the existing
-- `attribution_events` funnel table — no parallel analytics system — and adds
-- only what an advertising event needs that a funnel event does not: which
-- campaign and which placement the guest saw.
--
-- Three new event names:
--   ad_impression      a sponsored card really entered the guest's viewport
--                      (fired by an IntersectionObserver on the card, never for
--                      the whole result set the API returned)
--   ad_click           the guest clicked that sponsored card
--   host_website_click the guest followed the host's own website link
--
-- `sponsorship_id` is the campaign; `placement` is the surface the event
-- happened on. Both stay NULL/empty for organic traffic, which is exactly how
-- the two are told apart: an event with no campaign is not an advertising
-- event. Nothing here estimates or backfills — a row exists only when the
-- guest's browser really reported it.

ALTER TABLE attribution_events
  ADD COLUMN IF NOT EXISTS sponsorship_id UUID REFERENCES stay_sponsorships(id) ON DELETE SET NULL;

ALTER TABLE attribution_events
  ADD COLUMN IF NOT EXISTS placement TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN attribution_events.sponsorship_id IS
  'Advertising campaign this event belongs to. NULL = organic traffic, never guessed.';
COMMENT ON COLUMN attribution_events.placement IS
  'Advertising surface the event happened on (homepage | search | destination). Empty = organic.';

-- Widen the event vocabulary. Same drop-and-re-add pattern as 0008 and 0013, so
-- the list stays in one place instead of accumulating constraints.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'attribution_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%event_name%'
  LOOP
    EXECUTE format('ALTER TABLE attribution_events DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE attribution_events
    ADD CONSTRAINT attribution_events_event_name_check
    CHECK (event_name IN (
      'page_view', 'article_view', 'destination_view', 'search', 'stay_view',
      'checkout_start', 'booking_completed',
      'place_detail_view', 'place_map_click', 'place_website_click',
      'ad_impression', 'ad_click', 'host_website_click'
    ));
END $$;

-- A campaign report reads one campaign's window; a placement report reads one
-- surface over a period. Both need an index that starts from that key.
CREATE INDEX IF NOT EXISTS idx_attr_events_sponsorship
  ON attribution_events(sponsorship_id, created_at DESC)
  WHERE sponsorship_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attr_events_placement
  ON attribution_events(placement, event_name, created_at DESC)
  WHERE placement <> '';

-- Dedupe becomes a guarantee, not a check. The API already refused a repeated
-- `dedupe_key`, but it refused it with a SELECT, so two beacons in flight could
-- both pass. A host's numbers must not depend on that race: one key, one row.
DROP INDEX IF EXISTS idx_attr_events_dedupe;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attr_events_dedupe_unique
  ON attribution_events(dedupe_key)
  WHERE dedupe_key <> '';
