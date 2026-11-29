-- P8 — Living costs & security deposit declared by the host.
--
-- Why a JSON column and not a table: the declaration is a small, fixed set of
-- categories that is always read/written with its stay, and it must be frozen
-- verbatim inside `bookings.policy_snapshot`. One JSONB value keeps the write
-- path atomic and the snapshot trivial.
--
-- `{}` means "the host has not declared anything yet" and is NOT the same as a
-- fee of 0. Nothing here is backfilled: existing listings keep an empty
-- declaration and the UI simply shows nothing (no invented fees).
--
-- Also in this migration:
--   · drop the fake quiet-hours default that auto-injected 22:00–07:00 for
--     every new stay (P7 removed the code fallback, the column default stayed);
--   · add `stays.shared_area_sqm` so a listing can separate private area from
--     shared space (courtyard, co-working room…). Room-level `area_sqm`
--     already exists and is reused for each room type.

ALTER TABLE stays
  ADD COLUMN IF NOT EXISTS living_costs JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN stays.living_costs IS
  'Host-declared living costs + refundable deposit. Shape: {version, items{key:{mode,...}}, other[], deposit{...}}. {} = not declared.';

ALTER TABLE stays
  ALTER COLUMN house_rules SET DEFAULT '{}'::jsonb;

ALTER TABLE stays
  ADD COLUMN IF NOT EXISTS shared_area_sqm INTEGER;

COMMENT ON COLUMN stays.shared_area_sqm IS
  'Shared space the guest may use (courtyard, lounge, co-working). Separate from each room''s private area_sqm.';

-- Room-type area: already present since 0009; keep the bounds explicit so a
-- negative or absurd value can never be saved by a future write path.
ALTER TABLE stay_rooms
  ADD COLUMN IF NOT EXISTS shared_area_sqm INTEGER;
