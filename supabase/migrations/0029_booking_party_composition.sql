-- Airbnb calls this "Who's coming": a booking says who actually arrives, not
-- just a head count. guests_count stays the capacity number the room is priced
-- and validated against (adults + children — infants do not occupy a bed and
-- pets are not people), and the four columns below carry the composition the
-- host needs to prepare for.
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS adults_count   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS children_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS infants_count  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pets_count     INTEGER NOT NULL DEFAULT 0;

-- Rows created before this migration only knew the head count; every one of
-- those guests was an adult as far as the platform could tell.
UPDATE bookings
   SET adults_count = guests_count
 WHERE adults_count = 0
   AND guests_count > 0;

-- Counts can never go negative. The guests_count = adults + children invariant
-- is re-derived server-side inside the booking transaction (same defence as the
-- checkout mode), not as a table constraint: a constraint would reject any
-- legacy or seeded row that only fills guests_count.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_party_counts_non_negative;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_party_counts_non_negative
  CHECK (adults_count >= 0 AND children_count >= 0 AND infants_count >= 0 AND pets_count >= 0);

COMMENT ON COLUMN bookings.adults_count IS 'Guests aged 13+. Counts toward room capacity.';
COMMENT ON COLUMN bookings.children_count IS 'Guests aged 2-12. Counts toward room capacity.';
COMMENT ON COLUMN bookings.infants_count IS 'Guests under 2. Does not count toward room capacity.';
COMMENT ON COLUMN bookings.pets_count IS 'Pets brought along. Only allowed where stays.pet_friendly is true; drives the per_pet_stay living cost.';
