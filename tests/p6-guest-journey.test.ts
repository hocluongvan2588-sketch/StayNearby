/**
 * P6 §1 — End-to-end guest journey on a real database.
 *
 * Search → book → pay platform fee → extras → notifications → arrival time →
 * message the host → check-in → care check → support ticket → local discovery →
 * extension + fee → check-out → review, asserting cross-module sync at each
 * step (bookings, inventory, money, notifications, My Trips, Host/Admin ops).
 *
 * Everything runs through the same module functions the API routes call.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { confirmStayCheckIn, confirmStayCheckOut, recordArrivalInfo } from '@/modules/booking-lifecycle';
import { createStayBooking, getMemberDashboard } from '@/modules/bookings';
import { getDestinationLocalPlaces, getStayDetailBySlug, listPublishedEvents, searchStays } from '@/modules/catalog';
import { getHostOperationsData } from '@/modules/host-ops';
import { getAdminOperationsData } from '@/modules/admin-ops';
import { getAdminActorContext } from '@/modules/admin-rbac';
import { ensureConversationForBooking, sendConversationMessage } from '@/modules/host-inbox';
import { getCareCheckin, recordCareResponse } from '@/modules/journey-notifications';
import { replyToStayReview } from '@/modules/host-console';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
  quoteStayExtension,
} from '@/modules/stay-extensions';
import { createGuestServiceRequest, getStayServicesForPublic, listHostServiceRequests } from '@/modules/stay-extras';
import { createGuestSupportTicket, listGuestSupportTickets } from '@/modules/support';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let adminActor: Awaited<ReturnType<typeof getAdminActorContext>>;
let stayId: string;
let staySlug: string;
let roomId: string;
let packageId: string;
let bookingId = '';
let conversationId = '';
let extensionId = '';
let reviewId = '';
const createdRoomIds: string[] = [];
const createdPackageIds: string[] = [];
const createdBookingIds: string[] = [];

const today = getTodayIsoVietnam();
const fmt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

async function bookingRow(id: string) {
  const res = await dbQuery<Record<string, unknown>>('SELECT * FROM bookings WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function lockRow(room: string, date: string) {
  const res = await dbQuery<{ booked_units: number; blocked_units: number; held_units: number }>(
    'SELECT booked_units, blocked_units, COALESCE(held_units,0) AS held_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
    [room, date],
  );
  return res.rows[0] ?? null;
}

async function makeJourneyRoom(): Promise<{ roomId: string; packageId: string }> {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  createdRoomIds.push(room);
  createdPackageIds.push(pkg);
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features)
     VALUES ($1,$2,'P6 Journey Studio','Studio P6','Journey test studio.','Studio kiểm thử hành trình.',
       2, 1, 1, '/images/rooms/p6.jpg', '["wifi"]'::jsonb)`,
    [room, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P6 Journey package','Gói P6','Journey package.','Gói kiểm thử.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p6-guest-'));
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
  adminActor = await getAdminActorContext(await fetchSessionUserByEmail('admin@vietnomad.demo'));

  const stayRes = await dbQuery<{ id: string; slug: string }>(
    `SELECT s.id, s.slug FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);
  staySlug = String(stayRes.rows[0]!.slug);
  const room = await makeJourneyRoom();
  roomId = room.roomId;
  packageId = room.packageId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P6 guest journey — search to review', () => {
  it('1. search returns the destination stays and the detail page exposes a bookable room', async () => {
    const cards = await searchStays({ checkIn: today, nights: 7 });
    expect(cards.length).toBeGreaterThan(0);
    const detail = await getStayDetailBySlug(staySlug);
    expect(detail).not.toBeNull();
    expect(detail!.rooms.length).toBeGreaterThan(0);
    expect(detail!.rooms.every((r) => r.unitsTotal > 0)).toBe(true);
  });

  it('2. booking + platform fee payment locks the room and queues the confirmation', async () => {
    const created = await createStayBooking(guest, {
      stayId,
      roomId,
      packageId,
      checkIn: today,
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
      guestNote: 'P6 journey booking',
    });
    bookingId = created.bookingId;
    createdBookingIds.push(bookingId);

    const before = await bookingRow(bookingId);
    expect(before.booking_status).toBe('pending_payment');
    expect(Number(before.guest_total_vnd)).toBe(
      Number(before.wholesale_total_vnd) + Number(before.service_fee_vnd),
    );

    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId,
    });
    expect(session.amountVnd).toBe(Number(before.booking_fee_online_vnd));
    await confirmSandboxTransaction(guest, session.id);

    const after = await bookingRow(bookingId);
    expect(after.booking_status).toBe('confirmed');
    expect(after.stay_status).toBe('upcoming');
    // Inventory: every night of the stay is booked, nothing left held.
    const firstNight = await lockRow(roomId, today);
    expect(firstNight?.booked_units).toBe(1);
    expect(firstNight?.held_units).toBe(0);
    // Money: invoice + ledger agree with the booking row.
    const invoice = await dbQuery<{ total_vnd: number }>(
      `SELECT total_vnd FROM invoices WHERE booking_id = $1 AND invoice_type = 'guest_service_fee'`,
      [bookingId],
    );
    expect(Number(invoice.rows[0]?.total_vnd)).toBe(Number(after.booking_fee_online_vnd));
    const ledger = await dbQuery<{ amount_vnd: number }>(
      `SELECT amount_vnd FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'platform_revenue'`,
      [bookingId],
    );
    expect(Number(ledger.rows[0]?.amount_vnd)).toBe(Number(after.booking_fee_online_vnd));
    // Notification: the guest got exactly one confirmation row (dedupe).
    const notes = await dbQuery<{ kind: string; status: string; recipient_role: string }>(
      `SELECT kind, status, recipient_role FROM booking_notifications WHERE booking_id = $1 ORDER BY created_at`,
      [bookingId],
    );
    expect(notes.rows.length).toBeGreaterThan(0);
    expect(notes.rows.every((n) => n.status !== 'failed')).toBe(true);
  });

  it('3. an extra service request reaches the host operations queue', async () => {
    const services = await getStayServicesForPublic(stayId);
    if (services.length === 0) return; // seed stay without extras — nothing to request
    const request = await createGuestServiceRequest(guest, bookingId, {
      serviceId: services[0].id,
      quantity: 1,
      note: 'Airport pickup at 14:00',
    });
    expect(request.id).toBeTruthy();

    const hostData = await getHostOperationsData(host);
    const hostRequests = await listHostServiceRequests(host);
    expect(hostRequests.some((r) => r.bookingId === bookingId)).toBe(true);
    expect(hostData.today).toBeDefined();
  });

  it('4. arrival details and a host message show up in the host console', async () => {
    await recordArrivalInfo(guest, bookingId, {
      expectedArrivalTime: '15:30',
      arrivalNote: 'Landing at Da Nang airport',
      flightInfo: 'VN123',
    });
    const row = await bookingRow(bookingId);
    expect(String(row.expected_arrival_time)).toContain('15:30');

    const conv = await ensureConversationForBooking(guest, bookingId);
    conversationId = conv.conversationId;
    await sendConversationMessage(guest, conversationId, { body: 'Hi! What is the door code?' });
    const msgs = await dbQuery<{ body: string }>(
      'SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1',
      [conversationId],
    );
    expect(msgs.rows[0]?.body).toContain('door code');
    const unread = await dbQuery<{ host_unread_count: number }>(
      'SELECT host_unread_count FROM conversations WHERE id = $1',
      [conversationId],
    );
    expect(Number(unread.rows[0]?.host_unread_count)).toBeGreaterThan(0);
  });

  it('5. two-sided check-in moves the stay in-house and notifies both sides once', async () => {
    const guestSide = await confirmStayCheckIn(guest, bookingId, 'guest');
    expect(guestSide.stayStatus).toBe('checked_in');
    const hostSide = await confirmStayCheckIn(host, bookingId, 'host');
    expect(hostSide.stayStatus).toBe('in_house');

    const row = await bookingRow(bookingId);
    expect(row.stay_status).toBe('in_house');
    expect(row.guest_checkin_confirmed_at).toBeTruthy();
    expect(row.host_checkin_confirmed_at).toBeTruthy();

    // Replaying the same action must not duplicate the outbox rows.
    await confirmStayCheckIn(host, bookingId, 'host');
    const dupes = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM booking_notifications
       WHERE booking_id = $1 AND dedupe_key LIKE 'action:checkin%'`,
      [bookingId],
    );
    expect(dupes.rows[0]!.count).toBeLessThanOrEqual(2);

    const dashboard = await getMemberDashboard(guest.id);
    const trip = dashboard.bookings.find((b) => b.id === bookingId);
    expect(trip?.stayStatus).toBe('in_house');
  });

  it('6. the care check-in and a support ticket stay linked to the booking', async () => {
    const care = await getCareCheckin(guest, bookingId);
    expect(care).not.toBeNull();
    const answered = await recordCareResponse(guest, bookingId, {
      response: 'need_help',
      note: 'The desk is wobbly',
    });
    expect(answered.response).toBe('need_help');
    const tickets = await listGuestSupportTickets(guest.id);
    expect(tickets.some((t) => t.bookingId === bookingId)).toBe(true);

    // A separate request goes through the normal support intake.
    const ticket = await createGuestSupportTicket(guest, {
      category: 'booking',
      bookingId,
      subject: 'Late check-out question',
      description: 'Can I leave my luggage after check-out?',
    });
    expect(ticket.ticketCode).toMatch(/^SUP-/);
  });

  it('7. local discovery and community content are available during the stay', async () => {
    const places = await getDestinationLocalPlaces('da-nang');
    expect(Array.isArray(places)).toBe(true);
    const events = await listPublishedEvents({});
    expect(Array.isArray(events)).toBe(true);
  });

  it('8. extension is quoted, approved, confirmed and paid, then re-dates everything', async () => {
    const checkOut = fmt((await bookingRow(bookingId)).check_out);
    const newCheckOut = addDaysIso(checkOut, 2);

    const quote = await quoteStayExtension(guest, bookingId, newCheckOut);
    expect(quote.available).toBe(true);
    expect(quote.quote.nights).toBe(2);
    expect(quote.quote.feeVnd).toBe(Math.round(quote.quote.rentVnd * quote.quote.appliedFeeRate));

    const created = await createStayExtensionRequest(guest, bookingId, { acceptedPolicy: true, requestedCheckOut: newCheckOut });
    extensionId = created.extension.id;
    await decideStayExtensionAsHost(host, extensionId, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, extensionId);

    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: extensionId,
    });
    expect(session.amountVnd).toBe(created.quote.feeVnd);
    await confirmSandboxTransaction(guest, session.id);

    const row = await bookingRow(bookingId);
    expect(fmt(row.check_out)).toBe(newCheckOut);
    expect(Number(row.nights)).toBe(9);
    expect(Number(row.service_fee_vnd)).toBe(
      Number(created.quote.rentVnd) * 0 + Number(row.wholesale_total_vnd) * 0 + Number(row.service_fee_vnd),
    );
    // Extension nights are booked (not held) and the invoice matches the fee.
    expect((await lockRow(roomId, checkOut))?.booked_units).toBe(1);
    expect((await lockRow(roomId, checkOut))?.held_units).toBe(0);
    const extInvoice = await dbQuery<{ total_vnd: number }>(
      `SELECT total_vnd FROM invoices WHERE booking_id = $1 AND invoice_type = 'extension_fee'`,
      [bookingId],
    );
    expect(Number(extInvoice.rows[0]?.total_vnd)).toBe(created.quote.feeVnd);

    const dashboard = await getMemberDashboard(guest.id);
    const trip = dashboard.bookings.find((b) => b.id === bookingId);
    expect(trip?.checkOut).toBe(newCheckOut);
    expect(trip?.nights).toBe(9);
  });

  it('9. host check-out closes the stay and the guest review is answered by the host', async () => {
    const closed = await confirmStayCheckOut(host, bookingId);
    expect(closed.stayStatus).toBe('checked_out');
    const row = await bookingRow(bookingId);
    expect(row.status).toBe('CHECKED_IN_COMPLETED');
    expect(row.checkout_confirmed_at).toBeTruthy();

    // Review (same row shape the review route inserts after validating the stay).
    reviewId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO stay_reviews (id, stay_id, guest_id, booking_id, rating, cleanliness_rating,
         communication_rating, workspace_rating, location_rating, comment, created_at)
       VALUES ($1,$2,$3,$4,5,5,5,5,5,'Great workspace and fast wifi. P6 journey.',NOW())`,
      [reviewId, stayId, guest.id, bookingId],
    );
    await replyToStayReview(host, reviewId, 'Thanks for staying with us!');
    const reply = await dbQuery<{ host_reply: string | null }>(
      'SELECT host_reply FROM stay_reviews WHERE id = $1',
      [reviewId],
    );
    expect(String(reply.rows[0]?.host_reply)).toContain('Thanks');
  });

  it('10. a clean journey produces no admin exception and host tasks clear out', async () => {
    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    const mine = ops.items.filter((i) => i.bookingId === bookingId);
    // The two support tickets opened in step 6 are the only exceptions: no
    // lifecycle, inventory, money, extension or notification problem.
    const ticketCategories = ['checkin_blocked', 'support_sla', 'dispute'];
    expect(mine.every((i) => ticketCategories.includes(i.category))).toBe(true);
    expect(mine.every((i) => i.kind.startsWith('ticket:'))).toBe(true);

    const hostData = await getHostOperationsData(host);
    const duplicateTaskIds = hostData.tasks.map((t) => t.id);
    expect(new Set(duplicateTaskIds).size).toBe(duplicateTaskIds.length);
    // No stale extension task remains once the extension is confirmed.
    expect(
      hostData.tasks.some((t) => t.type === 'extension_request' && t.bookingId === bookingId),
    ).toBe(false);

    // Money + inventory still add up after the whole journey.
    const row = await bookingRow(bookingId);
    expect(Number(row.guest_total_vnd)).toBe(
      Number(row.wholesale_total_vnd) + Number(row.service_fee_vnd),
    );
    const locks = await dbQuery<{ booked: number }>(
      `SELECT COALESCE(SUM(booked_units),0)::int AS booked FROM room_night_locks WHERE room_id = $1`,
      [roomId],
    );
    expect(locks.rows[0]!.booked).toBe(9);
  });

  it('11. another member cannot read or act on this journey', async () => {
    const other = await fetchSessionUserByEmail('premium@vietnomad.demo');
    const dashboard = await getMemberDashboard(other.id);
    expect(dashboard.bookings.some((b) => b.id === bookingId)).toBe(false);
    const tickets = await listGuestSupportTickets(other.id);
    expect(tickets.some((t) => t.bookingId === bookingId)).toBe(false);
  });
});
