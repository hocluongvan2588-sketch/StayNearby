/**
 * P8 — Living costs & deposit, asset responsibility, area.
 *
 * The contract these tests pin:
 *  - a fee is either declared with amount + unit + pay-when, or it is not
 *    declared at all (never "0 ₫", never a guess);
 *  - totals only add what is knowable for the selected nights/guests, and a
 *    usage-based line keeps the total labelled "predetermined";
 *  - monthly fees follow the host's published rule (no ceil(nights/30));
 *  - the booking snapshot freezes costs + nights/guests + policy version, and a
 *    pre-P8 snapshot is reported as unavailable instead of being "filled in";
 *  - extensions re-confirm the terms and never rewrite the confirmed part;
 *  - a listing can be saved as a draft but cannot open for booking while an
 *    essential line is undeclared.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { formatArea, formatAreaPrimary } from '@/lib/i18n';
import {
  EMPTY_ITEM,
  EMPTY_LIVING_COSTS,
  computeLivingCostSummary,
  findVagueFeeWording,
  hasDeclaredCosts,
  isLivingCostsComplete,
  missingEssentialCosts,
  parseLivingCosts,
  validateLivingCosts,
  type LivingCosts,
} from '@/lib/living-costs';
import {
  buildPolicyGroups,
  isLegacyPolicySnapshot,
  parsePolicySnapshot,
  buildPolicySnapshot,
} from '@/lib/stay-policy';
import { createStayBooking, getMemberDashboard } from '@/modules/bookings';
import { submitHostStayForReview, updateHostStayConfiguration } from '@/modules/host';
import { createStayExtensionRequest } from '@/modules/stay-extensions';
import { getBookingDetail360 } from '@/modules/admin-bos/operations';
import { getStayDetailBySlug, searchStays } from '@/modules/catalog';
import { listingPatchSchema } from '@/lib/listing-form-schema';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let admin: SessionUser;
let stayId: string;
let staySlug: string;
let roomId: string;
let packageId: string;

const today = getTodayIsoVietnam();

/** Rich declaration used across the suite: fixed + usage + extra guest + deposit. */
function richCosts(): LivingCosts {
  return {
    version: 1,
    items: {
      electricity: {
        ...EMPTY_ITEM,
        mode: 'usage',
        unit: 'kwh',
        rateVnd: 4000,
        payWhen: 'at_checkout',
        calcNoteEn: 'Meter reading at check-in and check-out.',
        calcNoteVi: 'Chốt số điện khi nhận và trả phòng.',
      },
      water: { ...EMPTY_ITEM, mode: 'included' },
      internet: { ...EMPTY_ITEM, mode: 'included' },
      cleaningCheckout: {
        ...EMPTY_ITEM,
        mode: 'fixed',
        amountVnd: 200000,
        unit: 'per_stay',
        payWhen: 'at_checkin',
      },
      parking: {
        ...EMPTY_ITEM,
        mode: 'fixed',
        amountVnd: 900000,
        unit: 'per_month',
        monthRule: 'prorate_days',
        payWhen: 'during_stay',
      },
      extraGuest: {
        ...EMPTY_ITEM,
        mode: 'fixed',
        amountVnd: 150000,
        unit: 'per_person_night',
        includedGuests: 1,
        payWhen: 'at_checkin',
      },
    },
    other: [],
    deposit: {
      required: true,
      amountVnd: 2000000,
      payWhen: 'at_checkin',
      method: 'cash',
      deductionNoteEn: 'Only proven damage.',
      deductionNoteVi: 'Chỉ khấu trừ hư hỏng có chứng cứ.',
      refundWithinDays: 3,
    },
  };
}

/**
 * The four mandatory declarations: electricity, water, internet and an explicit
 * yes/no on the security deposit. "Declared" never means "charged".
 */
const essentials = (): LivingCosts => ({
  version: 1,
  items: {
    electricity: { ...EMPTY_ITEM, mode: 'included' },
    water: { ...EMPTY_ITEM, mode: 'included' },
    internet: { ...EMPTY_ITEM, mode: 'included' },
  },
  other: [],
  deposit: { ...EMPTY_LIVING_COSTS.deposit, required: false },
});

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p8-costs-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  delete process.env.RESEND_API_KEY;
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  admin = await fetchSessionUserByEmail('admin@vietnomad.demo');

  const stayRes = await dbQuery<{ id: string; slug: string }>(
    `SELECT s.id, s.slug FROM stays s WHERE s.host_id = $1 AND s.status = 'live'
     ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);
  staySlug = String(stayRes.rows[0]!.slug);

  roomId = crypto.randomUUID();
  packageId = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features, area_sqm)
     VALUES ($1,$2,'P8 Cost Studio','Studio chi phí P8','Cost studio.','Studio chi phí.',
       12, 1, 1, '/images/rooms/p8-cost.jpg', '["wifi"]'::jsonb, 34)`,
    [roomId, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P8 cost package','Gói chi phí P8','Cost package.','Gói chi phí.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 6300000, 12600000, 18900000, 27000000, 900000)`,
    [packageId, stayId, roomId],
  );
  // A card now presents one coherent pair: the cheapest listed package and
  // THAT package's own room (never a package next to a bigger room's specs).
  // Keep this suite's own cost package as the stay's only listed one, so the
  // pair the card presents is the 34 m² studio declared above.
  await dbQuery(
    `UPDATE stay_packages SET is_listed = FALSE WHERE stay_id = $1 AND id <> $2`,
    [stayId, packageId],
  );
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P8 living-cost declaration', () => {
  it('treats "undeclared" as its own state, never as zero', () => {
    const parsed = parseLivingCosts(null);
    expect(parsed.items).toEqual({});
    expect(hasDeclaredCosts(parsed)).toBe(false);
    expect(missingEssentialCosts(parsed)).toEqual([
      'electricity',
      'water',
      'internet',
      'deposit',
    ]);
    expect(isLivingCostsComplete(parsed)).toBe(false);

    const withZero = parseLivingCosts({
      items: { electricity: { mode: 'undeclared', amountVnd: 0 } },
    });
    expect(withZero.items.electricity).toBeUndefined();
  });

  it('requires amount + unit + pay-when on a fixed fee', () => {
    const missingAmount = validateLivingCosts({
      ...essentials(),
      items: {
        ...essentials().items,
        cleaningCheckout: { ...EMPTY_ITEM, mode: 'fixed', unit: 'per_stay', payWhen: 'at_checkout' },
      },
    });
    expect(missingAmount.some((i) => i.field === 'cleaningCheckout')).toBe(true);

    const ok = validateLivingCosts(richCosts());
    expect(ok).toEqual([]);
  });

  it('refuses "contact us for the price" and free text standing in for a number', () => {
    const vague = validateLivingCosts({
      ...essentials(),
      items: {
        ...essentials().items,
        cleaningCheckout: {
          ...EMPTY_ITEM,
          mode: 'fixed',
          amountVnd: 100000,
          unit: 'per_stay',
          payWhen: 'at_checkout',
          calcNoteEn: 'Contact us for the price.',
        },
      },
    });
    expect(vague.some((i) => i.field === 'cleaningCheckout')).toBe(true);
    expect(findVagueFeeWording('Liên hệ để biết giá')).not.toBeNull();
    expect(findVagueFeeWording('200.000 ₫ mỗi lần')).toBeNull();
  });

  it('needs a monthly rule and a complete deposit policy', () => {
    const noRule = validateLivingCosts({
      ...essentials(),
      items: {
        ...essentials().items,
        parking: {
          ...EMPTY_ITEM,
          mode: 'fixed',
          amountVnd: 900000,
          unit: 'per_month',
          payWhen: 'during_stay',
        },
      },
    });
    expect(noRule.some((i) => i.field === 'parking')).toBe(true);

    const incompleteDeposit = validateLivingCosts({
      ...essentials(),
      deposit: { ...EMPTY_LIVING_COSTS.deposit, required: true, amountVnd: 2000000 },
    });
    expect(incompleteDeposit.some((i) => i.field.startsWith('deposit'))).toBe(true);
  });

  it('accepts the shape the listing PATCH schema sends', () => {
    expect(listingPatchSchema.safeParse({ livingCosts: essentials() }).success).toBe(true);
    expect(
      listingPatchSchema.safeParse({
        livingCosts: { items: { electricity: { mode: 'cheap' } } },
      }).success,
    ).toBe(false);
  });
});

describe('P8 totals for real stay lengths', () => {
  const cases: Array<{ nights: number; guests: number }> = [
    { nights: 7, guests: 1 },
    { nights: 14, guests: 2 },
    { nights: 30, guests: 2 },
    { nights: 45, guests: 3 },
    { nights: 90, guests: 2 },
  ];

  it.each(cases)('computes 7/14/30/45/90-night stays ($nights nights, $guests guests)', ({
    nights,
    guests,
  }) => {
    const summary = computeLivingCostSummary(richCosts(), { nights, guests }, 'en');
    // Fixed per-stay cleaning + per-person/night extra guest (1 included).
    const extraGuests = Math.max(0, guests - 1);
    const expectedExtra = 150000 * extraGuests * nights;
    // Monthly parking prorated by days (900,000 / 30 per night).
    const parking = 900000 * (nights / 30);
    expect(summary.fixedTotalVnd).toBeCloseTo(200000 + expectedExtra + parking, 5);
    // Usage lines never enter a total.
    expect(summary.hasUsage).toBe(true);
    expect(summary.usageLines.map((l) => l.key)).toContain('electricity');
    expect(summary.dueAtCheckinExtrasVnd).toBe(200000 + expectedExtra);
    expect(summary.dueDuringStayVnd).toBeCloseTo(parking, 5);
    // The deposit is reported once and never added to the totals.
    expect(summary.deposit?.amountVnd).toBe(2000000);
  });

  it('follows the host rule instead of ceil(nights/30)', () => {
    const prorated = computeLivingCostSummary(
      {
        ...essentials(),
        items: {
          ...essentials().items,
          parking: {
            ...EMPTY_ITEM,
            mode: 'fixed',
            amountVnd: 900000,
            unit: 'per_month',
            monthRule: 'prorate_days',
            payWhen: 'during_stay',
          },
        },
      },
      { nights: 31, guests: 1 },
      'en',
    );
    expect(prorated.fixedTotalVnd).toBeCloseTo(930000, 5);

    const fullMonths = computeLivingCostSummary(
      {
        ...essentials(),
        items: {
          ...essentials().items,
          parking: {
            ...EMPTY_ITEM,
            mode: 'fixed',
            amountVnd: 900000,
            unit: 'per_month',
            monthRule: 'per_full_month',
            payWhen: 'during_stay',
          },
        },
      },
      { nights: 31, guests: 1 },
      'en',
    );
    expect(fullMonths.fixedTotalVnd).toBe(900000);
  });

  it('shows nothing when a guest count adds no row', () => {
    const solo = computeLivingCostSummary(richCosts(), { nights: 7, guests: 1 }, 'en');
    expect(solo.lines.some((l) => l.key === 'extraGuest')).toBe(false);
  });

  it('groups costs into the three "Things to know" groups', () => {
    const groups = buildPolicyGroups(
      {
        houseRules: {
          quietHours: '22:00 - 07:00',
          smokingAllowed: false,
          partiesAllowed: false,
          petsNote: '',
          extraGuestNote: '',
          visitorsAllowed: null,
          overnightGuestsAllowed: null,
          additionalRules: '',
        },
        petFriendly: false,
        checkinFrom: '14:00',
        checkoutBefore: '12:00',
        minNights: 7,
        cancellationPolicy: 'flexible',
        livingCosts: richCosts(),
        nights: 14,
        guests: 2,
      },
      'vi',
    );
    expect(groups.conditions.map((r) => r.key)).toContain('cost:electricity');
    expect(groups.assetClauses).toHaveLength(6);
    expect(groups.deposit?.amountVnd).toBe(2000000);
    expect(groups.hasDeclaredCosts).toBe(true);
  });
});

describe('P8 area', () => {
  it('stores private room area and shared area, and never invents one', async () => {
    await updateHostStayConfiguration(host, stayId, { sharedAreaSqm: 25 });
    const detail = await getStayDetailBySlug(staySlug);
    expect(detail?.sharedAreaSqm).toBe(25);
    const room = detail?.rooms.find((r) => r.id === roomId);
    expect(room?.areaSqm).toBe(34);

    const cards = await searchStays({});
    const card = cards.find((s) => s.id === stayId);
    expect(card).toBeTruthy();
    // The card presents the private area of the room the presented package
    // belongs to — and nothing when no area was declared.
    expect(card!.areaSqm).toBe(34);

    // m² is the primary unit in both locales; English adds the conversion.
    expect(formatArea(34, 'vi')).toBe('34 m²');
    expect(formatArea(34, 'en')).toBe('34 m² (366 sq ft)');
    expect(formatAreaPrimary(34)).toBe('34 m²');
    expect(formatArea(null, 'en')).toBe('');
  });
});

describe('P8 draft vs opening for booking', () => {
  it('allows a draft save but blocks opening for booking without essentials', async () => {
    // Draft save with an incomplete declaration is fine.
    await updateHostStayConfiguration(host, stayId, {
      livingCosts: { ...essentials(), items: { electricity: { ...EMPTY_ITEM, mode: 'included' } } },
    });

    const draft = await dbQuery<{ living_costs: unknown }>(
      `SELECT living_costs FROM stays WHERE id = $1`,
      [stayId],
    );
    expect(hasDeclaredCosts(parseLivingCosts(draft.rows[0]!.living_costs))).toBe(true);

    // A draft listing cannot be flipped live while essentials are missing.
    // Take the live demo stay back to "paused" with only one essential declared.
    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);
    await updateHostStayConfiguration(host, stayId, {
      livingCosts: { ...essentials(), items: { electricity: { ...EMPTY_ITEM, mode: 'included' } } },
    });

    await expect(
      updateHostStayConfiguration(host, stayId, { status: 'live' }),
    ).rejects.toThrow(/Declare these before/i);

    // Declaring the essentials lets it open again.
    await updateHostStayConfiguration(host, stayId, { livingCosts: essentials() });
    await expect(
      updateHostStayConfiguration(host, stayId, { status: 'live' }),
    ).resolves.toBeTruthy();
  });

  it('requires the deposit to be answered (yes or no) before submission', () => {
    const withoutDepositAnswer: LivingCosts = {
      version: 1,
      items: essentials().items,
      other: [],
      deposit: EMPTY_LIVING_COSTS.deposit,
    };
    expect(missingEssentialCosts(withoutDepositAnswer)).toEqual(['deposit']);
    // Answering "no deposit" is a complete declaration — declaring is not charging.
    expect(missingEssentialCosts(essentials())).toEqual([]);
    // ...and so is a fully specified deposit.
    expect(missingEssentialCosts(richCosts())).toEqual([]);
  });

  it('blocks review submission for a listing whose room has no declared area', async () => {
    const noAreaRoom = crypto.randomUUID();
    const noAreaStay = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO stays (id, host_id, destination_id, slug, registration_code, title_en, title_vi,
         subtitle_en, subtitle_vi, description_en, description_vi, neighborhood_en, neighborhood_vi,
         exact_address, checkin_instructions_en, checkin_instructions_vi, property_type,
         business_model, status, hero_image, gallery_images, amenities, nearby_coworking,
         is_instant_book, cancellation_policy, kitchen_type, laundry_type, checkin_from,
         checkout_before, default_min_nights, house_rules, workspace_summary_en,
         workspace_summary_vi, host_bio_en, host_bio_vi, living_costs, workspace_photo_url,
         map_x, map_y)
       SELECT $1::uuid, s.host_id, s.destination_id, $3, 'P8-NOAREA', 'P8 area', 'P8 diện tích',
              '', '', 'Area draft', 'Nháp diện tích', 'An Thuong', 'An Thượng', '12 Test Street',
              'Lockbox', 'Hộp khoá', 'apartment', 'booking_flow', 'draft', s.hero_image,
              s.gallery_images, s.amenities, s.nearby_coworking, TRUE, 'flexible', 'full',
              'in_unit', '14:00', '12:00', 7, '{}'::jsonb, s.workspace_summary_en,
              s.workspace_summary_vi, s.host_bio_en, s.host_bio_vi, $4::jsonb,
              s.workspace_photo_url, s.map_x, s.map_y
       FROM stays s WHERE s.id = $2::uuid`,
      [noAreaStay, stayId, `p8-no-area-${noAreaStay.slice(0, 8)}`, JSON.stringify(essentials())],
    );
    await dbQuery(
      `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
         max_guests, beds_count, units_total, room_image, room_features)
       VALUES ($1::uuid, $2::uuid, 'No-area room', 'Phòng thiếu diện tích', 'Room.', 'Phòng.',
         2, 1, 1, '/images/rooms/p8-noarea.jpg', '[]'::jsonb)`,
      [noAreaRoom, noAreaStay],
    );

    await expect(submitHostStayForReview(host, noAreaStay)).rejects.toThrow(/private area/i);

    // Declaring the area (and nothing else invented) lets it go to review.
    await dbQuery(`UPDATE stay_rooms SET area_sqm = 27 WHERE id = $1::uuid`, [noAreaRoom]);
    await expect(submitHostStayForReview(host, noAreaStay)).resolves.toEqual({
      status: 'pending_review',
    });
  });

  it('rejects an invalid declaration on the write path', async () => {
    await expect(
      updateHostStayConfiguration(host, stayId, {
        livingCosts: {
          ...essentials(),
          items: {
            ...essentials().items,
            cleaningCheckout: {
              ...EMPTY_ITEM,
              mode: 'fixed',
              amountVnd: 0,
              unit: 'per_stay',
              payWhen: 'at_checkin',
            },
          },
        },
      }),
    ).rejects.toThrow();
  });

  it('keeps guest and admin out of the host write path', async () => {
    await expect(
      updateHostStayConfiguration(guest, stayId, { sharedAreaSqm: 10 }),
    ).rejects.toThrow();
  });
});

describe('P8 booking snapshot & extension', () => {
  let bookingId = '';

  it('freezes costs, nights, guests and the policy version at booking', async () => {
    await updateHostStayConfiguration(host, stayId, {
      livingCosts: richCosts(),
      sharedAreaSqm: 25,
    });

    const created = await createStayBooking(guest, {
      stayId,
      roomId,
      packageId,
      checkIn: addDaysIso(today, 40),
      nights: 14,
      guestsCount: 2,
      checkoutMode: 'intent',
    });
    bookingId = created.bookingId;
    // Extensions only apply to confirmed bookings; confirm it the way the
    // gateway callback would (amounts untouched).
    await dbQuery(
      `UPDATE bookings SET booking_status = 'confirmed', status = 'RESERVED_LOCKED' WHERE id = $1`,
      [bookingId],
    );

    const stored = await dbQuery<{ policy_snapshot: unknown }>(
      `SELECT policy_snapshot FROM bookings WHERE id = $1`,
      [bookingId],
    );
    const snapshot = parsePolicySnapshot(stored.rows[0]!.policy_snapshot)!;
    expect(snapshot.policyVersion).toBe(2);
    expect(snapshot.nights).toBe(14);
    expect(snapshot.guests).toBe(2);
    expect(snapshot.livingCosts?.items.cleaningCheckout?.amountVnd).toBe(200000);
    expect(snapshot.livingCosts?.deposit.amountVnd).toBe(2000000);

    // Host changes costs afterwards: the booking keeps the agreed snapshot.
    await updateHostStayConfiguration(host, stayId, {
      livingCosts: {
        ...richCosts(),
        items: {
          ...richCosts().items,
          cleaningCheckout: {
            ...EMPTY_ITEM,
            mode: 'fixed',
            amountVnd: 900000,
            unit: 'per_stay',
            payWhen: 'at_checkin',
          },
        },
      },
    });

    const dashboard = await getMemberDashboard(guest.id);
    const trip = dashboard.bookings.find((b) => b.id === bookingId) as unknown as {
      policySnapshot: ReturnType<typeof parsePolicySnapshot>;
    };
    expect(trip.policySnapshot?.livingCosts?.items.cleaningCheckout?.amountVnd).toBe(200000);
    expect(trip.policySnapshot?.nights).toBe(14);
  });

  it('reports a pre-P8 snapshot as unavailable instead of borrowing today’s data', async () => {
    await dbQuery(
      `UPDATE bookings SET policy_snapshot = $2::jsonb WHERE id = $1`,
      [
        bookingId,
        JSON.stringify({
          houseRules: {},
          petFriendly: false,
          checkinFrom: '14:00',
          checkoutBefore: '12:00',
          minNights: 7,
          cancellationPolicy: 'flexible',
          capturedAt: new Date().toISOString(),
          policyVersion: 1,
        }),
      ],
    );
    const detail = await getBookingDetail360(
      { userId: admin.id, email: admin.email, role: 'admin', hasPiiAccess: true } as never,
      bookingId,
    );
    const snapshot = parsePolicySnapshot(detail.policy.snapshot)!;
    expect(isLegacyPolicySnapshot(snapshot)).toBe(true);
    // No cost lines were invented for the legacy booking.
    expect(Object.keys(snapshot.livingCosts?.items ?? {})).toHaveLength(0);
  });

  it('requires an explicit re-confirmation to extend and never edits the original nights', async () => {
    const before = await dbQuery<{ nights: number; check_out: string }>(
      `SELECT nights, check_out::text AS check_out FROM bookings WHERE id = $1`,
      [bookingId],
    );

    const currentCheckOut = String(before.rows[0]!.check_out).slice(0, 10);
    await expect(
      createStayExtensionRequest(guest, bookingId, {
        requestedCheckOut: addDaysIso(currentCheckOut, 3),
      }),
    ).rejects.toThrow(/Confirm the costs/i);

    const created = await createStayExtensionRequest(guest, bookingId, {
      requestedCheckOut: addDaysIso(currentCheckOut, 3),
      acceptedPolicy: true,
    });

    const snapRes = await dbQuery<{ policy_snapshot: unknown }>(
      `SELECT policy_snapshot FROM stay_extension_requests WHERE id = $1`,
      [created.extension.id],
    );
    const snapshot = parsePolicySnapshot(snapRes.rows[0]!.policy_snapshot)!;
    expect(snapshot.policyVersion).toBe(2);
    // The extension snapshot covers the whole stay, not just the extra nights.
    expect(snapshot.nights).toBe(Number(before.rows[0]!.nights) + created.quote.nights);

    const after = await dbQuery<{ nights: number; check_out: string }>(
      `SELECT nights, check_out::text AS check_out FROM bookings WHERE id = $1`,
      [bookingId],
    );
    expect(Number(after.rows[0]!.nights)).toBe(Number(before.rows[0]!.nights));
    expect(String(after.rows[0]!.check_out)).toBe(String(before.rows[0]!.check_out));
  });

  it('keeps policy version 2 on a fresh snapshot', () => {
    const snap = buildPolicySnapshot(
      {
        houseRules: { quietHours: '', smokingAllowed: false, partiesAllowed: false, petsNote: '', extraGuestNote: '', visitorsAllowed: null, overnightGuestsAllowed: null, additionalRules: '' },
        petFriendly: false,
        checkinFrom: '14:00',
        checkoutBefore: '12:00',
        minNights: 7,
        cancellationPolicy: 'flexible',
        livingCosts: richCosts(),
        nights: 7,
        guests: 1,
      },
      new Date('2026-04-01T00:00:00.000Z'),
    );
    expect(snap.policyVersion).toBe(2);
    expect(parsePolicySnapshot(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
  });
});
