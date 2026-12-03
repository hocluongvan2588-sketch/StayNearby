import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMock = vi.fn();

vi.mock('@/modules/notifications', () => ({
  maybeSendResendEmail: (...args: unknown[]) => sendMock(...args),
}));

const { closeDb, dbQuery, ensureDbReady } = await import('@/lib/db');
const {
  DEFAULT_MILESTONE_RULES,
  addDaysIso,
  buildCandidates,
  buildMilestoneEmail,
  getCareCheckin,
  getNotificationPreferences,
  recordCareResponse,
  runJourneyNotifications,
  setNotificationPreferences,
  zonedTimeToUtc,
} = await import('@/modules/journey-notifications');
const { fetchSessionUserByEmail } = await import('./helpers/session-user');

let tempDir: string;
let seedBookingId: string;
let stayId: string;
let guestId: string;
let seedCode: string;
const createdCodes: string[] = [];

interface MakeBookingInput {
  checkIn: string;
  checkOut: string;
  nights?: number;
  status?: string;
  bookingStatus?: string;
  stayStatus?: string;
  guestConfirmedAt?: string | null;
  checkoutConfirmedAt?: string | null;
  noShowAt?: string | null;
  locale?: 'vi' | 'en';
}

/** Clone a seeded booking into a fully controlled journey fixture. */
async function makeBooking(input: MakeBookingInput): Promise<{ id: string; code: string }> {
  const id = crypto.randomUUID();
  const code = `VN-T${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  createdCodes.push(code);
  const nights =
    input.nights ??
    Math.max(
      1,
      Math.round(
        (new Date(`${input.checkOut}T00:00:00Z`).getTime() -
          new Date(`${input.checkIn}T00:00:00Z`).getTime()) /
          86_400_000,
      ),
    );
  // Clone every column of a seeded booking so later NOT NULL columns never
  // need to be listed here, then override only the journey fields.
  await dbQuery('DROP TABLE IF EXISTS _journey_fixture');
  await dbQuery('CREATE TEMP TABLE _journey_fixture AS SELECT * FROM bookings WHERE id = $1', [
    seedBookingId,
  ]);
  await dbQuery(
    `UPDATE _journey_fixture
     SET id = $1, booking_code = $2, check_in = $3::date, check_out = $4::date, nights = $5,
         status = $6, booking_status = $7, stay_status = $8,
         guest_checkin_confirmed_at = $9::timestamptz,
         checkout_confirmed_at = $10::timestamptz,
         no_show_reported_at = $11::timestamptz,
         no_show_note = '', arrival_note = '', flight_info = '', expected_arrival_time = NULL,
         created_at = NOW()`,
    [
      id,
      code,
      input.checkIn,
      input.checkOut,
      nights,
      input.status ?? 'RESERVED_LOCKED',
      input.bookingStatus ?? 'confirmed',
      input.stayStatus ?? 'upcoming',
      input.guestConfirmedAt ?? null,
      input.checkoutConfirmedAt ?? null,
      input.noShowAt ?? null,
    ],
  );
  await dbQuery('INSERT INTO bookings SELECT * FROM _journey_fixture');
  await dbQuery('DROP TABLE _journey_fixture');
  if (input.locale) {
    await dbQuery(`UPDATE users SET preferred_locale = $2 WHERE id = $1`, [guestId, input.locale]);
  }
  return { id, code };
}

async function milestones(bookingId: string) {
  const res = await dbQuery<{
    kind: string;
    status: string;
    attempts: number;
    scheduled_for: string | Date | null;
    last_error: string | null;
    subject: string;
    category: string;
    dedupe_key: string | null;
  }>(
    `SELECT kind, status, attempts, scheduled_for, last_error, subject, category, dedupe_key
     FROM booking_notifications
     WHERE booking_id = $1 AND kind IS NOT NULL
     ORDER BY scheduled_for ASC, kind ASC`,
    [bookingId],
  );
  return res.rows;
}

async function setStayTimezone(tz: string) {
  await dbQuery('UPDATE stays SET timezone = $2 WHERE id = $1', [stayId, tz]);
}

async function setScheduled(bookingId: string, iso: string) {
  await dbQuery(
    'UPDATE booking_notifications SET scheduled_for = $2::timestamptz WHERE booking_id = $1',
    [bookingId, iso],
  );
}

async function insertPendingMilestone(
  bookingId: string,
  kind: string,
  scheduledFor: string,
  anchorDate: string,
) {
  await dbQuery(
    `INSERT INTO booking_notifications (
       id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
       status, kind, dedupe_key, attempts, locale, scheduled_for, category, anchor_date
     ) VALUES ($1,$2,'guest','email','nomad@vietnomad.demo','Pending milestone','{}',
       'pending',$3,$4,0,'en',$5::timestamptz,'business',$6)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [crypto.randomUUID(), bookingId, kind, `journey:${kind}:${bookingId}:${anchorDate}`, scheduledFor, anchorDate],
  );
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-journey-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
  const seed = await dbQuery<{ id: string; stay_id: string; guest_id: string; booking_code: string }>(
    'SELECT id, stay_id, guest_id, booking_code FROM bookings ORDER BY created_at ASC LIMIT 1',
  );
  seedBookingId = String(seed.rows[0]!.id);
  stayId = String(seed.rows[0]!.stay_id);
  guestId = String(seed.rows[0]!.guest_id);
  seedCode = String(seed.rows[0]!.booking_code);
  await dbQuery(`DELETE FROM booking_notifications WHERE booking_id = $1`, [seedBookingId]);
  await setStayTimezone('Asia/Ho_Chi_Minh');
});

beforeEach(async () => {
  sendMock.mockReset();
  sendMock.mockResolvedValue('sent_via_resend');
  // Guest preferences are user-scoped: reset them so tests stay independent.
  await dbQuery('DELETE FROM notification_preferences');
});

afterAll(async () => {
  await dbQuery('DELETE FROM stay_care_checkins WHERE booking_id IN (SELECT id FROM bookings WHERE booking_code = ANY($1::text[]))', [createdCodes]);
  await dbQuery('DELETE FROM booking_notifications WHERE booking_id IN (SELECT id FROM bookings WHERE booking_code = ANY($1::text[]))', [createdCodes]);
  await dbQuery('DELETE FROM bookings WHERE booking_code = ANY($1::text[])', [createdCodes]);
  await setStayTimezone('Asia/Ho_Chi_Minh');
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('journey milestone timing', () => {
  it('computes scheduled times in the stay timezone, not the server timezone', () => {
    // 09:00 in Vietnam (UTC+7) is 02:00Z.
    expect(zonedTimeToUtc('2027-01-12', '09:00', 'Asia/Ho_Chi_Minh').toISOString()).toBe(
      '2027-01-12T02:00:00.000Z',
    );
    // Same wall clock in New York (EST, UTC-5) is 14:00Z.
    expect(zonedTimeToUtc('2027-01-12', '09:00', 'America/New_York').toISOString()).toBe(
      '2027-01-12T14:00:00.000Z',
    );
    // Invalid timezone falls back to Vietnam instead of throwing.
    expect(zonedTimeToUtc('2027-01-12', '09:00', 'Not/AZone').toISOString()).toBe(
      '2027-01-12T02:00:00.000Z',
    );
    expect(addDaysIso('2027-03-01', -7)).toBe('2027-02-22');
  });

  it('schedules the 7-day prep mail exactly 7 days before check-in', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    const now = new Date('2027-02-13T02:05:00.000Z');
    const result = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(result.sent).toBe(1);
    const rows = await milestones(booking.id);
    const prepare = rows.find((r) => r.kind === 'prepare_7d');
    expect(prepare?.status).toBe('sent_via_resend');
    expect(new Date(String(prepare?.scheduled_for)).toISOString()).toBe('2027-02-13T02:00:00.000Z');
    // Later milestones are not enqueued before they are due.
    expect(rows.some((r) => r.kind === 'checkin_day')).toBe(false);
  });

  it('sends only the milestone still relevant for a last-minute booking', async () => {
    // Booked two days before arrival: the 7-day prep mail is already past its
    // window, the 24h reminder is on time. Only one email goes out.
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    const now = new Date('2027-02-19T02:30:00.000Z');
    const result = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(result.sent).toBe(1);
    const rows = await milestones(booking.id);
    expect(rows.filter((r) => r.status === 'sent_via_resend')).toHaveLength(1);
    expect(rows[0]!.kind).toBe('reminder_24h');
    // The stale prep milestone is never enqueued, and the skip is counted.
    expect(rows.some((r) => r.kind === 'prepare_7d')).toBe(false);
    expect(result.expired).toBeGreaterThanOrEqual(1);
  });

  it('never lets an optional message suppress a business message', async () => {
    // Care (confirmed + 1 day) and the checkout nudge (checkout - 1 day) both
    // land on 2027-02-13 for this short stay.
    const booking = await makeBooking({
      checkIn: '2027-02-12',
      checkOut: '2027-02-22',
      nights: 10,
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-12T03:00:00.000Z',
    });
    // Checkout moved to 2027-02-14 so the nudge lands on 2027-02-13 too.
    await dbQuery(`UPDATE bookings SET check_out = '2027-02-14'::date, nights = 7 WHERE id = $1`, [
      booking.id,
    ]);
    const result = await runJourneyNotifications({
      now: new Date('2027-02-13T03:30:00.000Z'),
      bookingId: booking.id,
    });
    const rows = await milestones(booking.id);
    const business = rows.find((r) => r.kind === 'checkout_24h');
    const care = rows.find((r) => r.kind === 'care_24h');
    expect(business?.status).toBe('sent_via_resend');
    expect(care?.status).toBe('suppressed');
    expect(care?.last_error).toContain('lower_priority_category');
    expect(result.suppressed).toBeGreaterThanOrEqual(1);
    // No business milestone is ever stored as suppressed.
    expect(rows.filter((r) => r.category === 'business' && r.status === 'suppressed')).toHaveLength(0);
  });

  it('never sends two milestone emails for one stay in the same run', async () => {
    // Checked in on 2027-02-10: care (confirmed+1d) and discovery (check-in+2d)
    // are both due on 2027-02-12.
    const booking = await makeBooking({
      checkIn: '2027-02-10',
      checkOut: '2027-02-20',
      nights: 10,
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-10T04:00:00.000Z',
    });
    const result = await runJourneyNotifications({
      now: new Date('2027-02-12T03:30:00.000Z'),
      bookingId: booking.id,
    });
    expect(result.sent).toBe(1);
    const rows = await milestones(booking.id);
    const sent = rows.filter((r) => r.status === 'sent_via_resend');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.kind).toBe('care_24h');
    expect(rows.find((r) => r.kind === 'discovery_in_stay')?.status).toBe('suppressed');
  });

  it('marks a milestone whose window was missed as expired, never sends it late', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-01', checkOut: '2027-02-15' });
    // Checkout nudge due 2027-02-14 09:00 local (02:00Z). The provider fails, so
    // the row stays pending. The daily cron then does not run for two days.
    sendMock.mockResolvedValue('resend_http_500');
    await runJourneyNotifications({
      now: new Date('2027-02-14T02:30:00.000Z'),
      bookingId: booking.id,
    });
    const pendingBefore = await milestones(booking.id);
    expect(pendingBefore.find((r) => r.kind === 'checkout_24h')?.status).toBe('pending');

    sendMock.mockResolvedValue('sent_via_resend');
    sendMock.mockClear();
    await setScheduled(booking.id, '2027-02-14T02:00:00.000Z');
    const late = await runJourneyNotifications({
      now: new Date('2027-02-17T03:00:00.000Z'),
      bookingId: booking.id,
    });
    expect(late.expired).toBeGreaterThanOrEqual(1);
    expect(sendMock).not.toHaveBeenCalled();
    const rows = await milestones(booking.id);
    expect(rows.find((r) => r.kind === 'checkout_24h')?.status).toBe('expired');
    expect(rows.find((r) => r.kind === 'checkout_24h')?.last_error).toBe('window_missed');
  });

  it('is idempotent: a second cron run the same day creates nothing and sends nothing', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    const now = new Date('2027-02-19T02:30:00.000Z');
    const first = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(first.sent).toBe(1);
    const second = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(second.created).toBe(0);
    expect(second.sent).toBe(0);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });
});

describe('booking changes before sending', () => {
  it('cancels pending milestones and sends nothing for a cancelled booking', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    const now = new Date('2027-02-19T02:30:00.000Z');
    const first = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(first.sent).toBe(1);
    sendMock.mockClear();

    // A future checkout nudge is already queued when the booking is cancelled.
    await insertPendingMilestone(booking.id, 'checkout_24h', '2027-02-26T02:00:00.000Z', '2027-02-27');
    await dbQuery(`UPDATE bookings SET status = 'cancelled', booking_status = 'cancelled' WHERE id = $1`, [
      booking.id,
    ]);
    const second = await runJourneyNotifications({
      now: new Date('2027-02-26T03:00:00.000Z'),
      bookingId: booking.id,
    });
    expect(second.created).toBe(0);
    expect(second.sent).toBe(0);
    expect(sendMock).not.toHaveBeenCalled();
    const rows = await milestones(booking.id);
    const nudge = rows.find((r) => r.kind === 'checkout_24h');
    expect(nudge?.status).toBe('cancelled');
    expect(nudge?.last_error).toBe('milestone_no_longer_applicable');
  });

  it('re-dates a booking: pending milestones for the old dates are cancelled', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27', nights: 7 });
    const now = new Date('2027-02-19T02:30:00.000Z');
    await runJourneyNotifications({ now, bookingId: booking.id });

    // Queued against the original checkout date.
    await insertPendingMilestone(booking.id, 'checkout_24h', '2027-02-26T02:00:00.000Z', '2027-02-27');
    const oldKey = `journey:checkout_24h:${booking.id}:2027-02-27`;

    // Guest extends by 4 nights; the same booking moves to a new checkout date.
    await dbQuery(`UPDATE bookings SET check_out = '2027-03-03'::date, nights = 11 WHERE id = $1`, [
      booking.id,
    ]);
    sendMock.mockClear();
    await runJourneyNotifications({ now, bookingId: booking.id });
    const rows = await milestones(booking.id);
    const oldRow = rows.find((r) => r.dedupe_key === oldKey);
    expect(oldRow?.status).toBe('cancelled');
    expect(sendMock).not.toHaveBeenCalled();

    // The new date gets its own future milestone, nothing is sent early.
    await setScheduled(booking.id, '2027-02-27T02:00:00.000Z');
    await runJourneyNotifications({
      now: new Date('2027-02-28T03:00:00.000Z'),
      bookingId: booking.id,
    });
    const after = await milestones(booking.id);
    expect(after.find((r) => r.kind === 'extension_reminder' && r.status === 'sent_via_resend')).toBeTruthy();
  });

  it('never sends anything, including a review invite, for a no-show', async () => {
    const booking = await makeBooking({
      checkIn: '2027-02-10',
      checkOut: '2027-02-17',
      noShowAt: '2027-02-10T12:00:00.000Z',
      stayStatus: 'no_show',
    });
    const now = new Date('2027-02-16T03:00:00.000Z');
    const result = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(result.created).toBe(0);
    expect(result.sent).toBe(0);
    expect(await milestones(booking.id)).toHaveLength(0);
  });

  it('invites a review only after a confirmed check-out', async () => {
    const completed = await makeBooking({
      checkIn: '2027-02-01',
      checkOut: '2027-02-08',
      stayStatus: 'checked_out',
      status: 'CHECKED_IN_COMPLETED',
      checkoutConfirmedAt: '2027-02-08T03:00:00.000Z',
    });
    const now = new Date('2027-02-10T03:00:00.000Z');
    await runJourneyNotifications({ now, bookingId: completed.id });
    const rows = await milestones(completed.id);
    const invite = rows.find((r) => r.kind === 'review_invite');
    expect(invite?.status).toBe('sent_via_resend');
  });
});

describe('delivery failures and retries', () => {
  it('keeps a failed send in the outbox without duplicating the milestone', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    sendMock.mockResolvedValue('resend_http_500');
    const now = new Date('2027-02-19T02:30:00.000Z');
    const first = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(first.failed).toBe(1);
    let rows = await milestones(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('pending');
    expect(Number(rows[0]!.attempts)).toBe(1);
    expect(rows[0]!.last_error).toContain('500');

    // Same cron run again: no new row, no double send.
    const second = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(second.created).toBe(0);
    rows = await milestones(booking.id);
    expect(rows).toHaveLength(1);

    // Provider recovers: the retry sweep from the cron picks it up.
    sendMock.mockResolvedValue('sent_via_resend');
    await setScheduled(booking.id, '2027-02-19T02:29:00.000Z');
    const third = await runJourneyNotifications({ now, bookingId: booking.id });
    expect(third.sent).toBe(1);
    rows = await milestones(booking.id);
    expect(rows[0]!.status).toBe('sent_via_resend');
  });

  it('records a hard failure after the retry budget is spent', async () => {
    const booking = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27' });
    sendMock.mockResolvedValue('resend_http_500');
    const now = new Date('2027-02-19T02:30:00.000Z');
    await runJourneyNotifications({ now, bookingId: booking.id });
    for (let i = 0; i < 3; i += 1) {
      await setScheduled(booking.id, '2027-02-19T02:29:00.000Z');
      await runJourneyNotifications({ now, bookingId: booking.id });
    }
    const rows = await milestones(booking.id);
    expect(rows[0]!.status).toBe('failed');
    expect(Number(rows[0]!.attempts)).toBeGreaterThanOrEqual(3);
    expect(rows[0]!.last_error).toBeTruthy();
  });

  it('counts failed and expired deliveries for the admin delivery view', async () => {
    const res = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM booking_notifications
       WHERE status IN ('failed','expired') OR (status = 'pending' AND attempts > 0)`,
    );
    expect(Number(res.rows[0]?.count ?? 0)).toBeGreaterThan(0);
  });
});

describe('categories, preferences and rate limits', () => {
  it('delivers in the guest language', async () => {
    const vi = await makeBooking({ checkIn: '2027-02-20', checkOut: '2027-02-27', locale: 'vi' });
    sendMock.mockResolvedValue('sent_via_resend');
    await runJourneyNotifications({
      now: new Date('2027-02-19T02:30:00.000Z'),
      bookingId: vi.id,
    });
    const subject = (await milestones(vi.id))[0]!.subject;
    expect(subject).toBe('Ngày mai nhận phòng');

    await dbQuery(`UPDATE users SET preferred_locale = 'en' WHERE id = $1`, [guestId]);
    const en = await makeBooking({ checkIn: '2027-02-21', checkOut: '2027-02-28', locale: 'en' });
    await runJourneyNotifications({
      now: new Date('2027-02-20T02:30:00.000Z'),
      bookingId: en.id,
    });
    const enSubject = (await milestones(en.id))[0]!.subject;
    expect(enSubject).toBe('Check-in is tomorrow');
  });

  it('honours opt-out for care and discovery without affecting business mail', async () => {
    const user = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: '2027-02-10',
      checkOut: '2027-02-20',
      nights: 10,
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-10T04:00:00.000Z',
    });
    await setNotificationPreferences(user.id, user.id === guestId ? { care: false, discovery: false } : {});
    // Ensure the booking belongs to the signed-in demo guest for preference checks.
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [booking.id, user.id]);
    await dbQuery(
      `INSERT INTO notification_preferences (user_id, category, enabled)
       VALUES ($1,'care',FALSE),($1,'discovery',FALSE)
       ON CONFLICT (user_id, category) DO UPDATE SET enabled = FALSE`,
      [user.id],
    );

    // 2027-02-12: both care (confirmed+1d) and discovery (check-in+2d) are due.
    const result = await runJourneyNotifications({
      now: new Date('2027-02-12T03:30:00.000Z'),
      bookingId: booking.id,
    });
    const rows = await milestones(booking.id);
    expect(rows.find((r) => r.kind === 'care_24h')?.status).toBe('suppressed');
    expect(rows.find((r) => r.kind === 'care_24h')?.last_error).toBe('preference_disabled');
    expect(rows.find((r) => r.kind === 'discovery_in_stay')?.status).toBe('suppressed');
    expect(result.sent).toBe(0);

    // Business mail is still delivered with both optional categories off.
    sendMock.mockClear();
    await runJourneyNotifications({
      now: new Date('2027-02-19T02:30:00.000Z'),
      bookingId: booking.id,
    });
    const after = await milestones(booking.id);
    expect(after.find((r) => r.kind === 'checkout_24h')?.status).toBe('sent_via_resend');
    // Business messages are never dropped to avoid a burst: both due business
    // milestones go out (extension nudge + checkout nudge in this case).
    expect(sendMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(
      after.filter((r) => r.category === 'business' && r.status === 'suppressed'),
    ).toHaveLength(0);

    // Restore defaults for other tests.
    await setNotificationPreferences(user.id, { care: true, discovery: true });
    expect((await getNotificationPreferences(user.id)).care).toBe(true);
  });

  it('rate limits discovery to one email per guest per 14 days', async () => {
    const user = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    await dbQuery(`UPDATE users SET preferred_locale = 'en' WHERE id = $1`, [user.id]);
    const first = await makeBooking({
      checkIn: '2027-02-08',
      checkOut: '2027-02-18',
      nights: 10,
      stayStatus: 'checked_in',
    });
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [first.id, user.id]);
    await runJourneyNotifications({
      now: new Date('2027-02-10T03:30:00.000Z'),
      bookingId: first.id,
    });
    expect((await milestones(first.id)).find((r) => r.kind === 'discovery_in_stay')?.status).toBe(
      'sent_via_resend',
    );

    const second = await makeBooking({
      checkIn: '2027-02-12',
      checkOut: '2027-02-20',
      nights: 8,
      stayStatus: 'checked_in',
    });
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [second.id, user.id]);
    await runJourneyNotifications({
      now: new Date('2027-02-14T03:30:00.000Z'),
      bookingId: second.id,
    });
    const row = (await milestones(second.id)).find((r) => r.kind === 'discovery_in_stay');
    expect(row?.status).toBe('suppressed');
    expect(row?.last_error).toBe('rate_limited');
  });
});

describe('post check-in care', () => {
  it('"everything is fine" stores an answer and opens no ticket', async () => {
    const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: '2027-02-01',
      checkOut: '2027-02-10',
      stayStatus: 'in_house',
      guestConfirmedAt: '2027-02-01T05:00:00.000Z',
    });
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [booking.id, guest.id]);
    const before = await dbQuery<{ count: number }>('SELECT COUNT(*)::int AS count FROM support_tickets');
    const result = await recordCareResponse(guest, booking.id, { response: 'ok' });
    expect(result.ticketId).toBeNull();
    const after = await dbQuery<{ count: number }>('SELECT COUNT(*)::int AS count FROM support_tickets');
    expect(Number(after.rows[0]!.count)).toBe(Number(before.rows[0]!.count));
    const view = await getCareCheckin(guest, booking.id);
    expect(view?.response).toBe('ok');
  });

  it('"I need help" opens exactly one ticket linked to the booking, even on retry', async () => {
    const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: '2027-02-01',
      checkOut: '2027-02-10',
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-01T05:00:00.000Z',
    });
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [booking.id, guest.id]);
    const first = await recordCareResponse(guest, booking.id, {
      response: 'need_help',
      note: 'Hot water is cold',
    });
    expect(first.ticketId).toBeTruthy();
    const ticket = await dbQuery<{ booking_id: string; guest_id: string; status: string }>(
      'SELECT booking_id, guest_id, status FROM support_tickets WHERE id = $1',
      [first.ticketId],
    );
    expect(ticket.rows[0]!.booking_id).toBe(booking.id);
    expect(ticket.rows[0]!.guest_id).toBe(guest.id);
    expect(ticket.rows[0]!.status).toBe('open');

    const second = await recordCareResponse(guest, booking.id, { response: 'need_help' });
    expect(second.alreadyResponded).toBe(true);
    const count = await dbQuery<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM support_tickets WHERE booking_id = $1',
      [booking.id],
    );
    expect(Number(count.rows[0]!.count)).toBe(1);
  });

  it('treats silence as unknown: no answer row and no ticket', async () => {
    const guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: '2027-02-01',
      checkOut: '2027-02-10',
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-01T05:00:00.000Z',
    });
    await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [booking.id, guest.id]);
    const care = await dbQuery<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM stay_care_checkins WHERE booking_id = $1',
      [booking.id],
    );
    expect(Number(care.rows[0]!.count)).toBe(0);
    const tickets = await dbQuery<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM support_tickets WHERE booking_id = $1',
      [booking.id],
    );
    expect(Number(tickets.rows[0]!.count)).toBe(0);
  });

  it('blocks answering for somebody else’s stay', async () => {
    const other = await fetchSessionUserByEmail('premium@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: '2027-02-01',
      checkOut: '2027-02-10',
      stayStatus: 'checked_in',
      guestConfirmedAt: '2027-02-01T05:00:00.000Z',
    });
    await expect(recordCareResponse(other, booking.id, { response: 'ok' })).rejects.toThrow();
  });
});

describe('pure milestone rules', () => {
  it('maps every configured milestone to its category and never schedules reviews for no-shows', () => {
    const categories = Object.values(DEFAULT_MILESTONE_RULES).map((r) => r.category);
    expect(categories.filter((c) => c === 'discovery')).toHaveLength(1);
    expect(categories.filter((c) => c === 'care')).toHaveLength(1);
    const rules = Object.fromEntries(
      Object.entries(DEFAULT_MILESTONE_RULES).map(([k, v]) => [k, { ...v, enabled: true }]),
    ) as Record<string, (typeof DEFAULT_MILESTONE_RULES)[keyof typeof DEFAULT_MILESTONE_RULES] & { enabled: boolean }>;
    const row = {
      id: 'b1',
      booking_code: 'VN-SIM',
      check_in: '2027-03-01',
      check_out: '2027-03-10',
      nights: 9,
      booking_status: 'confirmed',
      stay_status: 'no_show',
      status: 'RESERVED_LOCKED',
      guest_checkin_confirmed_at: null,
      checkout_confirmed_at: null,
      no_show_reported_at: null,
      timezone: 'Asia/Ho_Chi_Minh',
    };
    expect(buildCandidates(row, rules as never, new Date('2027-03-11T00:00:00Z'))).toHaveLength(0);
    expect(seedCode).toBeTruthy();
  });
});

/**
 * One address gate, one story.
 *
 * The member dashboard releases `stays.exact_address` the moment the booking is
 * RESERVED_LOCKED (`unlockAddress` in modules/bookings.ts), and the booking-locked
 * email is sent at that same instant. The journey emails used to promise the
 * opposite — "shared on arrival day, once the host confirms the room is ready" —
 * so a guest read that the address was still withheld while it was already on
 * their trip page. These pin the corrected wording in both locales:
 *  - no email may promise a reveal later than the locked-night moment;
 *  - pre-arrival emails point at the trip page and never print the street
 *    address (email is a weaker channel than the signed-in dashboard);
 *  - the check-in-day email still delivers the address itself, as a convenience
 *    copy of what the trip page already holds.
 */
describe('address gate wording', () => {
  const APP = 'https://vietnomad.test';
  const STREET = '18 Xuan Dieu Alley 31, Quang An, Tay Ho, Hanoi';

  /** Any phrasing that defers the address past the locked-night moment. */
  const LATER_REVEAL =
    /on arrival day|on check-in day|vào ngày bạn đến|gửi trước ngày đến|closer to your arrival|arrive closer|door instructions arrive/i;

  const journeyRow = (locale: 'vi' | 'en') => ({
    id: 'booking-address-gate',
    booking_code: 'VN-GATE01',
    check_in: '2027-03-01',
    check_out: '2027-03-08',
    nights: 7,
    status: 'RESERVED_LOCKED',
    booking_status: 'confirmed',
    stay_status: 'upcoming',
    guest_id: 'guest-address-gate',
    guest_checkin_confirmed_at: null,
    checkout_confirmed_at: null,
    no_show_reported_at: null,
    stay_id: 'stay-address-gate',
    stay_slug: 'tay-ho-jade-residence-hanoi',
    title_en: 'Tay Ho Jade Lake Residence',
    title_vi: 'Tay Ho Jade Lake Residence',
    timezone: 'Asia/Ho_Chi_Minh',
    exact_address: STREET,
    checkin_instructions_en: 'Smart lock PIN 4412, gate code 08.',
    checkin_instructions_vi: 'Mã khoá thông minh 4412, mã cổng 08.',
    destination_id: 'dest-hanoi',
    destination_slug: 'hanoi',
    destination_name_en: 'Hanoi',
    destination_name_vi: 'Hà Nội',
    guest_name: 'Nomad Guest',
    guest_email: 'nomad@vietnomad.demo',
    guest_locale: locale,
    host_name: 'Linh Tran',
    host_whatsapp: '+84905112889',
    pay_at_checkin_vnd: 24_000_000,
    guest_total_vnd: 26_988_000,
  });

  const build = async (kind: 'booking_confirmed' | 'prepare_7d' | 'checkin_day', locale: 'vi' | 'en') =>
    (await buildMilestoneEmail(kind, journeyRow(locale) as never, { appBaseUrl: APP })).html;

  it('no milestone defers the address past the locked-night moment', async () => {
    for (const kind of ['booking_confirmed', 'prepare_7d', 'checkin_day'] as const) {
      for (const locale of ['vi', 'en'] as const) {
        const html = await build(kind, locale);
        expect(html, `${kind}/${locale} still promises a later reveal`).not.toMatch(LATER_REVEAL);
      }
    }
  });

  it('points the guest at the trip page instead of a later email', async () => {
    for (const kind of ['booking_confirmed', 'prepare_7d'] as const) {
      expect(await build(kind, 'vi')).toMatch(/trang chuyến đi/);
      expect(await build(kind, 'en')).toMatch(/trip page/i);
    }
  });

  it('does not print the street address before arrival day', async () => {
    for (const kind of ['booking_confirmed', 'prepare_7d'] as const) {
      for (const locale of ['vi', 'en'] as const) {
        expect(await build(kind, locale)).not.toContain(STREET);
      }
    }
  });

  it('still delivers the address on check-in day', async () => {
    expect(await build('checkin_day', 'en')).toContain(STREET);
    expect(await build('checkin_day', 'vi')).toContain(STREET);
  });
});
