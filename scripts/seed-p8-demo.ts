/**
 * Local-only P8 demo fixture: living costs, deposit and area.
 *
 * Costs and shared area go through the real host path
 * (`updateHostStayConfiguration`) so every value is host-authored and validated
 * exactly like production input; per-room areas are written with the same
 * columns the rooms API uses. No runtime defaults and no backfill: a stay we do
 * not touch keeps whatever the host declared (usually nothing = "chưa khai báo").
 *
 *   Dalat villa  → full declaration (usage electricity/water, fixed parking,
 *                  extra-guest fee, cleaning at check-out, refundable deposit)
 *   Da Nang flat → thin declaration (most lines "included") + room/shared area
 *   Legacy trip  → one booking whose snapshot predates P8 (policyVersion 1) so
 *                  "historical data unavailable" can be reviewed
 *
 *   npx tsx scripts/seed-p8-demo.ts
 */
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { dbQuery } from '@/lib/db';
import { EMPTY_ITEM, serializeLivingCosts, type LivingCosts } from '@/lib/living-costs';
import { createStayBooking } from '@/modules/bookings';
import { updateHostStayConfiguration } from '@/modules/host';
import { fetchSessionUserByEmail } from '../tests/helpers/session-user';

const HOST_EMAIL = 'host@vietnomad.demo';

const item = (over: Partial<typeof EMPTY_ITEM>) => ({ ...EMPTY_ITEM, ...over });

/** Every mandatory figure is explicit: amount + unit + pay-when. */
const RICH_COSTS: LivingCosts = {
  version: 1,
  items: {
    electricity: item({
      mode: 'usage',
      unit: 'kwh',
      rateVnd: 4200,
      payWhen: 'at_checkout',
      calcNoteEn: 'Read from the private meter at check-in and check-out; you pay for the kWh used.',
      calcNoteVi: 'Chốt đồng hồ riêng khi nhận và trả phòng; bạn trả theo số kWh đã dùng.',
    }),
    water: item({
      mode: 'usage',
      unit: 'm3',
      rateVnd: 25000,
      payWhen: 'at_checkout',
      calcNoteEn: 'Meter reading at check-out, 25,000 ₫ per m³.',
      calcNoteVi: 'Chốt số nước khi trả phòng, 25.000 ₫ mỗi m³.',
    }),
    internet: item({ mode: 'included' }),
    cleaningPeriodic: item({
      mode: 'fixed',
      amountVnd: 120000,
      unit: 'per_night',
      payWhen: 'during_stay',
    }),
    cleaningCheckout: item({
      mode: 'fixed',
      amountVnd: 250000,
      unit: 'per_stay',
      payWhen: 'at_checkout',
    }),
    parking: item({
      mode: 'fixed',
      amountVnd: 300000,
      unit: 'per_vehicle_month',
      monthRule: 'prorate_days',
      payWhen: 'at_checkin',
    }),
    pets: item({ mode: 'not_applicable' }),
    extraGuest: item({
      mode: 'fixed',
      amountVnd: 200000,
      unit: 'per_person_night',
      includedGuests: 2,
      payWhen: 'at_checkin',
    }),
  },
  other: [],
  deposit: {
    required: true,
    amountVnd: 3000000,
    payWhen: 'at_checkin',
    method: 'cash',
    deductionNoteEn: 'Deductions only for damage or loss proven with photos or messages.',
    deductionNoteVi: 'Chỉ khấu trừ thiệt hại hoặc mất mát có ảnh/tin nhắn chứng minh.',
    refundWithinDays: 3,
  },
};

const SPARSE_COSTS: LivingCosts = {
  version: 1,
  items: {
    electricity: item({ mode: 'included' }),
    water: item({ mode: 'included' }),
    internet: item({ mode: 'included' }),
    cleaningPeriodic: item({ mode: 'included' }),
    cleaningCheckout: item({ mode: 'free' }),
    parking: item({ mode: 'free', unit: 'per_vehicle_month' }),
  },
  other: [],
  deposit: {
    required: false,
    amountVnd: null,
    payWhen: null,
    method: null,
    deductionNoteEn: '',
    deductionNoteVi: '',
    refundWithinDays: null,
  },
};

async function markOneLegacyBooking(keepBookingId: string): Promise<void> {
  const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  const rows = await dbQuery<{ id: string; booking_code: string; policy_snapshot: unknown }>(
    `SELECT id, booking_code, policy_snapshot FROM bookings
     WHERE guest_id = $1 AND policy_snapshot IS NOT NULL AND id <> $2
     ORDER BY created_at DESC LIMIT 1`,
    [guest.id, keepBookingId],
  );
  const row = rows.rows[0];
  if (!row) return;
  const snapshot = (row.policy_snapshot ?? {}) as Record<string, unknown>;
  if (snapshot.policyVersion === 1) {
    console.log(`P8 legacy snapshot already present · ${row.booking_code}`);
    return;
  }
  // Simulate a pre-P8 booking: rules frozen, no cost record at all.
  await dbQuery(
    `UPDATE bookings SET policy_snapshot = $2::jsonb WHERE id = $1`,
    [
      row.id,
      JSON.stringify({
        houseRules: snapshot.houseRules ?? {},
        petFriendly: Boolean(snapshot.petFriendly),
        checkinFrom: snapshot.checkinFrom ?? '14:00',
        checkoutBefore: snapshot.checkoutBefore ?? '12:00',
        minNights: snapshot.minNights ?? 7,
        cancellationPolicy: snapshot.cancellationPolicy ?? 'flexible',
        capturedAt: snapshot.capturedAt ?? new Date().toISOString(),
        policyVersion: 1,
      }),
    ],
  );
  console.log(`P8 legacy snapshot    · ${row.booking_code} (policyVersion 1)`);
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

  await updateHostStayConfiguration(host, rich.id, {
    livingCosts: RICH_COSTS,
    sharedAreaSqm: 40,
  });
  const richRooms = await dbQuery<{ id: string }>(
    `SELECT id FROM stay_rooms WHERE stay_id = $1 ORDER BY max_guests ASC`,
    [rich.id],
  );
  for (const [index, room] of richRooms.rows.entries()) {
    // Room areas mirror exactly what the rooms API writes (no invented figure).
    await dbQuery(`UPDATE stay_rooms SET area_sqm = $2 WHERE id = $1`, [
      room.id,
      index === 0 ? 32 : 45,
    ]);
  }
  console.log(`P8 rich costs         → /stays/${rich.slug}`);

  await updateHostStayConfiguration(host, sparse.id, {
    livingCosts: SPARSE_COSTS,
    sharedAreaSqm: 22,
  });
  const sparseRooms = await dbQuery<{ id: string }>(
    `SELECT id FROM stay_rooms WHERE stay_id = $1 ORDER BY max_guests ASC`,
    [sparse.id],
  );
  for (const [index, room] of sparseRooms.rows.entries()) {
    await dbQuery(`UPDATE stay_rooms SET area_sqm = $2 WHERE id = $1`, [
      room.id,
      index === 0 ? 28 : 36,
    ]);
  }
  console.log(`P8 thin costs + area  → /stays/${sparse.slug}`);

  // A booking whose snapshot carries the rich declaration (for My Trips/360).
  const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  // Pick the room that can actually hold the demo party (3 guests).
  const pkg = await dbQuery<{ id: string; room_id: string; max_guests: number }>(
    `SELECT p.id, p.room_id, r.max_guests FROM stay_packages p
     JOIN stay_rooms r ON r.id = p.room_id
     WHERE p.stay_id = $1 AND p.is_listed = TRUE
     ORDER BY r.max_guests DESC, p.wholesale_7_vnd ASC LIMIT 1`,
    [rich.id],
  );
  let createdId = '';
  if (pkg.rows[0]) {
    const created = await createStayBooking(guest, {
      stayId: rich.id,
      roomId: String(pkg.rows[0].room_id),
      packageId: String(pkg.rows[0].id),
      checkIn: addDaysIso(getTodayIsoVietnam(), 150),
      nights: 14,
      guestsCount: Math.min(3, Math.max(1, Number(pkg.rows[0].max_guests) || 1)),
      checkoutMode: 'intent',
    });
    createdId = created.bookingId;
    console.log(`P8 declared booking   · ${created.bookingCode ?? created.bookingId}`);
  }

  // A second, older-style trip: same host, snapshot without any cost record.
  let legacyBookingId = '';
  if (pkg.rows[0]) {
    const legacy = await createStayBooking(guest, {
      stayId: rich.id,
      roomId: String(pkg.rows[0].room_id),
      packageId: String(pkg.rows[0].id),
      checkIn: addDaysIso(getTodayIsoVietnam(), 200),
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
    });
    legacyBookingId = legacy.bookingId;
    console.log(`P8 legacy-source trip · ${legacy.bookingCode ?? legacy.bookingId}`);
  }
  if (legacyBookingId) await markOneLegacyBooking(createdId);

  const check = await dbQuery<{ slug: string; living_costs: unknown }>(
    `SELECT slug, living_costs FROM stays WHERE id = ANY($1::uuid[])`,
    [[rich.id, sparse.id]],
  );
  for (const row of check.rows) {
    const keys = Object.keys((row.living_costs ?? {}) as Record<string, unknown>);
    console.log(`  ${row.slug}: ${keys.join(', ') || 'nothing declared'}`);
  }
  console.log('Sample serialized payload:', Object.keys(serializeLivingCosts(RICH_COSTS)).join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
