-- 0028_localize_stay_titles_vi.sql — Vietnamese titles for the last six stays.
--
-- Four live stays still carried the English string in stays.title_vi, so with
-- the VI locale selected their cards read English next to fully Vietnamese
-- neighbours ("Son Tra Horizon Terrace" beside "Nhà Gỗ Rừng Thông Đà Lạt"). Two
-- more were only half translated ("An Thượng Coastal Atelier", "Thảo Điền
-- Founders Coliving"), which is the same inconsistency wearing a Vietnamese
-- word as a disguise.
--
-- Each translation follows the wording the stay's own subtitle_vi already uses,
-- so title and subtitle agree:
--
--   Son Tra Horizon Terrace    -> Căn Hộ Ban Công Sơn Trà
--                                 (subtitle: "Căn hộ ban công toàn cảnh vịnh
--                                 Đà Nẵng & bán đảo Sơn Trà")
--   Han River Dragon Loft      -> Căn Hộ Gác Lửng Cầu Rồng
--                                 (subtitle: "Căn hộ gác lửng hướng sông Hàn và
--                                 Cầu Rồng ngay trung tâm Đà Nẵng")
--   Tay Ho Jade Lake Residence -> Căn Hộ Jade Hồ Tây
--   Perfume River Suites       -> Suite Sông Hương
--                                 (Perfume River is the Sông Hương; "suite" is
--                                 standard Vietnamese hospitality wording)
--   An Thuong Coastal Atelier  -> Atelier Biển An Thượng
--   Thao Dien Founders House   -> Nhà Founders Thảo Điền
--
-- This matters more now that a card title is a single truncated line: a long
-- English title clips mid-word, and every card in a VI list should be in the
-- same language.
--
-- title_en is untouched, stays are matched by slug, and no other column changes.
-- Safe to re-run: the statements are idempotent assignments.

UPDATE stays
   SET title_vi = 'Căn Hộ Ban Công Sơn Trà'
 WHERE slug = 'son-tra-peninsula-terrace-da-nang';

UPDATE stays
   SET title_vi = 'Căn Hộ Gác Lửng Cầu Rồng'
 WHERE slug = 'han-river-dragon-loft-da-nang';

UPDATE stays
   SET title_vi = 'Căn Hộ Jade Hồ Tây'
 WHERE slug = 'tay-ho-jade-residence-hanoi';

UPDATE stays
   SET title_vi = 'Suite Sông Hương'
 WHERE slug = 'perfume-river-suites-2ad6e4';

UPDATE stays
   SET title_vi = 'Atelier Biển An Thượng'
 WHERE slug = 'my-khe-coastal-atelier-da-nang';

UPDATE stays
   SET title_vi = 'Nhà Founders Thảo Điền'
 WHERE slug = 'thao-dien-founders-coliving-saigon';
