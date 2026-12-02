import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { calculateCancellationOutcome } from '@/lib/pricing';
import { getStayDetailBySlug } from '@/modules/catalog';
import {
  cancelBookingByMember,
  confirmBookingFeePayment,
  createStayBooking,
  refundWifiMismatch,
} from '@/modules/bookings';
import { fetchSessionUserByEmail } from './helpers/session-user';

/**
 * Reward credit is money: it pays part of the platform fee, so every path that
 * unwinds a booking has to give it back. Three defects were reproduced live
 * before this file existed:
 *
 * 1. A booking whose fee was fully covered by credit stores
 *    `booking_fee_online_vnd = 0`. The cancellation path read that 0 as "online
 *    amount unknown" and fell back to `guest_total_vnd`, so cancelling a 0 ₫
 *    booking recorded a cash refund of the whole rent (ledger entry included)
 *    and, with adequate notice, granted reward credit equal to the rent —
 *    minting money out of a booking that paid nothing.
 * 2. The credit a guest burned on the fee was never returned when they cancelled
 *    or when an admin refunded the fee, so "full refund within 48 hours" was only
 *    true for the cash half.
 * 3. A request-to-book booking promises credit but settles the wallet only at
 *    payment time, so the same balance could be promised to any number of unpaid
 *    bookings; settlement clamped at zero and the platform lost the fee.
 */

let tempDir: string;
let premium: SessionUser;
let admin: SessionUser;
let daLat: { stayId: string; roomId: string; packageId: string };
let phuQuoc: { stayId: string; roomId: string; packageId: string };

/** The real production balance of the only member who has reward credit. */
const PROD_BALANCE = 1_115_520;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-credit-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();

  premium = await fetchSessionUserByEmail('premium@vietnomad.demo');
  admin = await fetchSessionUserByEmail('admin@vietnomad.demo');

  const ids = async (slug: string) => {
    const stay = await getStayDetailBySlug(slug);
    if (!stay) throw new Error(`seed stay missing: ${slug}`);
    return { stayId: stay.id, roomId: stay.rooms[0].id, packageId: stay.rooms[0].packages[0].id };
  };
  daLat = await ids('da-lat-misty-pine-sanctuary');
  phuQuoc = await ids('phu-quoc-emerald-bay-work-villa');
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

const wallet = async () =>
  Number(
    (
      await dbQuery<{ reward_credit_vnd: string | number }>(
        'SELECT reward_credit_vnd FROM users WHERE id = $1',
        [premium.id]
      )
    ).rows[0].reward_credit_vnd
  );

const setWallet = (amount: number) =>
  dbQuery('UPDATE users SET reward_credit_vnd = $1 WHERE id = $2', [amount, premium.id]);

const bookingRow = async (id: string) => {
  const res = await dbQuery<{
    status: string;
    service_fee_vnd: string | number;
    reward_credit_used_vnd: string | number;
    reward_credit_earned_vnd: string | number;
    booking_fee_online_vnd: string | number;
    guest_total_vnd: string | number;
    payment_status: string;
    refund_status: string;
    refund_amount_vnd: string | number;
    credit_issued_vnd: string | number;
  }>(
    `SELECT status, service_fee_vnd, reward_credit_used_vnd, reward_credit_earned_vnd,
            booking_fee_online_vnd, guest_total_vnd, payment_status, refund_status,
            refund_amount_vnd, credit_issued_vnd
     FROM bookings WHERE id = $1`,
    [id]
  );
  return res.rows[0];
};

const refundLedgerTotal = async (id: string) =>
  Number(
    (
      await dbQuery<{ total: string | number }>(
        `SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM ledger_entries
         WHERE booking_id = $1 AND entry_type = 'refund'`,
        [id]
      )
    ).rows[0].total
  );

describe('cancellation rule: credit that paid the fee goes back with the cash', () => {
  const bookedAt = new Date('2026-12-01T10:00:00Z');
  const base = {
    guestTotalVnd: 26_772_480,
    paidOnlineVnd: 1_872_480,
    rewardCreditUsedVnd: 1_115_520,
    nights: 14,
    checkInIso: '2027-03-01',
    bookedAt,
  };

  it('cooling off refunds the cash and restores the credit', () => {
    const out = calculateCancellationOutcome({
      ...base,
      policy: 'moderate',
      now: new Date('2026-12-02T09:00:00Z'),
    });
    expect(out.tier).toBe('cooling_off');
    expect(out.refundAmountVnd).toBe(1_872_480);
    expect(out.creditIssuedVnd).toBe(0);
    expect(out.creditRestoredVnd).toBe(1_115_520);
  });

  it('adequate notice converts the cash to credit and restores what was spent', () => {
    const out = calculateCancellationOutcome({
      ...base,
      policy: 'flexible',
      now: new Date('2027-01-15T09:00:00Z'),
    });
    expect(out.tier).toBe('adequate_notice');
    expect(out.refundAmountVnd).toBe(0);
    expect(out.creditIssuedVnd).toBe(1_872_480);
    expect(out.creditRestoredVnd).toBe(1_115_520);
  });

  it('restricted forfeits the fee, so the credit that paid it is forfeit too', () => {
    const out = calculateCancellationOutcome({
      ...base,
      policy: 'moderate',
      now: new Date('2027-02-27T09:00:00Z'),
    });
    expect(out.tier).toBe('restricted');
    expect(out.refundAmountVnd).toBe(0);
    expect(out.creditIssuedVnd).toBe(0);
    expect(out.creditRestoredVnd).toBe(0);
  });

  it('a zero-fee booking has nothing to refund and nothing to mint', () => {
    const out = calculateCancellationOutcome({
      ...base,
      policy: 'flexible',
      paidOnlineVnd: 0,
      rewardCreditUsedVnd: 528_000,
      now: new Date('2027-01-15T09:00:00Z'),
    });
    expect(out.tier).toBe('adequate_notice');
    expect(out.refundAmountVnd).toBe(0);
    expect(out.creditIssuedVnd).toBe(0);
    expect(out.creditRestoredVnd).toBe(528_000);
  });
});

describe('booking whose fee was fully covered by reward credit', () => {
  it('cancelling inside 48 hours refunds 0 ₫ and returns the credit', async () => {
    await setWallet(1_350_000);
    const before = await wallet();

    const booking = await createStayBooking(premium, {
      ...daLat,
      checkIn: '2027-06-01',
      nights: 7,
      guestsCount: 1,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(booking.quote.feeOnlineVnd).toBe(0);
    expect(booking.quote.rewardCreditUsedVnd).toBeGreaterThan(0);
    expect(booking.status).toBe('RESERVED_LOCKED');

    const used = booking.quote.rewardCreditUsedVnd;
    const earned = booking.quote.rewardCreditEarnedVnd;
    expect(await wallet()).toBe(before - used + earned);

    const outcome = await cancelBookingByMember(premium, booking.bookingId);
    expect(outcome.tier).toBe('cooling_off');
    expect(outcome.refundAmountVnd).toBe(0);
    expect(outcome.creditIssuedVnd).toBe(0);
    expect(outcome.creditRestoredVnd).toBe(used);

    // The guest is exactly where they started: no rent refund, no lost credit.
    expect(await wallet()).toBe(before);

    const row = await bookingRow(booking.bookingId);
    expect(Number(row.refund_amount_vnd)).toBe(0);
    expect(Number(row.credit_issued_vnd)).toBe(0);
    expect(row.refund_status).not.toBe('completed');
    // No money was collected, so no refund may appear in the finance ledger.
    expect(await refundLedgerTotal(booking.bookingId)).toBe(0);
  });

  it('cancelling with adequate notice does not mint credit out of the rent', async () => {
    await setWallet(1_350_000);
    const before = await wallet();

    const booking = await createStayBooking(premium, {
      ...daLat,
      checkIn: '2027-09-01',
      nights: 7,
      guestsCount: 1,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(booking.quote.feeOnlineVnd).toBe(0);
    const used = booking.quote.rewardCreditUsedVnd;

    // Past the 48-hour cooling-off window, still far enough before check-in.
    await dbQuery(`UPDATE bookings SET created_at = NOW() - INTERVAL '5 days' WHERE id = $1`, [
      booking.bookingId,
    ]);

    const outcome = await cancelBookingByMember(premium, booking.bookingId);
    expect(outcome.tier).toBe('adequate_notice');
    // Was guest_total_vnd (the whole rent) before the fix.
    expect(outcome.creditIssuedVnd).toBe(0);
    expect(outcome.creditRestoredVnd).toBe(used);
    expect(await wallet()).toBe(before);

    const row = await bookingRow(booking.bookingId);
    expect(Number(row.guest_total_vnd)).toBeGreaterThan(0);
    expect(Number(row.credit_issued_vnd)).toBe(0);
  });
});

describe('booking paid part cash, part reward credit', () => {
  it('gives both halves back when the guest cancels inside 48 hours', async () => {
    await setWallet(PROD_BALANCE);

    const booking = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-06-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    const used = booking.quote.rewardCreditUsedVnd;
    const cash = booking.quote.feeOnlineVnd;
    expect(used).toBe(PROD_BALANCE);
    expect(cash).toBeGreaterThan(0);
    expect(booking.status).toBe('PENDING_PAYMENT');
    // A promise does not settle the wallet.
    expect(await wallet()).toBe(PROD_BALANCE);

    await confirmBookingFeePayment(premium, booking.bookingId);
    const earned = booking.quote.rewardCreditEarnedVnd;
    const walletPaid = await wallet();
    expect(walletPaid).toBe(PROD_BALANCE - used + earned);

    const outcome = await cancelBookingByMember(premium, booking.bookingId);
    expect(outcome.tier).toBe('cooling_off');
    expect(outcome.refundAmountVnd).toBe(cash);
    expect(outcome.creditRestoredVnd).toBe(used);

    // Everything the guest put into the online portion comes back.
    expect(outcome.refundAmountVnd + outcome.creditRestoredVnd).toBe(cash + used);
    expect(await wallet()).toBe(walletPaid - earned + used);

    const row = await bookingRow(booking.bookingId);
    expect(Number(row.refund_amount_vnd)).toBe(cash);
    expect(Number(row.credit_issued_vnd)).toBe(0);
  });

  it('an administrative fee refund returns the burned credit as well', async () => {
    await setWallet(PROD_BALANCE);

    const booking = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-07-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    const used = booking.quote.rewardCreditUsedVnd;
    expect(used).toBe(PROD_BALANCE);
    await confirmBookingFeePayment(premium, booking.bookingId);
    const earned = booking.quote.rewardCreditEarnedVnd;
    const walletPaid = await wallet();

    const refund = await refundWifiMismatch(
      admin,
      booking.bookingId,
      'Verified outage on check-in day'
    );
    expect(refund.status).toBe('REFUNDED_WIFI_MISMATCH');
    expect(refund.refundAmountVnd).toBe(booking.quote.feeOnlineVnd);
    expect(refund.creditRestoredVnd).toBe(used);
    expect(await wallet()).toBe(walletPaid - earned + used);
  });
});

describe('one balance cannot be promised to two unpaid bookings', () => {
  it('reserves the credit promised by a pending booking', async () => {
    await setWallet(PROD_BALANCE);

    const first = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-08-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(first.status).toBe('PENDING_PAYMENT');
    expect(first.quote.rewardCreditUsedVnd).toBe(PROD_BALANCE);
    expect(await wallet()).toBe(PROD_BALANCE);

    // Same guest, same stay, other dates: nothing left to promise.
    const second = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-10-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(second.quote.rewardCreditUsedVnd).toBe(0);
    expect(second.quote.feeOnlineVnd).toBe(second.quote.serviceFeeVnd);
    expect(second.quote.feeOnlineVnd).toBeGreaterThan(0);

    // Paying both now collects the real fee instead of clamping the wallet at 0.
    await confirmBookingFeePayment(premium, first.bookingId);
    await confirmBookingFeePayment(premium, second.bookingId);
    const [rowA, rowB] = [
      await bookingRow(first.bookingId),
      await bookingRow(second.bookingId),
    ];
    const cashCollected =
      Number(rowA.booking_fee_online_vnd) + Number(rowB.booking_fee_online_vnd);
    const feesDue = Number(rowA.service_fee_vnd) + Number(rowB.service_fee_vnd);
    // The platform keeps the whole fee minus the credit the guest really owned.
    expect(cashCollected).toBe(feesDue - PROD_BALANCE);
    expect(await wallet()).toBeGreaterThanOrEqual(0);
  });

  it('cancelling the unpaid booking releases its promise', async () => {
    await setWallet(PROD_BALANCE);

    const held = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-11-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(held.quote.rewardCreditUsedVnd).toBe(PROD_BALANCE);

    const blocked = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-11-20',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(blocked.quote.rewardCreditUsedVnd).toBe(0);

    // The guest frees the balance by dropping the unpaid request.
    const cancelled = await cancelBookingByMember(premium, held.bookingId);
    expect(cancelled.refundAmountVnd).toBe(0);
    expect(cancelled.creditRestoredVnd).toBe(0);
    expect(await wallet()).toBe(PROD_BALANCE);

    const released = await createStayBooking(premium, {
      ...phuQuoc,
      checkIn: '2027-09-01',
      nights: 14,
      guestsCount: 2,
      adultsCount: 2,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(released.quote.rewardCreditUsedVnd).toBe(PROD_BALANCE);
  });
});
