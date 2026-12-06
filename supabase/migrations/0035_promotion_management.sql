-- 0035 — promotion management: config-driven packages, granted campaigns,
-- campaign lifecycle, per the owner review of 2026-12-06.
--
-- Prices and periods are commercial terms. They live in platform_settings
-- (key 'promotion'), never in the storefront or the host console. The row
-- below seeds the terms already in force so nothing changes on upgrade.

ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'paid'
  CHECK (source IN ('paid', 'granted'));
ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS granted_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

-- The period is a commercial term set by the admin, so the database keeps a
-- sanity bound instead of a closed list. The application validates each
-- registration against the configured packages.
ALTER TABLE stay_sponsorships DROP CONSTRAINT IF EXISTS stay_sponsorships_days_check;
ALTER TABLE stay_sponsorships ADD CONSTRAINT stay_sponsorships_days_check CHECK (days > 0);

INSERT INTO platform_settings (key, value_json)
VALUES (
  'promotion',
  '{"enabled": true, "packages": [{"days": 7, "priceVnd": 990000}, {"days": 14, "priceVnd": 1790000}, {"days": 30, "priceVnd": 2990000}]}'::jsonb
)
ON CONFLICT (key) DO NOTHING;
