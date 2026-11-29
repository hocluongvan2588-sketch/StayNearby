import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { getStayDetailBySlug } from '@/modules/catalog';
import { confirmBookingFeePayment, createStayBooking } from '@/modules/bookings';
import {
  confirmStayCheckIn,
  confirmStayCheckOut,
  getStayJourney,
  recordArrivalInfo,
  reportNoShow,
} from '@/modules/booking-lifecycle';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let otherGuest: SessionUser;
let host: SessionUser;
let admin: SessionUser;
let bookingA: string; // full happy path
let bookingB: string; // guards: checkout-before-checkin, no-show

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-journey-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('premium@vietnomad.demo');
  otherGuest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  admin = await fetchSessionUserByEmail('admin@vietnomad.demo');

  const stay = await getStayDetailBySlug('tay-ho-jade-residence-hanoi');
  if (!stay) throw new Error('seed stay missing');
  const room = stay.rooms[0];
  const pkg = room.packages[0];

  const a = await createStayBooking(guest, {
    stayId: stay.id,
    roomId: room.id,
    packageId: pkg.id,
    checkIn: '2027-06-01',
    nights: 14,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  await confirmBookingFeePayment(guest, a.bookingId);
  bookingA = a.bookingId;

  const b = await createStayBooking(guest, {
    stayId: stay.id,
    roomId: room.id,
    packageId: pkg.id,
    checkIn: '2027-07-01',
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  await confirmBookingFeePayment(guest, b.bookingId);
  bookingB = b.bookingId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

async function expectError(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    throw new Error('expected AppError');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
  }
}

describe('Stay journey state machine (P1)', () => {
  it('stores arrival details for the guest only', async () => {
    await recordArrivalInfo(guest, bookingA, {
      expectedArrivalTime: '14:30',
      flightInfo: 'VN123',
      arrivalNote: 'Late taxi from airport',
    });
    const row = await dbQuery<{ expected_arrival_time: string; flight_info: string }>(
      'SELECT expected_arrival_time, flight_info FROM bookings WHERE id = $1',
      [bookingA],
    );
    expect(String(row.rows[0]!.expected_arrival_time).slice(0, 5)).toBe('14:30');
    expect(row.rows[0]!.flight_info).toBe('VN123');

    // Another guest cannot touch this booking's arrival info.
    await expectError(recordArrivalInfo(otherGuest, bookingA, { arrivalNote: 'x' }), 'FORBIDDEN');
    // Invalid time rejected.
    await expectError(
      recordArrivalInfo(guest, bookingA, { expectedArrivalTime: '25:99' }),
      'VALIDATION_ERROR',
    );
  });

  it('does not confirm checkout before check-in and keeps permissions strict', async () => {
    await expectError(confirmStayCheckOut(host, bookingB), 'CONFLICT');
    await expectError(confirmStayCheckIn(otherGuest, bookingA, 'guest'), 'FORBIDDEN');
    await expectError(confirmStayCheckIn(otherGuest, bookingA, 'host'), 'FORBIDDEN');
    await expectError(reportNoShow(otherGuest, bookingB, 'note'), 'FORBIDDEN');
  });

  it('advances check-in only through explicit confirmations from both sides', async () => {
    const stage0 = await getStayJourney(guest, bookingA);
    expect(stage0.stage).toBe('upcoming');

    const hostFirst = await confirmStayCheckIn(host, bookingA, 'host');
    expect(hostFirst.stayStatus).toBe('checked_in');

    // Duplicate host confirm is an idempotent no-op.
    const hostAgain = await confirmStayCheckIn(host, bookingA, 'host');
    expect(hostAgain.stayStatus).toBe('checked_in');

    const both = await confirmStayCheckIn(guest, bookingA, 'guest');
    expect(both.stayStatus).toBe('in_house');

    const stage1 = await getStayJourney(guest, bookingA);
    expect(stage1.stage).toBe('in_house');
    expect(stage1.guestConfirmed).toBe(true);
    expect(stage1.hostConfirmed).toBe(true);
    expect(stage1.actions.host).toContain('confirm_checkout');
  });

  it('dispatches immediate action notifications with dedupe keys', async () => {
    const notifs = await dbQuery<{ kind: string; dedupe_key: string; recipient_role: string }>(
      `SELECT kind, dedupe_key, recipient_role FROM booking_notifications
       WHERE booking_id = $1 AND kind IS NOT NULL`,
      [bookingA],
    );
    const keys = notifs.rows.map((r) => r.dedupe_key);
    expect(keys).toContain('action:checkin:host:'.concat(bookingA));
    expect(keys).toContain('action:checkin:guest:'.concat(bookingA));
    expect(new Set(keys).size).toBe(keys.length); // no duplicates
    // Cron-only columns stay empty for immediate sends that already went out.
    const sent = await dbQuery<{ attempts: number }>(
      `SELECT attempts FROM booking_notifications
       WHERE booking_id = $1 AND kind = 'action_checkin_confirmed'`,
      [bookingA],
    );
    expect(sent.rows.every((r) => Number(r.attempts) === 1)).toBe(true);
  });

  it('completes checkout only after check-in, syncing the legacy status', async () => {
    const out = await confirmStayCheckOut(host, bookingA);
    expect(out.stayStatus).toBe('checked_out');
    // Idempotent retry.
    const outAgain = await confirmStayCheckOut(host, bookingA);
    expect(outAgain.stayStatus).toBe('checked_out');

    const row = await dbQuery<{ status: string; stay_status: string; payout_status: string }>(
      'SELECT status, stay_status, payout_status FROM bookings WHERE id = $1',
      [bookingA],
    );
    expect(row.rows[0]!.status).toBe('CHECKED_IN_COMPLETED');
    expect(row.rows[0]!.stay_status).toBe('checked_out');
    expect(row.rows[0]!.payout_status).toBe('paid');

    // No further transitions after checkout.
    await expectError(confirmStayCheckIn(guest, bookingA, 'guest'), 'CONFLICT');
  });

  it('reports no-show only from the check-in date, never automatically', async () => {
    // Booking B check-in is2027-07-01 — host cannot report early.
    await expectError(reportNoShow(host, bookingB, 'guest never arrived'), 'CONFLICT');
    // Admin can record it while the stay is still upcoming.
    const res = await reportNoShow(admin, bookingB, 'Guest never arrived, keys unused.');
    expect(res.stayStatus).toBe('no_show');
    const row = await dbQuery<{ stay_status: string; no_show_note: string }>(
      'SELECT stay_status, no_show_note FROM bookings WHERE id = $1',
      [bookingB],
    );
    expect(row.rows[0]!.stay_status).toBe('no_show');
    expect(row.rows[0]!.no_show_note).toContain('never arrived');

    // Audit event exists.
    const ev = await dbQuery<{ event_type: string }>(
      `SELECT event_type FROM booking_events WHERE booking_id = $1 AND event_type = 'no_show_reported'`,
      [bookingB],
    );
    expect(ev.rows.length).toBe(1);
  });
});
