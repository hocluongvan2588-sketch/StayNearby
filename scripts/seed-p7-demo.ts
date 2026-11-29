/**
 * Local-only demo fixture for the P7 policy screenshots ("Những điều cần biết").
 *
 * The base seed never wrote `stays.house_rules`, so the demo stays only carried
 * check-in/out plus the two booleans. This script fills realistic, host-authored
 * content through the real host write path (`updateHostStayConfiguration`) so
 * the three policy groups can be reviewed with content in them:
 *
 *   Dalat villa  people who visited  → full rental conditions (utilities, deposit, cleaning)
 *   Da Nang flat → thin policy       → proves unset fields are simply not rendered
 *
 * Nothing here is a runtime default: the app shows exactly what the host saved.
 *
 *   npx tsx scripts/seed-p7-demo.ts
 */
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { dbQuery } from '@/lib/db';
import { createStayBooking } from '@/modules/bookings';
import { updateHostStayConfiguration } from '@/modules/host';
import { fetchSessionUserByEmail } from '../tests/helpers/session-user';

const HOST_EMAIL = 'host@vietnomad.demo';

/** Rich policy: every group has real content, including long text behind a modal. */
const RICH_POLICY = {
  quietHours: '22:00 - 07:00',
  smokingAllowed: false,
  partiesAllowed: false,
  petsNote: 'Không nhận thú cưng; có khách sạn thú cưng cách 400m ở An Thượng.',
  extraGuestNote: 'Khách thêm 250.000đ/đêm, tối đa 4 khách.',
  visitorsAllowed: true as boolean | null,
  overnightGuestsAllowed: false as boolean | null,
  additionalRules:
    'Cởi giày khi vào nhà.\nKhông nấu món có mùi mạnh trong phòng ngủ.\nĐóng cửa kính ban công khi bật điều hoà.\nGiữ yên tĩnh sau 22:00 vì đây là khu dân cư.\nVui lòng phân loại rác trước khi trả phòng.',
  utilitiesIncluded: false as boolean | null,
  utilitiesNote: 'Điện 4.200đ/kWh, nước 25.000đ/m³, ghi theo đồng hồ riêng của phòng.',
  securityDepositVnd: 3000000,
  depositNote: 'Hoàn cọc trong 3 ngày làm việc sau khi trả phòng, trừ chi phí hư hỏng.',
  cleaningSchedule: 'Dọn phòng hàng tuần (thứ Bảy), đã gồm trong giá thuê tháng.',
};

/** Sparse policy: proves the guest UI drops fields the host never set. */
const SPARSE_POLICY = {
  quietHours: '23:00 - 06:00',
  smokingAllowed: false,
  partiesAllowed: true,
  petsNote: '',
  extraGuestNote: '',
  visitorsAllowed: null as boolean | null,
  overnightGuestsAllowed: null as boolean | null,
  additionalRules: '',
  utilitiesIncluded: null as boolean | null,
  utilitiesNote: '',
  securityDepositVnd: 0,
  depositNote: '',
  cleaningSchedule: '',
};

async function ensureSnapshotBooking(stayId: string): Promise<void> {
  const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  const existing = await dbQuery<{ id: string }>(
    `SELECT id FROM bookings WHERE guest_id = $1 AND stay_id = $2 AND policy_snapshot IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    [guest.id, stayId],
  );
  if (existing.rows[0]) {
    console.log(`P7 snapshot booking already present · ${existing.rows[0].id}`);
    return;
  }

  const pkg = await dbQuery<{ room_id: string; id: string }>(
    `SELECT p.id, p.room_id FROM stay_packages p
     WHERE p.stay_id = $1 AND p.is_listed = TRUE
     ORDER BY p.wholesale_7_vnd ASC LIMIT 1`,
    [stayId],
  );
  if (!pkg.rows[0]) throw new Error('Rich demo stay has no listed package.');

  const created = await createStayBooking(guest, {
    stayId,
    roomId: String(pkg.rows[0].room_id),
    packageId: String(pkg.rows[0].id),
    checkIn: addDaysIso(getTodayIsoVietnam(), 120),
    nights: 7,
    guestsCount: 2,
    checkoutMode: 'intent',
  });
  console.log(`P7 snapshot booking   · ${created.bookingCode ?? created.bookingId}`);
}

async function main() {
  const host = await fetchSessionUserByEmail(HOST_EMAIL);

  const stays = await dbQuery<{ id: string; slug: string }>(
    `SELECT id, slug FROM stays WHERE host_id = $1 AND status = 'live' ORDER BY created_at ASC`,
    [host.id],
  );
  if (stays.rows.length === 0) {
    throw new Error('Run `npm run db:reset` first: no live stays for the demo host.');
  }

  const rich = stays.rows.find((s) => s.slug.includes('dalat')) ?? stays.rows[0];
  const sparse = stays.rows.find((s) => s.id !== rich.id) ?? rich;

  await updateHostStayConfiguration(host, rich.id, { houseRules: RICH_POLICY });
  console.log(`P7 rich policy     → /stays/${rich.slug}`);

  await updateHostStayConfiguration(host, sparse.id, {
    houseRules: SPARSE_POLICY,
    checkoutBefore: '11:00',
    checkinFrom: '15:00',
  });
  console.log(`P7 sparse policy   → /stays/${sparse.slug}`);

  await ensureSnapshotBooking(rich.id);

  const saved = await dbQuery<{ slug: string; house_rules: unknown }>(
    `SELECT slug, house_rules FROM stays WHERE id = ANY($1::uuid[])`,
    [stays.rows.map((s) => s.id)],
  );
  for (const row of saved.rows) {
    const keys = Object.keys((row.house_rules ?? {}) as Record<string, unknown>);
    console.log(`  ${row.slug}: ${keys.length} rule keys (${keys.join(', ') || 'none'})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
