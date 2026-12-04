-- Wake the 30-night commercial-apartment lane.
--
-- src/lib/availability-window.ts has carried COMMERCIAL_APARTMENT_MIN_NIGHTS = 30
-- since the readiness rewrite, but no row could ever match it: the CHECK on
-- stays.property_type (0001_initial.sql:75) lists only apartment, coliving,
-- boutique_hotel, villa and eco_lodge. Adding the value here is what turns that
-- dormant branch into a lane a listing can actually be filed under: a monthly
-- let whose minimum stay is a calendar month — the "long-term" line (30 nights
-- and up) that Vietnamese residential practice treats differently from daily
-- lets, and the shape several buildings' management boards require.
--
-- Schema-only on purpose: no data change, no backfill, no reindex. Existing
-- rows keep their type; the constraint merely stops refusing the new one. A
-- stay becomes a commercial apartment only when a host (or an admin) files it
-- as one, and from that moment the catalogue, the readiness algorithm and the
-- date picker all measure it against 30 contiguous nights instead of the
-- 7-night policy floor.
ALTER TABLE stays DROP CONSTRAINT IF EXISTS stays_property_type_check;

ALTER TABLE stays ADD CONSTRAINT stays_property_type_check
  CHECK (property_type IN (
    'apartment',
    'coliving',
    'boutique_hotel',
    'villa',
    'eco_lodge',
    'commercial_apartment'
  ));
