-- 0036 — promotion placements: several advertising positions, each with its
-- own commercial terms, scheduled starts and city scope.
--
-- What a placement is: a guest surface the codebase really ranks today.
--   homepage     the featured stays area on the home page (sort 'featured')
--   search       the sponsored tier of the search results (sort 'featured')
--   destination  the stays area of a destination page (sort 'featured')
-- Local-guide slots and a similar-stays rail do not exist in the codebase, so
-- they are not placements and cannot be sold: the CHECK below refuses them.
--
-- A placement never overrides the guest's own choices. The sponsored tier only
-- exists inside the 'featured' ordering, after availability, filters and the
-- guest's explicit sort have been applied.

ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS placement TEXT NOT NULL DEFAULT 'homepage'
  CHECK (placement IN ('homepage', 'search', 'destination'));
ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS scheduled_start DATE;
ALTER TABLE stay_sponsorships
  ADD COLUMN IF NOT EXISTS city_scope TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_stay_sponsorships_placement
  ON stay_sponsorships (placement, status, ends_at);

-- Commercial terms move to a per-placement shape. Prices already in force are
-- carried over unchanged, so an upgrade does not reprice anything.
UPDATE platform_settings
SET value_json = jsonb_build_object(
  'enabled', COALESCE(value_json -> 'enabled', 'true'::jsonb),
  'maxConcurrentCampaigns', 4,
  'placements', jsonb_build_array(
    jsonb_build_object(
      'key', 'homepage',
      'enabled', true,
      'slots', 2,
      'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', COALESCE(
        value_json -> 'packages',
        '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb
      )
    ),
    jsonb_build_object(
      'key', 'search',
      'enabled', true,
      'slots', 2,
      'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', COALESCE(
        value_json -> 'packages',
        '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb
      )
    ),
    jsonb_build_object(
      'key', 'destination',
      'enabled', true,
      'slots', 2,
      'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', COALESCE(
        value_json -> 'packages',
        '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb
      )
    )
  )
),
  updated_at = NOW()
WHERE key = 'promotion'
  AND value_json -> 'placements' IS NULL;

-- Fresh installs get the same shape straight from the seed.
INSERT INTO platform_settings (key, value_json)
SELECT 'promotion', jsonb_build_object(
  'enabled', true,
  'maxConcurrentCampaigns', 4,
  'placements', jsonb_build_array(
    jsonb_build_object('key', 'homepage', 'enabled', true, 'slots', 2, 'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb),
    jsonb_build_object('key', 'search', 'enabled', true, 'slots', 2, 'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb),
    jsonb_build_object('key', 'destination', 'enabled', true, 'slots', 2, 'rotation', 'daily',
      'cityScope', '[]'::jsonb,
      'packages', '[{"days":7,"priceVnd":990000},{"days":14,"priceVnd":1790000},{"days":30,"priceVnd":2990000}]'::jsonb)
  )
)
WHERE NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = 'promotion');
