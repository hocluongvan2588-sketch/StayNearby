/* Insert demo VietNomad stay_reviews into the local PGlite data dir
   (idempotent; mirrors the demoReviews block in src/lib/db/seed-data.ts).
   Run with the dev server STOPPED so PGlite has exclusive access. */
/* eslint-disable @typescript-eslint/no-require-imports */
const { PGlite } = require('@electric-sql/pglite');

const REVIEWS = [
  ['76000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 5, 'Làm việc ở đây 2 tuần, wifi 600 Mbps ổn định cả ngày. Bếp đầy đủ và cộng đồng thân thiện.', '2026-10-12T09:00:00.000Z'],
  ['76000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000002', 4.5, 'Vị trí Thảo Điền tiện lợi, phòng sạch sẽ. Một ít tiếng ồn buổi tối nhưng nói chung hài lòng.', '2026-10-20T09:00:00.000Z'],
  ['76000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 5, 'View biển cực đẹp, bàn làm việc cạnh cửa sổ. Nhắn tin chủ nhà trả lời rất nhanh.', '2026-09-28T09:00:00.000Z'],
  ['76000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 4, 'Căn hộ gọn gàng, đủ tiện nghi cho tháng ở dài. Máy lạnh hơi yếu vào giờ cao điểm.', '2026-10-05T09:00:00.000Z'],
  ['76000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', 5, 'Đã ở 3 đêm công tác, không gian yên tĩnh, làm việc tập trung tốt. Sẽ quay lại lần sau.', '2026-10-24T09:00:00.000Z'],
  ['76000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000002', 5, 'Tiếng chim buổi sáng và sương mù trên đồi thông, đúng chất Đà Lạt. Bếp lửa chung ấm cúng.', '2026-10-18T09:00:00.000Z'],
];

(async () => {
  const db = new PGlite(process.env.PGLITE_DATA_DIR || '.data/vietnomad-pglite');
  await db.waitReady;
  for (const [id, stayId, guestId, rating, comment, createdAt] of REVIEWS) {
    await db.query(
      `INSERT INTO stay_reviews (
        id, stay_id, booking_id, guest_id, rating,
        cleanliness_rating, communication_rating, workspace_rating, location_rating,
        comment, created_at
      ) VALUES ($1,$2,NULL,$3,$4,5,5,5,5,$5,$6)
      ON CONFLICT (id) DO NOTHING`,
      [id, stayId, guestId, rating, comment, createdAt]
    );
  }
  const res = await db.query('SELECT count(*)::int AS c FROM stay_reviews');
  console.log('stay_reviews total:', res.rows[0].c);
  await db.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
