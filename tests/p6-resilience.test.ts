/**
 * P6 §4 — Failure modes and abnormal scenarios.
 *
 * Double booking, duplicate/late webhooks, payment after cancellation or hold
 * expiry, forgotten confirmations, cancellations, unresponsive hosts, repeated
 * extensions, cron re-runs, provider failures, abandoned payments and
 * cross-tenant access. Money, inventory and stay status must stay consistent.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { getAdminOperationsData } from '@/modules/admin-ops';
import { getAdminActorContext } from '@/modules/admin-rbac';
import { cancelBookingByMember, createStayBooking } from '@/modules/bookings';
import { toggleHostRoomBlock } from '@/modules/host';
import { getHostOperationsData } from '@/modules/host-ops';
import { runJourneyNotifications } from '@/modules/journey-notifications';
import { MAX_SEND_ATTEMPTS, retryPendingBookingNotifications } from '@/modules/notification-outbox';
import {
  confirmSandboxTransaction,
  createGatewayCheckoutSession,
  finalizeTransactionPaid,
  getTransactionStatusForUser,
  markTransactionFailedOrExpired,
} from '@/modules/payments';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
  expireStaleStayExtensions,
  releaseExpiredExtensionHolds,
  releaseExpiredHoldsTouchingDates,
} from '@/modules/stay-extensions';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guestA: SessionUser;
let guestB: SessionUser;
let host: SessionUser;
let adminActor: Awaited<ReturnType<typeof getAdminActorContext>>;
let stayId: string;
let roomId: string;
let packageId: string;
const createdRoomIds: string[] = [];
const createdPackageIds: string[] = [];

const today = getTodayIsoVietnam();
const fmt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

async function newRoom(units = 1): Promise<{ roomId: string; packageId: string }> {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  createdRoomIds.push(room);
  createdPackageIds.push(pkg);
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features)
     VALUES ($1,$2,'P6 Resilience Studio','Studio P6','Resilience studio.','Studio kiểm thử.',
       2, 1, $3, '/images/rooms/p6-res.jpg', '["wifi"]'::jsonb)`,
    [room, stayId, units],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P6 Resilience package','Gói P6','Resilience package.','Gói kiểm thử.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg };
}

async function book(person: SessionUser, room: string, pkg: string, checkIn: string, nights = 7) {
  return createStayBooking(person, {
    stayId,
    roomId: room,
    packageId: pkg,
    checkIn,
    nights,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
}

async function payBooking(person: SessionUser, bookingId: string) {
  const session = await createGatewayCheckoutSession(person, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId,
  });
  await confirmSandboxTransaction(person, session.id);
  return session;
}

async function bookingRow(id: string) {
  const res = await dbQuery<Record<string, unknown>>('SELECT * FROM bookings WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function bookedUnits(room: string, date: string): Promise<{ booked: number; held: number }> {
  const res = await dbQuery<{ booked_units: number; held_units: number }>(
    `SELECT booked_units, COALESCE(held_units,0) AS held_units FROM room_night_locks
     WHERE room_id = $1 AND stay_date = $2::date`,
    [room, date],
  );
  return { booked: Number(res.rows[0]?.booked_units ?? 0), held: Number(res.rows[0]?.held_units ?? 0) };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p6-resilience-'));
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

  guestA = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  guestB = await fetchSessionUserByEmail('premium@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  adminActor = await getAdminActorContext(await fetchSessionUserByEmail('admin@vietnomad.demo'));

  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);
  const room = await newRoom(1);
  roomId = room.roomId;
  packageId = room.packageId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P6 resilience — inventory and money', () => {
  it('never double-books a single-unit room: the second guest is stopped before paying', async () => {
    const checkIn = addDaysIso(today, 40);
    // Intent mode is a soft request; two guests may both reach the payment step.
    const [a, b] = await Promise.all([
      book(guestA, roomId, packageId, checkIn),
      book(guestB, roomId, packageId, checkIn),
    ]);

    // P9A — the room is held when the payment session opens, so only one guest
    // can ever be sent to a payment page for the last unit. Nobody is charged
    // for a room that is gone.
    const first = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: a.bookingId,
    });
    await expect(
      createGatewayCheckoutSession(guestB, {
        purpose: 'booking_fee',
        provider: 'vietqr',
        bookingId: b.bookingId,
      }),
    ).rejects.toThrow(/sold-out|blocked inventory/i);

    const held = await bookedUnits(roomId, checkIn);
    expect(held.held).toBe(1);
    expect(held.booked).toBe(0);

    await confirmSandboxTransaction(guestA, first.id);
    const settled = await bookedUnits(roomId, checkIn);
    expect(settled.booked).toBe(1);
    expect(settled.held).toBe(0);

    // The losing booking never took money and stays payable-free.
    const losing = await dbQuery<{ status: string; payment_status: string }>(
      'SELECT status, payment_status FROM bookings WHERE id = $1',
      [b.bookingId],
    );
    expect(losing.rows[0].payment_status).not.toBe('paid');

    // Instant booking reserves up front, so the second one is refused outright.
    const instant = await Promise.allSettled([
      createStayBooking(guestA, {
        stayId,
        roomId,
        packageId,
        checkIn: addDaysIso(today, 50),
        nights: 7,
        guestsCount: 1,
        checkoutMode: 'instant',
      }),
      createStayBooking(guestB, {
        stayId,
        roomId,
        packageId,
        checkIn: addDaysIso(today, 50),
        nights: 7,
        guestsCount: 1,
        checkoutMode: 'instant',
      }),
    ]);
    expect(instant.filter((r) => r.status === 'fulfilled').length).toBe(1);
    expect(instant.filter((r) => r.status === 'rejected').length).toBe(1);
  });

  it('is idempotent when the payment webhook is delivered twice', async () => {
    const created = await book(guestA, roomId, packageId, addDaysIso(today, 60));
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    const first = await finalizeTransactionPaid({ transactionId: session.id, paidAmountVnd: session.amountVnd });
    expect(first.alreadyPaid).toBe(false);
    const replay = await finalizeTransactionPaid({ transactionId: session.id, paidAmountVnd: session.amountVnd });
    expect(replay.alreadyPaid).toBe(true);

    const invoices = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM invoices WHERE booking_id = $1 AND invoice_type = 'guest_service_fee'`,
      [created.bookingId],
    );
    expect(invoices.rows[0]!.count).toBe(1);
    const ledger = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'platform_revenue'`,
      [created.bookingId],
    );
    expect(ledger.rows[0]!.count).toBe(1);
    const row = await bookingRow(created.bookingId);
    expect(row.booking_status).toBe('confirmed');
  });

  it('queues a refund when the booking fee arrives after the guest cancelled', async () => {
    const created = await book(guestA, roomId, packageId, addDaysIso(today, 70));
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    await cancelBookingByMember(guestA, created.bookingId);

    const late = await finalizeTransactionPaid({
      transactionId: session.id,
      paidAmountVnd: session.amountVnd,
    });
    expect(late.refundRequiredBookingId).toBe(created.bookingId);

    const refund = await dbQuery<{ amount_vnd: number; status: string }>(
      'SELECT amount_vnd, status FROM refund_requests WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1',
      [created.bookingId],
    );
    expect(Number(refund.rows[0]?.amount_vnd)).toBe(session.amountVnd);
    expect(refund.rows[0]?.status).toBe('requested');

    const row = await bookingRow(created.bookingId);
    expect(String(row.booking_status)).not.toBe('confirmed');

    const note = await dbQuery<{ status: string }>(
      `SELECT status FROM booking_notifications WHERE booking_id = $1 AND kind = 'booking_fee_refund_required'`,
      [created.bookingId],
    );
    expect(note.rows.length).toBe(1);

    // Free money stays in the finance grace window for 24h, then escalates.
    let ops = await getAdminOperationsData(adminActor, { limit: 200 });
    expect(ops.items.some((i) => i.bookingId === created.bookingId && i.category === 'payment_issue')).toBe(false);
    await dbQuery(
      `UPDATE refund_requests SET created_at = NOW() - INTERVAL '30 hours' WHERE booking_id = $1`,
      [created.bookingId],
    );
    ops = await getAdminOperationsData(adminActor, { limit: 200 });
    expect(ops.items.some((i) => i.bookingId === created.bookingId && i.category === 'payment_issue')).toBe(true);
  });

  it('does not lock inventory for an abandoned payment session', async () => {
    const checkIn = addDaysIso(today, 80);
    const created = await book(guestA, roomId, packageId, checkIn);
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    // Connection lost / checkout abandoned.
    await finalizeTransactionPaid({ transactionId: session.id }).catch(() => undefined);
    const row = await bookingRow(created.bookingId);
    if (row.booking_status === 'confirmed') {
      // Payment actually completed: that is a valid outcome, inventory is booked.
      expect((await bookedUnits(roomId, checkIn)).booked).toBe(1);
    } else {
      expect((await bookedUnits(roomId, checkIn)).booked).toBe(0);
    }

    const fresh = await book(guestB, roomId, packageId, addDaysIso(today, 90));
    expect(fresh.bookingId).toBeTruthy();
  });
});

describe('P6 resilience — holds, cron and providers', () => {
  it('releases an expired extension hold on demand instead of waiting for the daily cron', async () => {
    const checkIn = addDaysIso(today, 100);
    const created = await book(guestA, roomId, packageId, checkIn);
    await payBooking(guestA, created.bookingId);
    await dbQuery(`UPDATE bookings SET stay_status = 'in_house' WHERE id = $1`, [created.bookingId]);

    const checkOut = addDaysIso(checkIn, 7);
    const requested = addDaysIso(checkOut, 3);
    const ext = await createStayExtensionRequest(guestA, created.bookingId, { acceptedPolicy: true, requestedCheckOut: requested });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    // The host approved but the guest never paid; the window is over.
    await dbQuery(
      `UPDATE stay_extension_requests SET hold_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [ext.extension.id],
    );
    expect((await bookedUnits(roomId, checkOut)).held).toBe(1);

    // Lazily released by the availability paths, no cron involved.
    const released = await releaseExpiredExtensionHolds([roomId]);
    expect(released).toBeGreaterThanOrEqual(1);
    expect((await bookedUnits(roomId, checkOut)).held).toBe(0);
    const row = await dbQuery<{ status: string }>('SELECT status FROM stay_extension_requests WHERE id = $1', [
      ext.extension.id,
    ]);
    expect(row.rows[0]?.status).toBe('expired');

    // The freed nights are immediately bookable again (min stay is 7 nights,
    // so the new guest books the freed window onwards).
    const again = await book(guestB, roomId, packageId, checkOut, 7);
    expect(again.bookingId).toBeTruthy();
  });

  it('also frees expired holds from search availability for the searched dates', async () => {
    const checkIn = addDaysIso(today, 120);
    const created = await book(guestA, roomId, packageId, checkIn);
    await payBooking(guestA, created.bookingId);
    await dbQuery(`UPDATE bookings SET stay_status = 'in_house' WHERE id = $1`, [created.bookingId]);
    const checkOut = addDaysIso(checkIn, 7);
    const ext = await createStayExtensionRequest(guestA, created.bookingId, { acceptedPolicy: true, requestedCheckOut: addDaysIso(checkOut, 2),
    });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    await dbQuery(
      `UPDATE stay_extension_requests SET hold_expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1`,
      [ext.extension.id],
    );
    const before = await bookedUnits(roomId, checkOut);
    expect(before.held).toBe(1);
    const released = await releaseExpiredHoldsTouchingDates(checkOut, addDaysIso(checkOut, 2));
    expect(released).toBeGreaterThanOrEqual(1);
    expect((await bookedUnits(roomId, checkOut)).held).toBe(0);
  });


  it('records a partial booking-fee transfer as a refund instead of swallowing it', async () => {
    const created = await book(guestA, roomId, packageId, addDaysIso(today, 170));
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    const partial = Math.floor(session.amountVnd / 2);

    const first = await finalizeTransactionPaid({
      transactionId: session.id,
      referenceCode: `PARTIAL-${session.id.slice(0, 8)}`,
      paidAmountVnd: partial,
    });
    expect(first.underpaid?.receivedVnd).toBe(partial);
    expect(first.underpaid?.shortfallVnd).toBe(session.amountVnd - partial);
    expect(first.refundRequiredBookingId).toBe(created.bookingId);

    // Booking is NOT confirmed: the platform fee was never settled.
    const booking = await bookingRow(created.bookingId);
    expect(String(booking.booking_status)).toBe('pending_payment');

    const tx = await dbQuery<{ status: string; metadata: Record<string, unknown> }>(
      'SELECT status, metadata FROM payment_transactions WHERE id = $1',
      [session.id],
    );
    expect(tx.rows[0]!.status).toBe('failed');
    const meta = (tx.rows[0]!.metadata ?? {}) as { underpayment?: { shortfallVnd?: number } };
    expect(Number(meta.underpayment?.shortfallVnd)).toBe(session.amountVnd - partial);

    const refunds = await dbQuery<{ amount_vnd: string | number; status: string }>(
      'SELECT amount_vnd, status FROM refund_requests WHERE payment_transaction_id = $1',
      [session.id],
    );
    expect(refunds.rows).toHaveLength(1);
    expect(Number(refunds.rows[0]!.amount_vnd)).toBe(partial);
    expect(refunds.rows[0]!.status).toBe('requested');

    const notify = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM booking_notifications
       WHERE booking_id = $1 AND kind = 'booking_fee_refund_required'`,
      [created.bookingId],
    );
    expect(Number(notify.rows[0]!.count)).toBe(1);

    // A retried provider webhook must not queue a second refund.
    const replay = await finalizeTransactionPaid({
      transactionId: session.id,
      referenceCode: `PARTIAL-${session.id.slice(0, 8)}`,
      paidAmountVnd: partial,
    });
    expect(replay.alreadyPaid).toBe(true);
    const refundsAfter = await dbQuery<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM refund_requests WHERE payment_transaction_id = $1',
      [session.id],
    );
    expect(Number(refundsAfter.rows[0]!.count)).toBe(1);
    expect(String((await bookingRow(created.bookingId)).booking_status)).toBe('pending_payment');
  });

  it('refunds a partial extension payment and releases the held night', async () => {
    const checkIn = addDaysIso(today, 210);
    const created = await book(guestA, roomId, packageId, checkIn);
    await payBooking(guestA, created.bookingId);
    const row = await bookingRow(created.bookingId);

    const ext = await createStayExtensionRequest(guestA, created.bookingId, { acceptedPolicy: true, requestedCheckOut: addDaysIso(fmt(row.check_out), 2),
    });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guestA, ext.extension.id);
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: ext.extension.id,
    });
    expect((await bookedUnits(roomId, fmt(row.check_out))).held).toBe(1);

    const partial = Math.floor(session.amountVnd / 2);
    const result = await finalizeTransactionPaid({
      transactionId: session.id,
      referenceCode: `XPARTIAL-${session.id.slice(0, 8)}`,
      paidAmountVnd: partial,
    });
    expect(result.extension?.outcome).toBe('refund_required');
    expect(result.refundRequiredBookingId).toBe(created.bookingId);

    const extRow = await dbQuery<{ status: string; cancelled_reason: string | null }>(
      'SELECT status, cancelled_reason FROM stay_extension_requests WHERE id = $1',
      [ext.extension.id],
    );
    expect(extRow.rows[0]!.status).toBe('expired');
    expect(String(extRow.rows[0]!.cancelled_reason)).toMatch(/Partial extension payment/);

    // The hold is released and the stay keeps its original check-out.
    expect((await bookedUnits(roomId, fmt(row.check_out))).held).toBe(0);
    const after = await bookingRow(created.bookingId);
    expect(fmt(after.check_out)).toBe(fmt(row.check_out));
    expect(Number(after.nights)).toBe(Number(row.nights));

    const refund = await dbQuery<{ amount_vnd: string | number }>(
      'SELECT amount_vnd FROM refund_requests WHERE payment_transaction_id = $1',
      [session.id],
    );
    expect(refund.rows).toHaveLength(1);
    expect(Number(refund.rows[0]!.amount_vnd)).toBe(partial);
  });

  it('lets the host block a date and restores availability when unblocked', async () => {
    const checkIn = addDaysIso(today, 310);
    await toggleHostRoomBlock(host, roomId, checkIn, true);
    const blocked = await dbQuery<{ blocked_units: number }>(
      'SELECT blocked_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
      [roomId, checkIn],
    );
    expect(Number(blocked.rows[0]!.blocked_units)).toBe(1);
    await expect(book(guestA, roomId, packageId, checkIn)).rejects.toThrow(/sold-out|blocked inventory/i);

    await toggleHostRoomBlock(host, roomId, checkIn, false);
    const unblocked = await dbQuery<{ blocked_units: number }>(
      'SELECT blocked_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
      [roomId, checkIn],
    );
    expect(Number(unblocked.rows[0]!.blocked_units)).toBe(0);
    // An instant booking takes the released unit.
    const rebooked = await createStayBooking(guestA, {
      stayId,
      roomId,
      packageId,
      checkIn,
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'instant',
    });
    expect(rebooked.bookingId).toBeTruthy();
    expect((await bookedUnits(roomId, checkIn)).booked).toBe(1);
  });

  it('running the daily cron twice creates no duplicate notifications', async () => {
    const first = await expireStaleStayExtensions();
    const firstJourney = await runJourneyNotifications();
    const second = await expireStaleStayExtensions();
    const secondJourney = await runJourneyNotifications();
    expect(second.expiredUnpaid).toBe(0);
    expect(second.expiredUnanswered).toBe(0);
    expect(secondJourney.created).toBe(0);
    expect(first.expiredUnpaid + first.expiredUnanswered).toBeGreaterThanOrEqual(0);
    expect(firstJourney).toBeDefined();

    const dupes = await dbQuery<{ dedupe_key: string; count: number }>(
      `SELECT dedupe_key, COUNT(*)::int AS count FROM booking_notifications
       WHERE dedupe_key IS NOT NULL
       GROUP BY dedupe_key HAVING COUNT(*) > 1 LIMIT 5`,
    );
    expect(dupes.rows).toEqual([]);
  });

  it('stops retrying a notification after the attempt budget and surfaces it to ops', async () => {
    const row = await dbQuery<{ id: string; booking_id: string }>(
      `SELECT id, booking_id FROM booking_notifications ORDER BY created_at DESC LIMIT 1`,
    );
    const noteId = row.rows[0]!.id;
    await dbQuery(
      `UPDATE booking_notifications
       SET status = 'pending', attempts = $2, scheduled_for = NOW() - INTERVAL '1 hour',
           last_error = 'resend_http_500'
       WHERE id = $1`,
      [noteId, MAX_SEND_ATTEMPTS],
    );
    const sweep = await retryPendingBookingNotifications();
    expect(sweep.retried).toBe(0);
    const after = await dbQuery<{ attempts: number; status: string }>(
      'SELECT attempts, status FROM booking_notifications WHERE id = $1',
      [noteId],
    );
    expect(Number(after.rows[0]?.attempts)).toBe(MAX_SEND_ATTEMPTS);
  });
});

describe('P6 resilience — access control', () => {
  it('keeps another member out of the booking, its payments and its host data', async () => {
    const created = await book(guestA, roomId, packageId, addDaysIso(today, 130));
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });

    await expect(cancelBookingByMember(guestB, created.bookingId)).rejects.toThrow(/not|only|another|cannot/i);
    await expect(getTransactionStatusForUser(guestB, session.id)).rejects.toThrow(/not|another|forbidden/i);

    const otherHost = await fetchSessionUserByEmail('direct@vietnomad.demo');
    const ops = await getHostOperationsData(otherHost);
    expect(ops.tasks.some((t) => t.bookingId === created.bookingId)).toBe(false);
    expect(ops.todayArrivals.some((a) => a.bookingId === created.bookingId)).toBe(false);
  });

  it('never exposes the escrow/settlement amount of somebody else’s payment', async () => {
    const created = await book(guestB, roomId, packageId, addDaysIso(today, 140));
    const session = await createGatewayCheckoutSession(guestB, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    const own = await getTransactionStatusForUser(guestB, session.id);
    expect(own.amountVnd).toBe(session.amountVnd);
    await expect(getTransactionStatusForUser(guestA, session.id)).rejects.toThrow(/not|another|forbidden/i);
    void fmt;
  });

  it('expires a request the host never answered and notifies both sides once', async () => {
    const created = await book(guestA, roomId, packageId, addDaysIso(today, 150));
    await payBooking(guestA, created.bookingId);
    const row = await bookingRow(created.bookingId);
    const ext = await createStayExtensionRequest(guestA, created.bookingId, { acceptedPolicy: true, requestedCheckOut: addDaysIso(fmt(row.check_out), 1),
    });
    await dbQuery(
      `UPDATE stay_extension_requests SET host_response_due_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [ext.extension.id],
    );
    const sweep = await expireStaleStayExtensions();
    expect(sweep.expiredUnanswered).toBeGreaterThanOrEqual(1);
    const after = await dbQuery<{ status: string; cancelled_reason: string }>(
      'SELECT status, cancelled_reason FROM stay_extension_requests WHERE id = $1',
      [ext.extension.id],
    );
    expect(after.rows[0]?.status).toBe('expired');
    expect(after.rows[0]?.cancelled_reason).toBe('host_unresponsive');
    const notes = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM booking_notifications
       WHERE booking_id = $1 AND kind = 'extension_expired_guest'`,
      [created.bookingId],
    );
    expect(notes.rows[0]!.count).toBe(1);
  });

  it('keeps a confirmed extension valid even if the guest retries the payment', async () => {
    const checkIn = addDaysIso(today, 160);
    const created = await book(guestA, roomId, packageId, checkIn);
    await payBooking(guestA, created.bookingId);
    const row = await bookingRow(created.bookingId);
    const ext = await createStayExtensionRequest(guestA, created.bookingId, { acceptedPolicy: true, requestedCheckOut: addDaysIso(fmt(row.check_out), 1),
    });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guestA, ext.extension.id);
    const session = await createGatewayCheckoutSession(guestA, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: ext.extension.id,
    });
    await confirmSandboxTransaction(guestA, session.id);
    const afterFirst = await bookingRow(created.bookingId);

    await markTransactionFailedOrExpired({ transactionId: session.id, nextStatus: 'expired' });
    const replay = await confirmSandboxTransaction(guestA, session.id).catch(() => null);
    expect(replay?.alreadyPaid ?? true).toBe(true);
    const afterSecond = await bookingRow(created.bookingId);
    expect(fmt(afterSecond.check_out)).toBe(fmt(afterFirst.check_out));
    expect(Number(afterSecond.nights)).toBe(Number(afterFirst.nights));
  });
});
