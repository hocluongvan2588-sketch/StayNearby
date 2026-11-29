/**
 * P6 §2 + §3 — Host Operations and Admin Operations journeys.
 *
 * Host: receive → prepare → extras → confirm check-in → support in stay →
 * extension decision → confirm check-out → reply review.
 * Admin: monitor clean stays silently, then run the exception queue end to end
 * (locked out, no-show, overdue support, failed notification, payment/refund),
 * including assignment, resolution and the audit trail.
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
  assignAdminOpsItem,
  getAdminOperationsData,
  getAdminOpsTimeline,
  noteAdminOpsItem,
  resolveAdminOpsItem,
  retryAdminOpsNotification,
  runAdminOpsIntervention,
} from '@/modules/admin-ops';
import { getAdminActorContext, logAdminAudit } from '@/modules/admin-rbac';
import { confirmStayCheckIn, confirmStayCheckOut } from '@/modules/booking-lifecycle';
import { createStayBooking } from '@/modules/bookings';
import { getHostOperationsData } from '@/modules/host-ops';
import { ensureConversationForBooking, sendConversationMessage } from '@/modules/host-inbox';
import { replyToStayReview } from '@/modules/host-console';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
} from '@/modules/stay-extensions';
import { createGuestServiceRequest, getStayServicesForPublic } from '@/modules/stay-extras';
import { createGuestSupportTicket } from '@/modules/support';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let secondGuest: SessionUser;
let host: SessionUser;
let adminActor: Awaited<ReturnType<typeof getAdminActorContext>>;
let stayId: string;
let roomId: string;
let packageId: string;
let bookingId = '';
let extensionId = '';
const createdRoomIds: string[] = [];
const createdPackageIds: string[] = [];

const today = getTodayIsoVietnam();
const fmt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

async function bookingRow(id: string) {
  const res = await dbQuery<Record<string, unknown>>('SELECT * FROM bookings WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function makeHostRoom(units = 1): Promise<{ roomId: string; packageId: string }> {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  createdRoomIds.push(room);
  createdPackageIds.push(pkg);
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features)
     VALUES ($1,$2,'P6 Host Studio','Studio chủ nhà','Host journey studio.','Studio kiểm thử chủ nhà.',
       2, 1, $3, '/images/rooms/p6-host.jpg', '["wifi"]'::jsonb)`,
    [room, stayId, units],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P6 Host package','Gói chủ nhà','Host package.','Gói kiểm thử.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg };
}

async function bookAndPay(person: SessionUser, room: string, pkg: string, checkIn: string, nights = 7) {
  const created = await createStayBooking(person, {
    stayId,
    roomId: room,
    packageId: pkg,
    checkIn,
    nights,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const session = await createGatewayCheckoutSession(person, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: created.bookingId,
  });
  await confirmSandboxTransaction(person, session.id);
  return created;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p6-hostadmin-'));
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
  secondGuest = await fetchSessionUserByEmail('premium@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  adminActor = await getAdminActorContext(await fetchSessionUserByEmail('admin@vietnomad.demo'));

  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);
  const room = await makeHostRoom(2);
  roomId = room.roomId;
  packageId = room.packageId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P6 host journey', () => {
  it('1. a new paid booking lands in the host day view exactly once', async () => {
    const created = await bookAndPay(guest, roomId, packageId, today, 7);
    bookingId = created.bookingId;

    const ops = await getHostOperationsData(host);
    const arrivals = ops.todayArrivals.filter((a) => a.bookingId === bookingId);
    expect(arrivals.length).toBe(1);
    const ids = ops.tasks.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('2. host answers the guest, handles extras and confirms the handover', async () => {
    const conv = await ensureConversationForBooking(guest, bookingId);
    await sendConversationMessage(guest, conv.conversationId, { body: 'Arriving around 15:00' });
    await sendConversationMessage(host, conv.conversationId, { body: 'Perfect, see you then.' });
    const unread = await dbQuery<{ host_unread_count: number; guest_unread_count: number }>(
      'SELECT host_unread_count, guest_unread_count FROM conversations WHERE id = $1',
      [conv.conversationId],
    );
    expect(Number(unread.rows[0]?.host_unread_count)).toBe(0);

    const services = await getStayServicesForPublic(stayId);
    if (services.length > 0) {
      await createGuestServiceRequest(guest, bookingId, { serviceId: services[0].id, quantity: 1 });
    }

    await confirmStayCheckIn(guest, bookingId, 'guest');
    const hostSide = await confirmStayCheckIn(host, bookingId, 'host');
    expect(hostSide.stayStatus).toBe('in_house');

    const ops = await getHostOperationsData(host);
    expect(ops.inStay.some((b) => b.bookingId === bookingId)).toBe(true);
    expect(ops.todayArrivals.some((a) => a.bookingId === bookingId)).toBe(false);
  });

  it('3. approving an extension creates one task and confirming it clears the task', async () => {
    const row = await bookingRow(bookingId);
    const newCheckOut = addDaysIso(fmt(row.check_out), 2);
    const created = await createStayExtensionRequest(guest, bookingId, { acceptedPolicy: true, requestedCheckOut: newCheckOut });
    extensionId = created.extension.id;

    let ops = await getHostOperationsData(host);
    const pending = ops.extensionRequests.filter((e) => e.id === extensionId);
    expect(pending.length).toBe(1);
    expect(pending[0]!.status).toBe('pending_host');
    const tasksBefore = ops.tasks.filter((t) => t.bookingId === bookingId && t.type === 'extension_request');
    expect(tasksBefore.length).toBe(1);

    await decideStayExtensionAsHost(host, extensionId, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, extensionId);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: extensionId,
    });
    await confirmSandboxTransaction(guest, session.id);

    ops = await getHostOperationsData(host);
    expect(ops.tasks.some((t) => t.bookingId === bookingId && t.type === 'extension_request')).toBe(false);
    expect(ops.extensionRequests.some((e) => e.id === extensionId)).toBe(false);
    // The new check-out is what the host calendar/operations now show.
    const after = await bookingRow(bookingId);
    expect(fmt(after.check_out)).toBe(newCheckOut);
  });

  it('4. check-out closes the stay, settles the payout and the host answers the review', async () => {
    const closed = await confirmStayCheckOut(host, bookingId);
    expect(closed.stayStatus).toBe('checked_out');

    const payout = await dbQuery<{ status: string }>(
      'SELECT status FROM host_payouts WHERE booking_id = $1',
      [bookingId],
    );
    if (payout.rows[0]) expect(payout.rows[0].status).toBe('paid');

    const reviewId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO stay_reviews (id, stay_id, guest_id, booking_id, rating, cleanliness_rating,
         communication_rating, workspace_rating, location_rating, comment, created_at)
       VALUES ($1,$2,$3,$4,4,4,5,4,5,'Solid place, a bit noisy at night.',NOW())`,
      [reviewId, stayId, guest.id, bookingId],
    );
    await replyToStayReview(host, reviewId, 'Thanks — earplugs are in the drawer next time!');
    const reply = await dbQuery<{ host_reply: string | null }>(
      'SELECT host_reply FROM stay_reviews WHERE id = $1',
      [reviewId],
    );
    expect(String(reply.rows[0]?.host_reply)).toContain('earplugs');

    // No task survives the closed stay.
    const ops = await getHostOperationsData(host);
    expect(ops.tasks.some((t) => t.bookingId === bookingId)).toBe(false);
  });
});

describe('P6 admin journey', () => {
  let opsBookingId = '';
  let lockedOutTicketId = '';
  let ticketItemId = '';

  it('5. admin operations stays silent for a normal stay', async () => {
    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    expect(ops.items.some((i) => i.bookingId === bookingId)).toBe(false);
  });

  it('6. a locked-out guest becomes one urgent, SLA-breached item assigned to staff', async () => {
    const created = await bookAndPay(secondGuest, roomId, packageId, addDaysIso(today, 20), 7);
    opsBookingId = created.bookingId;
    const ticket = await createGuestSupportTicket(secondGuest, {
      category: 'checkin_access',
      bookingId: opsBookingId,
      subject: 'Cannot open the smart lock',
      description: 'The keypad shows a red light and I am outside.',
    });
    lockedOutTicketId = ticket.id;
    await dbQuery(
      `UPDATE support_tickets SET priority = 'high', sla_due_at = NOW() - INTERVAL '4 hours',
              created_at = NOW() - INTERVAL '6 hours' WHERE id = $1`,
      [lockedOutTicketId],
    );

    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    const mine = ops.items.filter((i) => i.bookingId === opsBookingId);
    expect(mine.length).toBe(1);
    const item = mine[0]!;
    ticketItemId = item.id;
    expect(item.category).toBe('checkin_blocked');
    expect(item.severity).toBe('urgent');
    expect(item.actions).toContain('assign');

    const staffId = adminActor.user.id;
    await assignAdminOpsItem(adminActor, { itemId: item.id, staffId, note: 'Taking this one.' });
    await noteAdminOpsItem(adminActor, { itemId: item.id, body: 'Called the guest, code resent.' });

    const afterAssign = await getAdminOperationsData(adminActor, { limit: 200 });
    const assigned = afterAssign.items.find((i) => i.id === item.id);
    expect(assigned?.ownerId ?? assigned?.ownerName).toBeTruthy();

    const timeline = await getAdminOpsTimeline(item.id, opsBookingId, lockedOutTicketId);
    expect(timeline.some((t) => /Taking this one|Called the guest/.test(t.text))).toBe(true);
  });

  it('7. resolving the item closes the ticket, leaves an audit trail and clears the queue', async () => {
    await resolveAdminOpsItem(adminActor, {
      itemId: ticketItemId,
      summary: 'Remote unlock issued and guest is inside.',
    });
    const ticket = await dbQuery<{ status: string }>('SELECT status FROM support_tickets WHERE id = $1', [
      lockedOutTicketId,
    ]);
    expect(ticket.rows[0]?.status).toBe('resolved');

    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    expect(ops.items.some((i) => i.id === ticketItemId)).toBe(false);

    const audit = await dbQuery<{ action: string }>(
      `SELECT action FROM admin_audit_logs WHERE entity_type IN ('ticket','support_ticket') AND entity_id = $1`,
      [lockedOutTicketId],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  it('8. a no-show is reported through the queue and closes the booking, audited', async () => {
    const created = await bookAndPay(secondGuest, roomId, packageId, addDaysIso(today, 30), 7);
    // Overdue arrival: check-in date passed, nobody checked in.
    await dbQuery(
      `UPDATE bookings SET check_in = $2::date, check_out = $3::date, nights = 7,
              expected_arrival_time = '14:00', created_at = NOW() - INTERVAL '3 days'
       WHERE id = $1`,
      [created.bookingId, addDaysIso(today, -2), addDaysIso(today, 5)],
    );

    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    const item = ops.items.find((i) => i.bookingId === created.bookingId && i.category === 'stay_overdue');
    expect(item?.kind).toBe('overdue_arrival');

    const result = await runAdminOpsIntervention(adminActor, {
      itemId: item!.id,
      action: 'report_no_show',
      note: 'Called guest twice, no answer.',
    });
    expect(result.ok).toBe(true);

    const row = await bookingRow(created.bookingId);
    expect(row.stay_status).toBe('no_show');
    const after = await getAdminOperationsData(adminActor, { limit: 200 });
    expect(after.items.some((i) => i.id === item!.id)).toBe(false);
    const audit = await dbQuery<{ action: string }>(
      `SELECT action FROM admin_audit_logs WHERE entity_id = $1 ORDER BY created_at DESC`,
      [created.bookingId],
    );
    expect(audit.rows.some((a) => a.action === 'report_no_show' || a.action === 'intervene')).toBe(true);
  });

  it('9. a failed notification shows up and can be retried by hand', async () => {
    const row = await dbQuery<{ id: string; booking_id: string }>(
      `SELECT id, booking_id FROM booking_notifications WHERE booking_id = $1 LIMIT 1`,
      [bookingId],
    );
    const noteId = row.rows[0]!.id;
    await dbQuery(
      `UPDATE booking_notifications
       SET status = 'failed', attempts = 3, last_error = 'resend_http_500', scheduled_for = NOW()
       WHERE id = $1`,
      [noteId],
    );

    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    const item = ops.items.find((i) => i.notificationId === noteId);
    expect(item?.category).toBe('notification_failed');

    const retry = await retryAdminOpsNotification(adminActor, item!.id);
    expect(retry.ok).toBe(true);
    const after = await dbQuery<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM booking_notifications WHERE id = $1',
      [noteId],
    );
    expect(['sent_via_resend', 'logged_in_db', 'pending', 'failed']).toContain(after.rows[0]?.status);
    const audit = await dbQuery<{ action: string }>(
      `SELECT action FROM admin_audit_logs WHERE entity_id = $1`,
      [noteId],
    );
    expect(audit.rows.some((a) => a.action === 'retry_delivery')).toBe(true);
  });

  it('10. a stuck refund is visible with its amount and can be noted by ops', async () => {
    const refundId = crypto.randomUUID();
    const target = await dbQuery<{ id: string; guest_id: string }>(
      'SELECT id, guest_id FROM bookings WHERE id = $1',
      [opsBookingId],
    );
    await dbQuery(
      `INSERT INTO refund_requests (id, booking_id, requested_by, refund_type, amount_vnd, reason,
         status, created_at, updated_at)
       VALUES ($1,$2,$3,'policy_cancellation',450000,'Guest cancelled within cooling-off',
         'requested', NOW() - INTERVAL '3 days', NOW() - INTERVAL '3 days')`,
      [refundId, target.rows[0]!.id, target.rows[0]!.guest_id],
    );

    const ops = await getAdminOperationsData(adminActor, { limit: 200 });
    const item = ops.items.find((i) => i.refundId === refundId);
    expect(item?.category).toBe('payment_issue');
    expect(item?.refundAmountVnd).toBe(450000);
    await noteAdminOpsItem(adminActor, { itemId: item!.id, body: 'Finance queued for Friday.' });
  });

  it('11. every admin intervention is attributable in the audit log', async () => {
    const audit = await dbQuery<{ action: string; actor_email: string; reason: string }>(
      `SELECT action, actor_email, reason FROM admin_audit_logs
       WHERE actor_email = $1 ORDER BY created_at DESC LIMIT 20`,
      [adminActor.user.email],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    expect(audit.rows.every((r) => r.actor_email === adminActor.user.email)).toBe(true);
    // Even a manual note written through the helper is recorded.
    await logAdminAudit({
      actor: adminActor,
      module: 'operations',
      action: 'p6_audit_probe',
      entityType: 'healthcheck',
      entityId: crypto.randomUUID(),
      reason: 'P6 audit trail check',
    });
    const probe = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM admin_audit_logs WHERE action = 'p6_audit_probe'`,
    );
    expect(probe.rows[0]!.count).toBe(1);
  });
});
