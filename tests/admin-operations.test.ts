import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { SEED_IDS } from '@/lib/db/seed-data';
import { getAdminActorContext } from '@/modules/admin-rbac';
import {
  assignAdminOpsItem,
  getAdminOperationsData,
  getAdminOpsItem,
  getAdminOpsTimeline,
  noteAdminOpsItem,
  resolveAdminOpsItem,
  retryAdminOpsNotification,
  runAdminOpsIntervention,
} from '@/modules/admin-ops';

let tempDir: string;
let adminActor: Awaited<ReturnType<typeof getAdminActorContext>>;
let seedBookingId: string;
let seedRoomId: string;
let seedPackageId: string;
let seedStayId: string;
let seedGuestId: string;
let hostUserId: string;

const createdBookingCodes: string[] = [];
const createdTicketIds: string[] = [];
const createdReportIds: string[] = [];
const createdNotificationIds: string[] = [];
const createdServiceRequestIds: string[] = [];

async function fetchSessionUser(userId: string): Promise<SessionUser> {
  const res = await dbQuery(
    `SELECT id, email, full_name, role, nationality, membership_tier, membership_expires_at,
            reward_credit_vnd, vat_tax_id, preferred_locale, preferred_currency, phone
     FROM users WHERE id = $1`,
    [userId],
  );
  const u = res.rows[0]!;
  return {
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.full_name),
    role: u.role as SessionUser['role'],
    nationality: String(u.nationality),
    membershipTier: u.membership_tier as SessionUser['membershipTier'],
    membershipExpiresAt: u.membership_expires_at ? String(u.membership_expires_at) : null,
    rewardCreditVnd: Number(u.reward_credit_vnd),
    vatTaxId: u.vat_tax_id ? String(u.vat_tax_id) : null,
    preferredLocale: u.preferred_locale === 'vi' ? 'vi' : 'en',
    preferredCurrency: 'USD',
    phone: u.phone ? String(u.phone) : null,
  };
}

interface BookingInput {
  checkIn: string;
  checkOut: string;
  stayStatus?: string;
  status?: string;
  guestConfirmed?: boolean;
  hostConfirmed?: boolean;
  checkoutConfirmed?: boolean;
  noShow?: boolean;
}

async function makeBooking(input: BookingInput): Promise<{ id: string; code: string }> {
  const id = crypto.randomUUID();
  const code = `OPS-T${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  createdBookingCodes.push(code);
  const nights = Math.max(
    7,
    Math.round(
      (new Date(`${input.checkOut}T00:00:00Z`).getTime() - new Date(`${input.checkIn}T00:00:00Z`).getTime()) /
        86_400_000,
    ),
  );
  await dbQuery('DROP TABLE IF EXISTS _ops_fixture');
  await dbQuery('CREATE TEMP TABLE _ops_fixture AS SELECT * FROM bookings WHERE id = $1', [seedBookingId]);
  await dbQuery(
    `UPDATE _ops_fixture
     SET id = $1, booking_code = $2, check_in = $3::date, check_out = $4::date, nights = $5,
         status = $6, booking_status = 'confirmed', stay_status = $7,
         guest_checkin_confirmed_at = CASE WHEN $8 THEN NOW() - INTERVAL '3 days' ELSE NULL END,
         host_checkin_confirmed_at = CASE WHEN $9 THEN NOW() - INTERVAL '3 days' ELSE NULL END,
         checkout_confirmed_at = CASE WHEN $10 THEN NOW() ELSE NULL END,
         no_show_reported_at = CASE WHEN $11 THEN NOW() ELSE NULL END,
         created_at = NOW() - INTERVAL '10 days'`,
    [
      id,
      code,
      input.checkIn,
      input.checkOut,
      nights,
      input.status ?? ((input.stayStatus ?? 'upcoming') === 'checked_out' ? 'CHECKED_IN_COMPLETED' : 'RESERVED_LOCKED'),
      input.stayStatus ?? 'upcoming',
      Boolean(input.guestConfirmed),
      Boolean(input.hostConfirmed),
      Boolean(input.checkoutConfirmed),
      Boolean(input.noShow),
    ],
  );
  await dbQuery('INSERT INTO bookings SELECT * FROM _ops_fixture');
  await dbQuery('DROP TABLE _ops_fixture');
  return { id, code };
}

async function makeTicket(input: {
  category: string;
  priority?: string;
  subject: string;
  bookingId?: string | null;
  slaDueAt?: string | null;
  status?: string;
}): Promise<string> {
  const id = crypto.randomUUID();
  createdTicketIds.push(id);
  await dbQuery(
    `INSERT INTO support_tickets (
       id, ticket_code, category, priority, status, booking_id, stay_id, host_id, guest_id,
       sla_due_at, subject, description, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11,$12,NOW() - INTERVAL '2 days',NOW())`,
    [
      id,
      `SUP-T-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      input.category,
      input.priority ?? 'medium',
      input.status ?? 'open',
      input.bookingId ?? null,
      seedStayId,
      hostUserId,
      seedGuestId,
      input.slaDueAt ?? null,
      input.subject,
      `${input.subject} details`,
    ],
  );
  return id;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-adminops-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();

  const adminUser = await fetchSessionUser(SEED_IDS.users.admin);
  adminActor = await getAdminActorContext(adminUser);

  const seed = await dbQuery<{
    id: string;
    room_id: string;
    package_id: string;
    stay_id: string;
    guest_id: string;
    host_id: string;
  }>(
    `SELECT b.id, b.room_id, b.package_id, b.stay_id, b.guest_id, s.host_id
     FROM bookings b JOIN stays s ON s.id = b.stay_id
     ORDER BY b.created_at ASC LIMIT 1`,
  );
  seedBookingId = String(seed.rows[0]!.id);
  seedRoomId = String(seed.rows[0]!.room_id);
  seedPackageId = String(seed.rows[0]!.package_id);
  seedStayId = String(seed.rows[0]!.stay_id);
  seedGuestId = String(seed.rows[0]!.guest_id);
  hostUserId = String(seed.rows[0]!.host_id);
  void seedRoomId;
  void seedPackageId;
});

afterAll(async () => {
  await dbQuery('DELETE FROM support_ticket_messages WHERE ticket_id = ANY($1::uuid[])', [createdTicketIds]);
  await dbQuery('DELETE FROM support_tickets WHERE id = ANY($1::uuid[])', [createdTicketIds]);
  await dbQuery('DELETE FROM safety_reports WHERE id = ANY($1::uuid[])', [createdReportIds]);
  await dbQuery('DELETE FROM booking_notifications WHERE id = ANY($1::uuid[])', [createdNotificationIds]);
  await dbQuery('DELETE FROM service_requests WHERE id = ANY($1::uuid[])', [createdServiceRequestIds]);
  await dbQuery('DELETE FROM admin_tasks WHERE entity_id IN (SELECT id::text FROM bookings WHERE booking_code = ANY($1::text[]))', [
    createdBookingCodes,
  ]);
  await dbQuery('DELETE FROM bookings WHERE booking_code = ANY($1::text[])', [createdBookingCodes]);
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Admin operations: exception queue', () => {
  it('turns an access ticket into one urgent, SLA-breached check-in exception', async () => {
    const booking = await makeBooking({ checkIn: getTodayIsoVietnam(), checkOut: addDaysIso(getTodayIsoVietnam(), 9) });
    const ticketId = await makeTicket({
      category: 'checkin_access',
      priority: 'high',
      subject: 'Guest locked out at the gate',
      bookingId: booking.id,
      slaDueAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    });
    const data = await getAdminOperationsData(adminActor);
    const matches = data.items.filter((i) => i.ticketId === ticketId);
    expect(matches).toHaveLength(1);
    const item = matches[0]!;
    expect(item.category).toBe('checkin_blocked');
    expect(item.severity).toBe('urgent');
    expect(item.slaBreached).toBe(true);
    expect(item.overdue).toBe(true);
    expect(item.bookingCode).toBe(booking.code);
    expect(item.actions).toContain('resolve_ticket');
    expect(data.summary.slaBreaches).toBeGreaterThanOrEqual(1);
  });

  it('maps ticket categories to distinct queues without duplicating rows', async () => {
    const refundTicket = await makeTicket({ category: 'payment_refund', priority: 'medium', subject: 'Refund not received' });
    const complaint = await makeTicket({ category: 'booking_issue', priority: 'low', subject: 'Room looked different' });
    const data = await getAdminOperationsData(adminActor);
    const refundItem = data.items.find((i) => i.ticketId === refundTicket)!;
    const complaintItem = data.items.find((i) => i.ticketId === complaint)!;
    expect(refundItem.category).toBe('payment_issue');
    expect(refundItem.severity).toBe('medium');
    expect(complaintItem.category).toBe('dispute');
    expect(data.items.filter((i) => i.ticketId === refundTicket)).toHaveLength(1);
  });

  it('flags an arrival that never happened and closes it when the no-show is recorded', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -2),
      checkOut: addDaysIso(getTodayIsoVietnam(), 8),
    });
    let data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.bookingId === booking.id)!;
    expect(item.category).toBe('stay_overdue');
    expect(item.kind).toBe('overdue_arrival');
    expect(item.severity).toBe('urgent');
    expect(item.actions).toContain('report_no_show');

    await runAdminOpsIntervention(adminActor, {
      itemId: item.id,
      action: 'report_no_show',
      note: 'Guest never arrived, no contact for 48h',
    });
    data = await getAdminOperationsData(adminActor);
    expect(data.items.some((i) => i.bookingId === booking.id)).toBe(false);
    const row = await dbQuery<{ stay_status: string }>('SELECT stay_status FROM bookings WHERE id = $1', [booking.id]);
    expect(row.rows[0]!.stay_status).toBe('no_show');
  });

  it('closes an overdue check-out through the booking lifecycle', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -10),
      checkOut: addDaysIso(getTodayIsoVietnam(), -2),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: true,
    });
    let data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.bookingId === booking.id)!;
    expect(item.kind).toBe('overdue_checkout');
    expect(item.actions).toContain('confirm_checkout');

    await runAdminOpsIntervention(adminActor, { itemId: item.id, action: 'confirm_checkout' });
    data = await getAdminOperationsData(adminActor);
    expect(data.items.some((i) => i.bookingId === booking.id)).toBe(false);
    const row = await dbQuery<{ stay_status: string; checkout_confirmed_at: string | null }>(
      'SELECT stay_status, checkout_confirmed_at FROM bookings WHERE id = $1',
      [booking.id],
    );
    expect(row.rows[0]!.stay_status).toBe('checked_out');
    expect(row.rows[0]!.checkout_confirmed_at).toBeTruthy();
  });

  it('raises the host when the property is not ready for tomorrow, and clears it after confirmation', async () => {
    const tomorrow = addDaysIso(getTodayIsoVietnam(), 1);
    const booking = await makeBooking({ checkIn: tomorrow, checkOut: addDaysIso(tomorrow, 7) });
    let data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.bookingId === booking.id)!;
    expect(item.category).toBe('host_unresponsive');
    // The seeded conversation adds "host left the guest on read" as the reason.
    expect(['room_not_ready', 'host_unanswered']).toContain(item.kind);
    expect(item.severity).toBe('high');

    await dbQuery('UPDATE bookings SET host_checkin_confirmed_at = NOW() WHERE id = $1', [booking.id]);
    data = await getAdminOperationsData(adminActor);
    expect(data.items.some((i) => i.bookingId === booking.id)).toBe(false);
  });

  it('keeps a Vietnam-tomorrow arrival in the queue late in the UTC day', async () => {
    // 20:00 UTC is 03:00 the next day in Vietnam, so the arrival the ops team
    // is preparing for sits two UTC days ahead of `now`. The window used to be
    // cut at `now + 24h` in UTC, which dropped exactly those items during
    // 00:00-07:00 Vietnam time — the hours the queue is read for the day ahead.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T20:00:00.000Z'));
    try {
      expect(getTodayIsoVietnam()).toBe('2026-12-05');
      const arrival = addDaysIso(getTodayIsoVietnam(), 1);
      expect(arrival).toBe('2026-12-06');
      const booking = await makeBooking({ checkIn: arrival, checkOut: addDaysIso(arrival, 7) });
      const data = await getAdminOperationsData(adminActor);
      const item = data.items.find((i) => i.bookingId === booking.id);
      expect(item?.category).toBe('host_unresponsive');
      expect(item?.severity).toBe('high');
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for verification when only one side confirmed the stay', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -2),
      checkOut: addDaysIso(getTodayIsoVietnam(), 5),
      stayStatus: 'checked_in',
      guestConfirmed: true,
    });
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.bookingId === booking.id)!;
    expect(item.category).toBe('stay_verification');
    expect(item.kind).toBe('host_side_missing');
  });

  it('surfaces an extra service that missed its 24h window', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -1),
      checkOut: addDaysIso(getTodayIsoVietnam(), 8),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: true,
    });
    const service = await dbQuery<{ id: string }>('SELECT id FROM stay_services WHERE stay_id = $1 LIMIT 1', [seedStayId]);
    if (!service.rows[0]) {
      const catalog = await dbQuery<{ id: string }>("SELECT id FROM service_catalog WHERE key = 'airport_pickup'");
      await dbQuery(
        `INSERT INTO stay_services (id, stay_id, catalog_id, enabled, price_vnd, price_unit)
         VALUES ($1,$2,$3,TRUE,250000,'trip')`,
        [crypto.randomUUID(), seedStayId, String(catalog.rows[0]!.id)],
      );
    }
    const stayService = await dbQuery<{ id: string }>('SELECT id FROM stay_services WHERE stay_id = $1 LIMIT 1', [seedStayId]);
    const requestId = crypto.randomUUID();
    createdServiceRequestIds.push(requestId);
    await dbQuery(
      `INSERT INTO service_requests (id, booking_id, stay_service_id, source, status, snapshot, quantity, created_at, updated_at)
       VALUES ($1,$2,$3,'post_booking','pending',$4::jsonb,1, NOW() - INTERVAL '30 hours', NOW())`,
      [requestId, booking.id, String(stayService.rows[0]!.id), JSON.stringify({ nameEn: 'Airport pickup', nameVi: 'Đón sân bay' })],
    );
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.serviceRequestId === requestId)!;
    expect(item.category).toBe('service_issue');
    expect(item.kind).toBe('no_host_answer');
    expect(item.serviceNameEn).toBe('Airport pickup');
  });

  it('flags refunds, extensions, failed notifications and disputes from their own tables', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -3),
      checkOut: addDaysIso(getTodayIsoVietnam(), 4),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: true,
    });

    const refundId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO refund_requests (id, booking_id, refund_type, amount_vnd, reason, status, created_at, updated_at)
       VALUES ($1,$2,'dispute_settlement',500000,'Damaged desk','requested', NOW() - INTERVAL '30 hours', NOW())`,
      [refundId, booking.id],
    );

    const extensionId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO stay_extension_requests (id, booking_id, requested_check_out, status, quoted_total_vnd, created_at)
       VALUES ($1,$2,$3::date,'pending_host',1500000, NOW() - INTERVAL '30 hours')`,
      [extensionId, booking.id, addDaysIso(getTodayIsoVietnam(), 7)],
    );

    const notificationId = crypto.randomUUID();
    createdNotificationIds.push(notificationId);
    await dbQuery(
      `INSERT INTO booking_notifications (
         id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
         status, kind, dedupe_key, attempts, locale, scheduled_for, last_error, created_at, updated_at
       ) VALUES ($1,$2,'guest','email','guest@example.com','Your check-in guide',$3::jsonb,
                 'failed','checkin_day',$4,3,'en',NOW() - INTERVAL '2 hours','provider timeout',
                 NOW() - INTERVAL '5 hours', NOW())`,
      [notificationId, booking.id, JSON.stringify({}), `ops-test:${notificationId}`],
    );

    const reportId = crypto.randomUUID();
    createdReportIds.push(reportId);
    await dbQuery(
      `INSERT INTO safety_reports (id, report_type, severity, status, booking_id, summary, created_at)
       VALUES ($1,'dispute','high','open',$2,'Guest claims the room was not cleaned', NOW() - INTERVAL '3 hours')`,
      [reportId, booking.id],
    );

    const data = await getAdminOperationsData(adminActor);
    expect(data.items.find((i) => i.refundId === refundId)?.category).toBe('payment_issue');
    expect(data.items.find((i) => i.extensionId === extensionId)?.category).toBe('extension_issue');
    const notificationItem = data.items.find((i) => i.notificationId === notificationId)!;
    expect(notificationItem.category).toBe('notification_failed');
    expect(notificationItem.notificationAttempts).toBe(3);
    expect(notificationItem.actions).toContain('retry_notification');
    const reportItem = data.items.find((i) => i.safetyReportId === reportId)!;
    expect(reportItem.category).toBe('dispute');
    expect(reportItem.severity).toBe('urgent');
  });

  it('assigns, notes, resolves with audit and work log', async () => {
    const ticketId = await makeTicket({ category: 'other', priority: 'medium', subject: 'Guest asks for late check-out' });
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.ticketId === ticketId)!;
    expect(item.ownerId).toBeNull();

    await assignAdminOpsItem(adminActor, { itemId: item.id, staffId: adminActor.user.id, note: 'Taking this one' });
    let list = await getAdminOperationsData(adminActor);
    const assigned = list.items.find((i) => i.ticketId === ticketId)!;
    expect(assigned.ownerId).toBe(adminActor.user.id);
    expect(list.summary.mine).toBeGreaterThanOrEqual(1);

    const ticketRow = await dbQuery<{ assigned_staff_id: string }>(
      'SELECT assigned_staff_id FROM support_tickets WHERE id = $1',
      [ticketId],
    );
    expect(ticketRow.rows[0]!.assigned_staff_id).toBe(adminActor.user.id);

    await noteAdminOpsItem(adminActor, { itemId: item.id, body: 'Called the host, late check-out agreed.' });
    const timeline = await getAdminOpsTimeline(item.id, item.bookingId, ticketId);
    expect(timeline.some((entry) => entry.kind === 'note' && entry.text.includes('Late check-out'.toLowerCase()) === false)).toBe(true);
    expect(timeline.some((entry) => entry.text.includes('late check-out agreed'))).toBe(true);

    await resolveAdminOpsItem(adminActor, { itemId: item.id, summary: 'Host agreed to a 14:00 check-out.' });
    list = await getAdminOperationsData(adminActor);
    expect(list.items.some((i) => i.ticketId === ticketId)).toBe(false);
    const resolved = await dbQuery<{ status: string; resolution_summary: string }>(
      'SELECT status, resolution_summary FROM support_tickets WHERE id = $1',
      [ticketId],
    );
    expect(resolved.rows[0]!.status).toBe('resolved');
    expect(resolved.rows[0]!.resolution_summary).toContain('14:00');

    const audit = await dbQuery<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM admin_audit_logs
       WHERE actor_user_id = $1 AND entity_id IN ($2, $3)`,
      [adminActor.user.id, ticketId, item.bookingId ?? 'none'],
    );
    expect(Number(audit.rows[0]!.count)).toBeGreaterThanOrEqual(3);
  });

  it('retries a failed notification and clears the exception', async () => {
    const booking = await makeBooking({ checkIn: addDaysIso(getTodayIsoVietnam(), 20), checkOut: addDaysIso(getTodayIsoVietnam(), 30) });
    const notificationId = crypto.randomUUID();
    createdNotificationIds.push(notificationId);
    await dbQuery(
      `INSERT INTO booking_notifications (
         id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
         status, kind, dedupe_key, attempts, locale, scheduled_for, last_error, created_at, updated_at
       ) VALUES ($1,$2,'host','email','host@example.com','Guest arriving today',$3::jsonb,
                 'failed','reminder_24h',$4,3,'en',NOW(), 'smtp 550', NOW() - INTERVAL '1 hour', NOW())`,
      [notificationId, booking.id, JSON.stringify({}), `ops-retry:${notificationId}`],
    );
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.notificationId === notificationId)!;
    expect(item).toBeTruthy();
    const out = await retryAdminOpsNotification(adminActor, item.id);
    expect(out.outcome.length).toBeGreaterThan(0);
    const after = await dbQuery<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM booking_notifications WHERE id = $1',
      [notificationId],
    );
    // Without an email provider the outbox keeps the row pending with a fresh
    // attempt counter; with one it flips to sent/suppressed.
    expect(after.rows[0]!.attempts).toBeLessThanOrEqual(1);
    expect(['pending', 'sending', 'sent_via_resend', 'logged_in_db', 'suppressed', 'failed']).toContain(
      after.rows[0]!.status,
    );
    const audit = await dbQuery<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM admin_audit_logs
       WHERE actor_user_id = $1 AND action = 'retry_delivery' AND entity_id = $2`,
      [adminActor.user.id, notificationId],
    );
    expect(Number(audit.rows[0]!.count)).toBeGreaterThanOrEqual(1);
  });

  it('filters by category, severity, owner and search without leaking other queues', async () => {
    const unique = `UNIQUE-${crypto.randomBytes(3).toString('hex')}`;
    const ticketId = await makeTicket({
      category: 'checkin_access',
      priority: 'urgent',
      subject: `Key safe jammed ${unique}`,
      slaDueAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    const bySearch = await getAdminOperationsData(adminActor, { q: unique });
    expect(bySearch.items).toHaveLength(1);
    expect(bySearch.items[0]!.ticketId).toBe(ticketId);

    const byCategory = await getAdminOperationsData(adminActor, { category: 'checkin_blocked' });
    expect(byCategory.items.every((i) => i.category === 'checkin_blocked')).toBe(true);

    const urgent = await getAdminOperationsData(adminActor, { severity: 'urgent' });
    expect(urgent.items.every((i) => i.severity === 'urgent')).toBe(true);

    const unassigned = await getAdminOperationsData(adminActor, { owner: 'unassigned' });
    expect(unassigned.items.every((i) => !i.ownerId)).toBe(true);
    expect(unassigned.items.some((i) => i.ticketId === ticketId)).toBe(true);

    const mine = await getAdminOperationsData(adminActor, { owner: 'me' });
    expect(mine.items.every((i) => i.ownerId === adminActor.user.id)).toBe(true);

    const overdue = await getAdminOperationsData(adminActor, { overdueOnly: true });
    expect(overdue.items.every((i) => i.overdue)).toBe(true);
  });

  it('refuses to close a booking exception with a ticket outcome', async () => {
    const booking = await makeBooking({
      checkIn: addDaysIso(getTodayIsoVietnam(), -2),
      checkOut: addDaysIso(getTodayIsoVietnam(), 6),
    });
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.bookingId === booking.id)!;
    await expect(resolveAdminOpsItem(adminActor, { itemId: item.id, summary: 'Closed by hand' })).rejects.toThrow(
      /closes itself/i,
    );
  });

  it('rejects work on an item that is no longer open', async () => {
    const ticketId = await makeTicket({ category: 'other', subject: 'Something small' });
    const data = await getAdminOperationsData(adminActor);
    const item = data.items.find((i) => i.ticketId === ticketId)!;
    await dbQuery("UPDATE support_tickets SET status = 'closed' WHERE id = $1", [ticketId]);
    await expect(getAdminOpsItem(adminActor, item.id)).rejects.toThrow(/no longer open/i);
  });
});
