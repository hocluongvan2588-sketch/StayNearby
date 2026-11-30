-- 0027_restore_vietnomad_content.sql — put the VietNomad words back.
--
-- Rolling the code back to the pre-rebrand tree does not undo row data that
-- earlier migrations already wrote, so this migration restores it. Two sources:
--
--   1. The Stayora rebrand rewrote brand wording inside CMS rows. The forward
--      rewrite collapsed several distinct originals onto one word, so it cannot
--      be reversed by a blind find-and-replace. Each pattern is restored from
--      its own context, longest first:
--
--        '| Stayora' -> '| VietNomad Stays'   (title separator, keeps " Stays")
--        'Stayora'   -> 'VietNomad'           (bare mention, possessive,
--                                              'Stayora Editorial' licence)
--
--      Order matters: the separator rule must run first, otherwise the bare
--      rule turns '| Stayora' into '| VietNomad' and silently drops " Stays".
--      `cms_settings.seo_defaults.siteName` is the one value whose original was
--      'VietNomad Stays' without a separator, so it is set explicitly rather
--      than through the replacement chain.
--
--   2. 0027_home_lifestyle_labels renamed six lifestyles and repointed all
--      eight hero_image values at /images/lifestyles/*.jpg. That directory left
--      with the rollback, so the covers go back to the stay photos recorded in
--      src/lib/db/seed-data.ts, which are still in public/. Descriptions were
--      never touched by it and stay as they are.
--
-- Deliberately not rewritten: stays.verification_tier ('VIETNOMAD_CERTIFIED'),
-- promotions.funding_source, every slug column, and internal identifiers such
-- as cookie names, .ics UIDs and utm_source=vietnomad_guide. They read like
-- brand strings but they are technical values.
--
-- Idempotent: every statement is guarded, so re-running changes nothing.

-- 1. LIFESTYLE LABELS AND COVERS -------------------------------------------
-- Restores the eight rows to src/lib/db/seed-data.ts. The guard keeps this a
-- no-op on a database that was never labelled by 0027_home_lifestyle_labels.
UPDATE lifestyles AS l
SET name_en    = s.name_en,
    name_vi    = s.name_vi,
    hero_image = s.hero_image
FROM (VALUES
  ('beach-surf',        'Beach & Surf',       'Sống Biển & Lướt Sóng',  '/images/stays/danang-mykhe-atelier.jpg'),
  ('city-pulse',        'City Pulse',         'Nhịp Sống Đô Thị',       '/images/stays/saigon-thaodien-coliving.jpg'),
  ('heritage-slow',     'Heritage Slow',      'Di Sản Sống Chậm',       '/images/stays/hoian-camchau-garden.jpg'),
  ('mountain-mist',     'Mountain & Mist',    'Rừng Thông & Sương Mù',  '/images/stays/dalat-pine-sanctuary.jpg'),
  ('coliving-founders', 'Coliving & Founders','Coliving & Cộng Đồng',   '/images/workspaces/vietnam-coworking-lounge.jpg'),
  ('eco-wellness',      'Eco & Wellness',     'Xanh & Cân Bằng',        '/images/stays/hoian-camchau-garden.jpg'),
  ('island-life',       'Island Workcation',  'Làm Việc Trên Đảo',      '/images/stays/phuquoc-coastal-villa.jpg'),
  ('solo-nomad',        'Solo Nomad',         'Độc Hành Tự Do',         '/images/stays/hanoi-tayho-jade.jpg')
) AS s(slug, name_en, name_vi, hero_image)
WHERE l.slug = s.slug
  AND (l.name_en, l.name_vi, l.hero_image)
      IS DISTINCT FROM (s.name_en, s.name_vi, s.hero_image);

-- 2. SEO DEFAULTS -----------------------------------------------------------
-- Original in 0008_cms_pro.sql is "siteName":"VietNomad Stays".
UPDATE cms_settings
SET value_json = jsonb_set(value_json, '{siteName}', '"VietNomad Stays"'::jsonb)
WHERE key = 'seo_defaults'
  AND value_json ->> 'siteName' IS DISTINCT FROM 'VietNomad Stays';

-- 3. TITLE SEPARATORS -------------------------------------------------------
-- 0008_cms_pro.sql and 0012_wifi_integrity.sql both write '<title> | VietNomad
-- Stays'. Separator rule first, then anything left over.
UPDATE cms_contents
SET seo_title = replace(replace(seo_title, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad')
WHERE seo_title LIKE '%Stayora%';

UPDATE cms_categories
SET seo_title        = replace(replace(seo_title, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    seo_description  = replace(replace(seo_description, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    description_en   = replace(replace(description_en, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    description_vi   = replace(replace(description_vi, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad')
WHERE seo_title LIKE '%Stayora%'
   OR seo_description LIKE '%Stayora%'
   OR description_en LIKE '%Stayora%'
   OR description_vi LIKE '%Stayora%';

-- 4. ARTICLE BODIES ---------------------------------------------------------
-- Block documents are JSON text; a plain replace on the canonical text form is
-- safe because 'Stayora' contains no character JSON escapes. Casting back to
-- jsonb is a value-preserving round trip.
UPDATE cms_contents
SET body_doc_en      = replace(body_doc_en::text, 'Stayora', 'VietNomad')::jsonb,
    body_doc_vi      = replace(body_doc_vi::text, 'Stayora', 'VietNomad')::jsonb,
    published_doc_en = replace(published_doc_en::text, 'Stayora', 'VietNomad')::jsonb,
    published_doc_vi = replace(published_doc_vi::text, 'Stayora', 'VietNomad')::jsonb,
    published_snapshot = replace(published_snapshot::text, 'Stayora', 'VietNomad')::jsonb
WHERE body_doc_en::text LIKE '%Stayora%'
   OR body_doc_vi::text LIKE '%Stayora%'
   OR published_doc_en::text LIKE '%Stayora%'
   OR published_doc_vi::text LIKE '%Stayora%'
   OR published_snapshot::text LIKE '%Stayora%';

-- Plain-text article columns, same two rules.
UPDATE cms_contents
SET title_en    = replace(replace(title_en, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    title_vi    = replace(replace(title_vi, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    excerpt_en  = replace(replace(excerpt_en, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    excerpt_vi  = replace(replace(excerpt_vi, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    body_en     = replace(replace(body_en, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    body_vi     = replace(replace(body_vi, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    og_title    = replace(replace(og_title, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    og_description = replace(replace(og_description, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    seo_description = replace(replace(seo_description, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad'),
    breadcrumb_title = replace(replace(breadcrumb_title, '| Stayora', '| VietNomad Stays'), 'Stayora', 'VietNomad')
WHERE title_en LIKE '%Stayora%' OR title_vi LIKE '%Stayora%'
   OR excerpt_en LIKE '%Stayora%' OR excerpt_vi LIKE '%Stayora%'
   OR body_en LIKE '%Stayora%' OR body_vi LIKE '%Stayora%'
   OR og_title LIKE '%Stayora%' OR og_description LIKE '%Stayora%'
   OR seo_description LIKE '%Stayora%' OR breadcrumb_title LIKE '%Stayora%';

-- 5. PARTNER PERKS ----------------------------------------------------------
-- seed-bos.ts writes '... for VietNomad guests'; the bare rule restores it.
UPDATE local_partners
SET perk_offer = replace(perk_offer, 'Stayora', 'VietNomad')
WHERE perk_offer LIKE '%Stayora%';

-- 6. MEDIA LICENCE LABEL ----------------------------------------------------
-- The column DEFAULT is still 'VietNomad Editorial' (0008_cms_pro.sql was
-- applied before the rebrand edited the file), so only stray rows need fixing.
UPDATE cms_media
SET license = replace(license, 'Stayora Editorial', 'VietNomad Editorial')
WHERE license LIKE '%Stayora%';

-- 7. DROP THE ORPHANED MIGRATION RECORD ------------------------------------
-- 0027_home_lifestyle_labels.sql no longer exists in the tree and its effects
-- are reverted above. On the production database it was run outside
-- scripts/migrate.ts and so left no row in schema_migrations, which makes this
-- a no-op there. It still matters for any database that did record it:
-- migrate.ts skips by filename, so a leftover row would turn a future restore
-- of that file into a silent no-op.
DELETE FROM schema_migrations
WHERE filename = '0027_home_lifestyle_labels.sql';
