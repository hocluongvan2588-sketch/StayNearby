-- 0027_home_lifestyle_labels.sql — homepage lifestyle concepts.
--
-- The six tiles on `/` are a curated view of the `lifestyles` table, in the
-- order fixed by `HOME_LIFESTYLE_ORDER` (src/lib/home.ts). This migration
-- aligns the rows behind those tiles with the names the brief uses, and gives
-- every lifestyle its own 4:5 cover. Before this, `hero_image` pointed at stay
-- photos, so the tiles repeated photos from the featured rail.
--
-- No stay is re-tagged: each label still opens `/stays?lifestyle=<slug>` and
-- returns exactly the inventory that was already tagged with that lifestyle.
-- Writers keep technical values (`VIETNOMAD_CERTIFIED`, funding_source) as-is.
--
-- Idempotent: plain UPDATEs, safe to re-run.

UPDATE lifestyles SET
  name_vi = 'Sống gần biển',
  name_en = 'Beachside living',
  hero_image = '/images/lifestyles/beach-surf.jpg'
WHERE slug = 'beach-surf';

UPDATE lifestyles SET
  name_vi = 'Gần gũi thiên nhiên',
  name_en = 'Close to nature',
  hero_image = '/images/lifestyles/eco-wellness.jpg'
WHERE slug = 'eco-wellness';

UPDATE lifestyles SET
  name_vi = 'Nhịp sống đô thị',
  name_en = 'Urban rhythm',
  hero_image = '/images/lifestyles/city-pulse.jpg'
WHERE slug = 'city-pulse';

UPDATE lifestyles SET
  name_vi = 'Coliving & cộng đồng',
  name_en = 'Coliving & community',
  hero_image = '/images/lifestyles/coliving-founders.jpg'
WHERE slug = 'coliving-founders';

-- Dalat pine/lake stays + quiet courtyards: the label now states the feeling
-- rather than the feature, which is what visitors search for.
UPDATE lifestyles SET
  name_vi = 'Không gian yên tĩnh',
  name_en = 'Quiet & focus',
  hero_image = '/images/lifestyles/mountain-mist.jpg'
WHERE slug = 'mountain-mist';

UPDATE lifestyles SET
  name_vi = 'Làm việc & nghỉ dưỡng',
  name_en = 'Work & retreat',
  hero_image = '/images/lifestyles/island-life.jpg'
WHERE slug = 'island-life';

-- Not on the homepage today, but they use stay photos too; keep every
-- lifestyle cover on the same shelf.
UPDATE lifestyles SET
  hero_image = '/images/lifestyles/heritage-slow.jpg'
WHERE slug = 'heritage-slow';

UPDATE lifestyles SET
  hero_image = '/images/lifestyles/solo-nomad.jpg'
WHERE slug = 'solo-nomad';
