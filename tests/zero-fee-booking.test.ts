import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { getStayDetailBySlug } from '@/modules/catalog';
import { createStayBooking } from '@/modules/bookings';
import { createGatewayCheckoutSession } from '@/modules/payments';
import { fetchSessionUserByEmail } from './helpers/session-user';

/**
 * A member whose reward credit covers the whole platform fee owes 0 ₫ online.
 * Such a booking must never become PENDING_PAYMENT: the guest would land on a
 * payment panel offering "Tạo mã VietQR (0 ₫)", no bank or card can move zero,
 * the nights stay held and the credit is never deducted. Reproduced live on
 * Đà Lạt Misty Pine Sanctuary (7 nights, 4.400.000 ₫ rent, 528.000 ₫ fee) with
 * the premium demo member's 1.350.000 ₫ balance.
 */

let tempDir: string;
let premium: SessionUser;
let freeMember: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-zerofee-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();

  premium = await fetchSessionUserByEmail('premium@vietnomad.demo');
  freeMember = await fetchSessionUserByEmail('nomad@vietnomad.demo');

  const stay = await getStayDetailBySlug('da-lat-misty-pine-sanctuary');
  if (!stay) throw new Error('seed stay missing');
  stayId = stay.id;
  roomId = stay.rooms[0].id;
  packageId = stay.rooms[0].packages[0].id;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('booking with nothing due online', () => {
  it('confirms on the spot even when the client asked for a payment intent', async () => {
    const creditBefore = await dbQuery<{ reward_credit_vnd: string | number }>(
      'SELECT reward_credit_vnd FROM users WHERE id = $1',
      [premium.id]
    );
    const before = Number(creditBefore.rows[0].reward_credit_vnd);
    expect(before).toBeGreaterThan(0);

    const booking = await createStayBooking(premium, {
      stayId,
      roomId,
      packageId,
      checkIn: '2027-06-01',
      nights: 7,
      guestsCount: 1,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });

    expect(booking.quote.rewardCreditUsedVnd).toBeGreaterThan(0);
    expect(booking.quote.feeOnlineVnd).toBe(0);
    // The fee is covered, so the booking is placed — not parked awaiting money.
    expect(booking.status).not.toBe('PENDING_PAYMENT');
    expect(['RESERVED_LOCKED', 'PENDING_HOST_APPROVAL']).toContain(booking.status);

    // The instant path settles the credit it spent — and immediately pays the
    // premium member's 4% reward back, so the balance moves by the net.
    const creditAfter = await dbQuery<{ reward_credit_vnd: string | number }>(
      'SELECT reward_credit_vnd FROM users WHERE id = $1',
      [premium.id]
    );
    const after = Number(creditAfter.rows[0].reward_credit_vnd);
    expect(booking.quote.rewardCreditEarnedVnd).toBeGreaterThan(0);
    expect(after).toBe(
      before - booking.quote.rewardCreditUsedVnd + booking.quote.rewardCreditEarnedVnd
    );

    const row = await dbQuery<{ payment_status: string; booking_fee_online_vnd: string | number }>(
      'SELECT payment_status, booking_fee_online_vnd FROM bookings WHERE id = $1',
      [booking.bookingId]
    );
    expect(row.rows[0].payment_status).toBe('paid');
    expect(Number(row.rows[0].booking_fee_online_vnd)).toBe(0);
  });

  it('never opens a gateway session for a booking with nothing to pay', async () => {
    const booking = await createStayBooking(premium, {
      stayId,
      roomId,
      packageId,
      checkIn: '2027-07-01',
      nights: 7,
      guestsCount: 1,
      useRewardCredit: true,
      checkoutMode: 'intent',
    });
    expect(booking.quote.feeOnlineVnd).toBe(0);

    let error: unknown = null;
    try {
      await createGatewayCheckoutSession(premium, {
        purpose: 'booking_fee',
        provider: 'vietqr',
        bookingId: booking.bookingId,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('CONFLICT');
  });

  it('still requires payment when the fee is positive', async () => {
    const booking = await createStayBooking(freeMember, {
      stayId,
      roomId,
      packageId,
      checkIn: '2027-08-01',
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
    });
    expect(booking.quote.feeOnlineVnd).toBeGreaterThan(0);
    expect(booking.status).toBe('PENDING_PAYMENT');

    // A real obligation still gets its session.
    const tx = await createGatewayCheckoutSession(freeMember, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    expect(tx.amountVnd).toBe(booking.quote.feeOnlineVnd);
  });
});
