/**
 * P7 — "Những điều cần biết": one policy vocabulary, no invented defaults,
 * and a snapshot frozen into the booking the moment it is created.
 *
 * The guest page, checkout, My Trips, Booking 360 and the host forms all read
 * the same pure lib, so drift here means a guest was shown rules the booking
 * never stored. These tests pin that contract.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  buildPolicyGroups,
  buildPolicySnapshot,
  describeCancellationPolicy,
  parseHouseRules,
  parsePolicySnapshot,
  policyGroupHeadings,
  serializeHouseRules,
  type HostHouseRules,
} from '@/lib/stay-policy';
import { createStayBooking, getMemberDashboard } from '@/modules/bookings';
import { getBookingDetail360 } from '@/modules/admin-bos/operations';
import { updateHostStayConfiguration } from '@/modules/host';
import { listingPatchSchema } from '@/lib/listing-form-schema';
import { fetchSessionUserByEmail } from './helpers/session-user';

const EMPTY_RULES: HostHouseRules = {
  quietHours: '',
  smokingAllowed: false,
  partiesAllowed: false,
  petsNote: '',
  extraGuestNote: '',
  visitorsAllowed: null,
  overnightGuestsAllowed: null,
  additionalRules: '',
};

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let admin: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;

const today = getTodayIsoVietnam();
const num = (v: unknown) => Number(v ?? 0);

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p7-policy-'));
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

  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live'
     ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);

  roomId = crypto.randomUUID();
  packageId = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features)
     VALUES ($1,$2,'P7 Policy Studio','Studio nội quy P7','Policy studio.','Studio nội quy.',
       2, 1, 1, '/images/rooms/p7-policy.jpg', '["wifi"]'::jsonb)`,
    [roomId, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P7 policy package','Gói nội quy P7','Policy package.','Gói nội quy.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 6300000, 12600000, 18900000, 27000000, 900000)`,
    [packageId, stayId, roomId],
  );
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P7 policy vocabulary', () => {
  it('never invents a quiet-hours (or any other) default', () => {
    const parsed = parseHouseRules(null);
    expect(parsed).toEqual(EMPTY_RULES);

    // Legacy rows that only stored the five original keys still parse.
    const legacy = parseHouseRules({
      quietHours: '22:00 - 07:00',
      smokingAllowed: true,
      petsNote: 'Cat ok',
    });
    expect(legacy.quietHours).toBe('22:00 - 07:00');
    expect(legacy.smokingAllowed).toBe(true);
    expect(legacy.petsNote).toBe('Cat ok');
    expect(legacy.visitorsAllowed).toBeNull();
  });

  it('keeps tri-state flags tri-state and drops empty keys on save', () => {
    const serialized = serializeHouseRules({
      ...EMPTY_RULES,
      visitorsAllowed: false,
    });
    expect(serialized.visitorsAllowed).toBe(false);
    // Unset text fields are not persisted as empty strings.
    expect(serialized.additionalRules).toBeUndefined();
    // P8: utilities/deposit left the house-rules blob for the living-costs
    // declaration; they must never leak back into the JSONB.
    expect(serialized.utilitiesIncluded).toBeUndefined();
    expect(serialized.securityDepositVnd).toBeUndefined();
    expect(parseHouseRules(serialized).visitorsAllowed).toBe(false);
  });

  it('renders only the rows the host actually filled in', () => {
    const before = buildPolicyGroups(
      {
        houseRules: EMPTY_RULES,
        petFriendly: false,
        checkinFrom: '',
        checkoutBefore: '',
        minNights: 7,
        cancellationPolicy: 'flexible',
      },
      'vi',
    );
    const beforeKeys = before.rules.map((r) => r.key);
    expect(beforeKeys).not.toContain('checkin');
    expect(beforeKeys).not.toContain('visitors');
    expect(before.conditions.map((r) => r.key)).toEqual(['minNights']);
    // No amounts anywhere when the caller passed no payment split.
    expect(before.payment.paragraphs.join(' ')).not.toMatch(/₫/);

    const after = buildPolicyGroups(
      {
        houseRules: {
          ...EMPTY_RULES,
          quietHours: '23:00 - 06:00',
          visitorsAllowed: true,
          overnightGuestsAllowed: false,
          additionalRules: 'Cởi giày khi vào nhà.',
          extraGuestNote: 'Khách thêm 200.000đ/đêm',
        },
        petFriendly: true,
        checkinFrom: '14:00',
        checkoutBefore: '12:00',
        minNights: 7,
        nights: 7,
        guests: 2,
        livingCosts: {
          version: 1,
          items: {
            electricity: {
              mode: 'usage',
              amountVnd: null,
              unit: 'kwh',
              rateVnd: 4000,
              calcNoteEn: 'Meter reading at check-in and check-out.',
              calcNoteVi: 'Chốt số điện khi nhận và trả phòng.',
              payWhen: 'at_checkout',
              monthRule: null,
              includedGuests: null,
            },
            cleaningCheckout: {
              mode: 'fixed',
              amountVnd: 200000,
              unit: 'per_stay',
              rateVnd: null,
              calcNoteEn: '',
              calcNoteVi: '',
              payWhen: 'at_checkin',
              monthRule: null,
              includedGuests: null,
            },
            extraGuest: {
              mode: 'fixed',
              amountVnd: 150000,
              unit: 'per_person_night',
              rateVnd: null,
              calcNoteEn: '',
              calcNoteVi: '',
              payWhen: 'at_checkin',
              monthRule: null,
              includedGuests: 1,
            },
          },
          other: [],
          deposit: {
            required: true,
            amountVnd: 2000000,
            payWhen: 'at_checkin',
            method: 'cash',
            deductionNoteEn: 'Deductions only for proven damage.',
            deductionNoteVi: 'Chỉ khấu trừ thiệt hại có chứng cứ.',
            refundWithinDays: 3,
          },
        },
        cancellationPolicy: 'strict',
        payment: { onlineVnd: 500000, atCheckinVnd: 6300000 },
      },
      'vi',
    );
    expect(after.rules.map((r) => r.key)).toEqual([
      'checkin',
      'checkout',
      'smoking',
      'parties',
      'pets',
      'visitors',
      'overnight',
      'quiet',
      'additional',
    ]);
    expect(after.rules.find((r) => r.key === 'additional')?.long).toBe('Cởi giày khi vào nhà.');
    // P8 — living costs replace the old prose conditions; the deposit is a
    // separate refundable line and never joins the totals.
    expect(after.conditions.map((r) => r.key)).toEqual([
      'minNights',
      'cost:electricity',
      'cost:cleaningCheckout',
      'cost:extraGuest',
    ]);
    expect(after.hasDeclaredCosts).toBe(true);
    expect(after.costSummary.hasUsage).toBe(true);
    expect(after.costSummary.deposit?.amountVnd).toBe(2000000);
    // Fixed fees for this stay: 200k cleaning + 150k × (2 − 1 guest) × 7 nights.
    expect(after.costSummary.fixedTotalVnd).toBe(1_250_000);
    // Asset-care clauses live inside the House rules group, not a new section.
    expect(after.assetClauses).toHaveLength(6);
    // Real amounts from the quote, formatted once.
    const paymentText = after.payment.paragraphs.join(' ');
    expect(paymentText).toContain('500.000 ₫');
    expect(paymentText).toContain('6.300.000 ₫');
    // Cancellation copy is shared, not re-written per surface.
    expect(paymentText).toContain(describeCancellationPolicy('strict', 'vi'));
    expect(policyGroupHeadings('vi').payment).toBe('Chính sách hủy & Thanh toán');
  });

  it('round-trips a snapshot and rejects an empty one', () => {
    const snapshot = buildPolicySnapshot(
      {
        houseRules: { ...EMPTY_RULES, quietHours: '22:00 - 06:00' },
        petFriendly: true,
        checkinFrom: '15:00',
        checkoutBefore: '11:00',
        minNights: 14,
        cancellationPolicy: 'moderate',
        payment: { onlineVnd: 700000, atCheckinVnd: 12600000 },
      },
      new Date('2026-03-01T02:00:00.000Z'),
    );
    const parsed = parsePolicySnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(parsed).toEqual(snapshot);
    expect(parsePolicySnapshot({})).toBeNull();
    expect(parsePolicySnapshot(null)).toBeNull();
  });

  it('validates the new fields in the shared listing schema', () => {
    expect(
      listingPatchSchema.safeParse({
        houseRules: {
          visitorsAllowed: null,
          overnightGuestsAllowed: true,
          additionalRules: 'Không hút thuốc.',
        },
      }).success,
    ).toBe(true);
    // P8: the deposit now lives in livingCosts and is range-checked there.
    expect(
      listingPatchSchema.safeParse({
        livingCosts: { deposit: { required: true, amountVnd: -1 } },
      }).success,
    ).toBe(false);
    expect(
      listingPatchSchema.safeParse({
        livingCosts: { deposit: { required: true, amountVnd: 2000000 } },
      }).success,
    ).toBe(true);
  });
});

describe('P7 booking policy snapshot', () => {
  it('freezes the policy in force at booking time and ignores later host edits', async () => {
    await updateHostStayConfiguration(host, stayId, {
      houseRules: {
        quietHours: '22:00 - 06:00',
        visitorsAllowed: true,
        overnightGuestsAllowed: false,
        additionalRules: 'Không nấu món có mùi mạnh.',
      },
      checkinFrom: '14:00',
      checkoutBefore: '12:00',
    });

    const created = await createStayBooking(guest, {
      stayId,
      roomId,
      packageId,
      checkIn: addDaysIso(today, 30),
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
    });

    const stored = await dbQuery<{ policy_snapshot: unknown; cancellation_policy: string }>(
      `SELECT policy_snapshot, cancellation_policy FROM bookings WHERE id = $1`,
      [created.bookingId],
    );
    const snapshot = parsePolicySnapshot(stored.rows[0]!.policy_snapshot)!;
    expect(snapshot).not.toBeNull();
    expect(snapshot.cancellationPolicy).toBe(String(stored.rows[0]!.cancellation_policy));
    expect(snapshot.houseRules.quietHours).toBe('22:00 - 06:00');
    expect(snapshot.policyVersion).toBe(2);
    expect(snapshot.checkinFrom).toBe('14:00');
    expect(snapshot.capturedAt).not.toBe('');
    // The payment split is the guest's real split, not a template.
    const bookingRow = await dbQuery<{ booking_fee_online_vnd: string; pay_at_checkin_vnd: string }>(
      `SELECT booking_fee_online_vnd, pay_at_checkin_vnd FROM bookings WHERE id = $1`,
      [created.bookingId],
    );
    expect(snapshot.payment?.onlineVnd).toBe(num(bookingRow.rows[0]!.booking_fee_online_vnd));
    expect(snapshot.payment?.atCheckinVnd).toBe(num(bookingRow.rows[0]!.pay_at_checkin_vnd));

    // The host edits the listing afterwards: the booking keeps what was agreed.
    await updateHostStayConfiguration(host, stayId, {
      houseRules: {
        quietHours: '21:00 - 05:00',
        additionalRules: 'Nội quy mới sau khi khách đã đặt.',
      },
    });

    const dashboard = await getMemberDashboard(guest.id);
    const booking = dashboard.bookings.find(
      (b: { id: string }) => b.id === created.bookingId,
    ) as unknown as { policySnapshot: ReturnType<typeof parsePolicySnapshot> };
    expect(booking?.policySnapshot?.houseRules.quietHours).toBe('22:00 - 06:00');
    expect(booking?.policySnapshot?.houseRules.quietHours).toBe('22:00 - 06:00');

    const detail = await getBookingDetail360(
      {
        userId: admin.id,
        email: admin.email,
        role: 'admin',
        hasPiiAccess: true,
      } as never,
      created.bookingId,
    );
    expect(detail.policy.source).toBe('snapshot');
    expect(detail.policy.snapshot.houseRules.quietHours).toBe('22:00 - 06:00');
    expect(detail.policy.snapshot.houseRules.additionalRules).toBe(
      'Không nấu món có mùi mạnh.'
    );

    // Well-formed money: the snapshot split matches the booking invariants.
    expect(
      (detail.policy.snapshot.payment?.onlineVnd ?? 0) +
        (detail.policy.snapshot.payment?.atCheckinVnd ?? 0)
    ).toBe(detail.booking.guestTotalVnd);
  });
});
