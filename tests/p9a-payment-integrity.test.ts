/**
 * P9A — payment & inventory integrity (regression tests for P9 P0-02/03/04).
 *
 * Before the fix: a paid guest whose room vanished was left with a `pending`
 * transaction and no refund, a second payment on an already-paid booking was
 * silently ignored, and an abandoned checkout held the room forever.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { createStayBooking, expireAbandonedBookingHolds } from '@/modules/bookings';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
} from '@/modules/stay-extensions';
import {
  claimWebhookEvent,
  confirmSandboxTransaction,
  createGatewayCheckoutSession,
  finalizeTransactionPaid,
  markTransactionFailedOrExpired,
} from '@/modules/payments';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;

const today = getTodayIsoVietnam();

async function createRoom(units = 1): Promise<{ roomId: string; packageId: string }> {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features, area_sqm)
     VALUES ($1,$2,'P9A Pay Studio','Studio P9A','Pay studio.','Studio thanh toán.',
       2, 1, $3, '/images/rooms/p9a-pay.jpg', '["wifi"]'::jsonb, 28)`,
    [room, stayId, units],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P9A pay package','Gói P9A','Pay package.','Gói thanh toán.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg };
}

async function book(room: string, pkg: string, checkIn: string) {
  return createStayBooking(guest, {
    stayId,
    roomId: room,
    packageId: pkg,
    checkIn,
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
}

async function txRow(id: string) {
  const res = await dbQuery<Record<string, unknown>>(
    'SELECT * FROM payment_transactions WHERE id = $1',
    [id],
  );
  return res.rows[0]!;
}

async function bookingRow(id: string) {
  const res = await dbQuery<Record<string, unknown>>('SELECT * FROM bookings WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function refundsFor(bookingId: string) {
  const res = await dbQuery<{ reason: string; amount_vnd: string | number; status: string }>(
    'SELECT reason, amount_vnd, status FROM refund_requests WHERE booking_id = $1 ORDER BY created_at',
    [bookingId],
  );
  return res.rows;
}

async function units(room: string, date: string) {
  const res = await dbQuery<{ booked_units: number; held_units: number | null }>(
    `SELECT booked_units, held_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date`,
    [room, date],
  );
  return { booked: Number(res.rows[0]?.booked_units ?? 0), held: Number(res.rows[0]?.held_units ?? 0) };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p9a-pay-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  delete process.env.RESEND_API_KEY;
  delete process.env.CRON_SECRET;
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0].id);
  const room = await createRoom(1);
  roomId = room.roomId;
  packageId = room.packageId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P9A — one live payment session per obligation', () => {
  it('reuses the open session instead of minting a second one', async () => {
    const checkIn = addDaysIso(today, 35);
    const booking = await book(roomId, packageId, checkIn);

    const first = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    const second = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });

    expect(second.id).toBe(first.id);
    expect(second.reused).toBe(true);

    const count = await dbQuery<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM payment_transactions
       WHERE booking_id = $1 AND purpose = 'booking_fee' AND status = 'pending'`,
      [booking.bookingId],
    );
    expect(Number(count.rows[0].count)).toBe(1);
    // The room is held while the guest is on the payment screen.
    expect((await units(roomId, checkIn)).held).toBe(1);
  });

  it('refuses a new session once the booking is already paid', async () => {
    const checkIn = addDaysIso(today, 45);
    const booking = await book(roomId, packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    await confirmSandboxTransaction(guest, session.id);

    await expect(
      createGatewayCheckoutSession(guest, {
        purpose: 'booking_fee',
        provider: 'vietqr',
        bookingId: booking.bookingId,
      }),
    ).rejects.toThrow(/already|paid|confirmed|does not require online payment/i);
  });
});

describe('P9A — extension fees reuse one session too', () => {
  it('returns the same extension payment session on a retry', async () => {
    const room = await createRoom(2);
    const checkIn = addDaysIso(today, 95);
    const created = await book(room.roomId, room.packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    await confirmSandboxTransaction(guest, session.id);
    const booking = await bookingRow(created.bookingId);
    const rawCheckOut = booking.check_out;
    const checkOut =
      rawCheckOut instanceof Date
        ? rawCheckOut.toISOString().slice(0, 10)
        : String(rawCheckOut).slice(0, 10);

    const ext = await createStayExtensionRequest(guest, created.bookingId, {
      acceptedPolicy: true,
      requestedCheckOut: addDaysIso(checkOut, 1),
    });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, ext.extension.id);

    const first = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: ext.extension.id,
    });
    const second = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: ext.extension.id,
    });
    expect(second.id).toBe(first.id);
    expect(second.reused).toBe(true);

    const count = await dbQuery<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM payment_transactions
       WHERE extension_request_id = $1 AND purpose = 'stay_extension_fee' AND status = 'pending'`,
      [ext.extension.id],
    );
    expect(Number(count.rows[0].count)).toBe(1);
  });
});

describe('P9A — money that arrives but cannot confirm a booking', () => {
  it('records the payment and queues a refund when the last room went to someone else', async () => {
    const room = await createRoom(1);
    const checkIn = addDaysIso(today, 55);
    const booking = await book(room.roomId, room.packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });

    // Simulate the hold drifting out from under the payment (manual DB edit,
    // expire sweep that raced the transfer, legacy row…): the room is now
    // taken by somebody else at the moment the money lands.
    await dbQuery(
      `UPDATE room_night_locks SET held_units = 0, booked_units = 1
       WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $2::date + 7`,
      [room.roomId, checkIn],
    );

    const result = await finalizeTransactionPaid({
      transactionId: session.id,
      externalPaymentId: 'bank_ref_p9a_soldout',
      paidAmountVnd: session.amountVnd,
    });

    expect(result.alreadyPaid).toBe(false);
    expect(result.refundRequiredBookingId).toBe(booking.bookingId);

    const tx = await txRow(session.id);
    expect(tx.status).toBe('paid'); // money is recorded, never dropped to pending
    expect(tx.paid_at).toBeTruthy();

    const row = await bookingRow(booking.bookingId);
    expect(row.payment_status).not.toBe('paid');
    expect(String(row.status)).toBe('PENDING_PAYMENT');

    const refunds = await refundsFor(booking.bookingId);
    expect(refunds.length).toBe(1);
    expect(refunds[0].status).toBe('requested');
    expect(Number(refunds[0].amount_vnd)).toBe(session.amountVnd);
    expect(refunds[0].reason).toMatch(/sold out|room/i);
    expect(JSON.stringify(tx.metadata)).toMatch(/inventory_conflict/);
  });

  it('queues a refund for a second payment on an already-paid booking', async () => {
    const room = await createRoom(2);
    const checkIn = addDaysIso(today, 65);
    const booking = await book(room.roomId, room.packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    await confirmSandboxTransaction(guest, session.id);
    expect((await bookingRow(booking.bookingId)).payment_status).toBe('paid');

    // A leftover second session from before the one-open-session rule
    // (deployed data), or a payment page the guest still had open.
    await dbQuery('DROP INDEX IF EXISTS uniq_payment_open_booking_fee');
    const duplicateId = crypto.randomUUID();
    try {
      await dbQuery(
        `INSERT INTO payment_transactions
           (id, user_id, booking_id, purpose, provider, mode, status, amount_vnd, reference_code, metadata)
         VALUES ($1, $2, $3, 'booking_fee', 'vietqr', 'sandbox', 'pending', $4, $5, '{}'::jsonb)`,
        [
          duplicateId,
          guest.id,
          booking.bookingId,
          Number((await txRow(session.id)).amount_vnd),
          `P9ADUP${crypto.randomBytes(4).toString('hex')}`,
        ],
      );

      const result = await finalizeTransactionPaid({
        transactionId: duplicateId,
        externalPaymentId: 'bank_ref_p9a_duplicate',
      });
      expect(result.refundRequiredBookingId).toBe(booking.bookingId);

      const dup = await txRow(duplicateId);
      expect(dup.status).toBe('paid');
      expect(JSON.stringify(dup.metadata)).toMatch(/duplicate_payment/);

      // The booking keeps the first payment; nothing is double-confirmed.
      const row = await bookingRow(booking.bookingId);
      expect(row.payment_status).toBe('paid');

      const refunds = await refundsFor(booking.bookingId);
      expect(refunds.length).toBe(1);
      expect(Number(refunds[0].amount_vnd)).toBe(Number(dup.amount_vnd));
    } finally {
      await dbQuery(
        `CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_open_booking_fee
           ON payment_transactions (booking_id)
           WHERE purpose = 'booking_fee' AND status = 'pending'`,
      );
    }
  });

  it('records a late transfer after the payment window closed and refunds it', async () => {
    const room = await createRoom(1);
    const checkIn = addDaysIso(today, 75);
    const booking = await book(room.roomId, room.packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    expect((await units(room.roomId, checkIn)).held).toBe(1);

    await dbQuery(`UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [
      booking.bookingId,
    ]);
    const expired = await expireAbandonedBookingHolds();
    expect(expired).toBeGreaterThanOrEqual(1);

    const afterSweep = await bookingRow(booking.bookingId);
    expect(String(afterSweep.booking_status)).toBe('expired');
    expect(afterSweep.hold_expires_at).toBeNull();
    expect((await units(room.roomId, checkIn)).held).toBe(0);

    // The guest still had the QR open and the transfer lands afterwards.
    const result = await finalizeTransactionPaid({
      transactionId: session.id,
      externalPaymentId: 'bank_ref_p9a_late',
    });
    expect(result.refundRequiredBookingId).toBe(booking.bookingId);

    const tx = await txRow(session.id);
    expect(tx.status).toBe('paid');
    const refunds = await refundsFor(booking.bookingId);
    expect(refunds.length).toBe(1);
    expect(Number(refunds[0].amount_vnd)).toBe(session.amountVnd);
  });
});

describe('P9A — hold release on provider failure', () => {
  it('releases the held nights when the session expires at the provider', async () => {
    const room = await createRoom(1);
    const checkIn = addDaysIso(today, 85);
    const booking = await book(room.roomId, room.packageId, checkIn);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    expect((await units(room.roomId, checkIn)).held).toBe(1);

    await markTransactionFailedOrExpired({ transactionId: session.id, nextStatus: 'expired' });

    expect((await units(room.roomId, checkIn)).held).toBe(0);
    const row = await bookingRow(booking.bookingId);
    expect(row.hold_expires_at).toBeNull();
    // The booking stays payable so the guest can retry while the dates are free.
    expect(String(row.status)).toBe('PENDING_PAYMENT');
  });
});

describe('P9A — webhook idempotency', () => {
  it('accepts a provider event id once and rejects the retry', async () => {
    expect(await claimWebhookEvent({ id: 'stripe:evt_p9a_once', provider: 'stripe', eventType: 'checkout.session.completed' })).toBe(true);
    expect(await claimWebhookEvent({ id: 'stripe:evt_p9a_once', provider: 'stripe', eventType: 'checkout.session.completed' })).toBe(false);
  });
});
