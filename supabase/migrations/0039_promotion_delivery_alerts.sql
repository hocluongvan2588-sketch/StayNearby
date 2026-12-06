-- Campaign delivery integrity (owner plan 2026-12-06, item 2).
--
-- A host paid for a listing to appear on a placement. If the listing stops
-- being able to appear there — the host hid it, moderation suspended it, the
-- placement was closed, its rooms or packages went off sale, or the city scope
-- moved — the platform must notice and say so, to the host and to the admin,
-- instead of quietly burning the days the host bought.
--
-- This table records what was noticed. It deliberately records NOTHING about
-- money: pausing a campaign, preserving its remaining time and refunding it are
-- policy decisions that need the owner's approval first (see
-- docs/PROMOTION_LIFECYCLE_PROPOSAL.md). An alert here changes no campaign.
--
-- A campaign that is simply sold out for the dates a guest searched is NOT an
-- alert: that is the listing working as intended, and it must never pause a
-- campaign. Only states where the listing cannot appear on the bought placement
-- at all are recorded.

CREATE TABLE IF NOT EXISTS promotion_delivery_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sponsorship_id UUID NOT NULL REFERENCES stay_sponsorships(id) ON DELETE CASCADE,

  -- Why the listing cannot be delivered on the placement that was bought.
  cause TEXT NOT NULL CHECK (cause IN (
    'host_stopped_showing',     -- the host unpublished, paused or archived it
    'suspended_for_violation',  -- moderation took it off the marketplace
    'no_room_or_package',       -- nothing left on sale for guests to book
    'placement_discontinued',   -- the placement was closed or its slots removed
    'placement_scope_changed',  -- the placement no longer covers this city
    'campaign_not_applied',     -- live campaign, but the card carries no label
    'platform_error'            -- none of the above explains it: our fault
  )),

  -- Human-readable detail, in the language of the console that shows it: the
  -- listing status, the moderation reason, the placement state. Never a guess.
  detail_en TEXT NOT NULL DEFAULT '',
  detail_vi TEXT NOT NULL DEFAULT '',

  -- What the platform observed, so an admin can check the cause against facts.
  stay_status TEXT NOT NULL DEFAULT '',
  placement TEXT NOT NULL DEFAULT '',
  rooms INTEGER NOT NULL DEFAULT 0,
  listed_packages INTEGER NOT NULL DEFAULT 0,

  occurrences INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set when a later audit finds the listing delivering again.
  resolved_at TIMESTAMPTZ,
  host_notified_at TIMESTAMPTZ,
  admin_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One open alert per campaign per cause: an audit that runs every day updates
-- the row it already opened instead of stacking identical warnings, and neither
-- the host nor the admin is notified twice for the same unresolved problem.
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_alert_open
  ON promotion_delivery_alerts (sponsorship_id, cause)
  WHERE resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_delivery_alerts_open
  ON promotion_delivery_alerts (resolved_at, last_seen_at DESC);

COMMENT ON TABLE promotion_delivery_alerts IS
  'Campaigns whose listing cannot currently be delivered on the placement that was bought, with the observed cause. Detection and notification only: an alert never pauses a campaign, extends it, or refunds it.';

COMMENT ON COLUMN promotion_delivery_alerts.cause IS
  'Observed reason the listing cannot appear. A listing that is merely sold out for the dates a guest searched is not a cause and is never recorded here.';
