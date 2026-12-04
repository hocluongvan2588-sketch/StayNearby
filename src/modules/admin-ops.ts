import crypto from 'node:crypto';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { dbQuery, toNum } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { isValidUuid } from '@/lib/dates';
import {
  logAdminAudit,
  type AdminActorContext,
} from '@/modules/admin-rbac';
import { confirmStayCheckOut, reportNoShow } from '@/modules/booking-lifecycle';
import { resolveSafetyReport, updateSupportTicket } from '@/modules/admin-bos';
import { dispatchBookingNotification } from '@/modules/notification-outbox';

/**
 * Admin Operations (P5) — exception based operations.
 *
 * The admin lands on the exceptions only: normal bookings never appear here.
 * Every item is DERIVED from an existing business table (support tickets,
 * bookings + stay confirmations, service requests, refund requests, journey
 * notification delivery, stay extensions, safety reports). There is no parallel
 * ticket/task store:
 * - support tickets keep their own owner / status / resolution summary;
 * - everything else reuses the existing `admin_tasks` row keyed by
 *   auto_rule_key = the exception id, so ownership and the work log live in the
 *   Task Center that already exists.
 *
 * Interventions go through the existing business modules (booking lifecycle,
 * support updates, trust & safety) and every mutation writes admin_audit_logs.
 */

export type AdminOpsCategory =
  | 'checkin_blocked'
  | 'host_unresponsive'
  | 'stay_overdue'
  | 'dispute'
  | 'support_sla'
  | 'service_issue'
  | 'payment_issue'
  | 'notification_failed'
  | 'extension_issue'
  | 'stay_verification';

export type AdminOpsSeverity = 'urgent' | 'high' | 'medium';

export type AdminOpsAction =
  | 'assign'
  | 'note'
  | 'resolve_ticket'
  | 'resolve_safety'
  | 'confirm_checkout'
  | 'report_no_show'
  | 'retry_notification'
  | 'cancel_extension';

export interface AdminOpsStaff {
  id: string;
  name: string;
  email: string;
  roleName: string;
}

export interface AdminOpsItem {
  id: string;
  category: AdminOpsCategory;
  kind: string;
  severity: AdminOpsSeverity;
  createdAt: string;
  dueAt: string | null;
  overdue: boolean;
  slaBreached: boolean;
  href: string;
  actions: AdminOpsAction[];

  ownerId: string | null;
  ownerName: string;
  taskId: string | null;

  bookingId: string | null;
  bookingCode: string;
  checkIn: string | null;
  checkOut: string | null;
  stayStatus: string;
  stayId: string | null;
  stayTitleEn: string;
  stayTitleVi: string;
  guestName: string;
  guestEmail: string;
  hostName: string;

  ticketId: string | null;
  ticketCode: string;
  ticketCategory: string;
  ticketPriority: string;
  ticketStatus: string;
  subject: string;
  detail: string;
  slaDueAt: string | null;

  serviceRequestId: string | null;
  serviceNameEn: string;
  serviceNameVi: string;
  serviceStatus: string;
  desiredAt: string | null;

  refundId: string | null;
  refundStatus: string;
  refundAmountVnd: number;

  notificationId: string | null;
  notificationKind: string;
  notificationStatus: string;
  notificationAttempts: number;
  notificationError: string;

  extensionId: string | null;
  requestedCheckOut: string | null;

  safetyReportId: string | null;
  reportType: string;

  conversationId: string | null;
  hostUnreadCount: number;
  lastMessageAt: string | null;
}

export interface AdminOpsFilters {
  category?: AdminOpsCategory | 'all';
  severity?: AdminOpsSeverity | 'all';
  owner?: string | 'all' | 'me' | 'unassigned';
  overdueOnly?: boolean;
  q?: string;
  limit?: number;
}

export interface AdminOperationsData {
  today: string;
  actor: { id: string; name: string; roleName: string };
  summary: {
    open: number;
    overdue: number;
    unassigned: number;
    mine: number;
    slaBreaches: number;
    closedToday: number;
  };
  countsByCategory: Record<AdminOpsCategory, number>;
  staff: AdminOpsStaff[];
  items: AdminOpsItem[];
  total: number;
  filters: {
    category: string;
    severity: string;
    owner: string;
    overdueOnly: boolean;
    q: string;
  };
}

const CATEGORY_ORDER: AdminOpsCategory[] = [
  'checkin_blocked',
  'stay_overdue',
  'support_sla',
  'dispute',
  'payment_issue',
  'host_unresponsive',
  'service_issue',
  'notification_failed',
  'extension_issue',
  'stay_verification',
];

const SEVERITY_WEIGHT: Record<AdminOpsSeverity, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
};

function iso(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function dateOnly(value: unknown): string {
  const s = iso(value);
  return s ? s.slice(0, 10) : '';
}

function hoursSince(isoValue: string | null, now: number): number {
  if (!isoValue) return 0;
  return Math.max(0, (now - new Date(isoValue).getTime()) / 3_600_000);
}

function ticketCategoryToOps(category: string): AdminOpsCategory {
  if (category === 'checkin_access') return 'checkin_blocked';
  if (category === 'payment_refund' || category === 'host_payout') return 'payment_issue';
  if (category === 'booking_issue' || category === 'listing_accuracy') return 'dispute';
  return 'support_sla';
}

function ticketSeverity(priority: string, slaBreached: boolean): AdminOpsSeverity {
  if (priority === 'urgent' || slaBreached) return 'urgent';
  if (priority === 'high') return 'high';
  return 'medium';
}

export interface AdminOpsTaskRow extends Record<string, unknown> {
  id: string;
  auto_rule_key: string;
  assigned_staff_id: string | null;
  assignee_name: string | null;
  status: string;
  due_at: string | null;
}

async function loadTaskLinks(itemIds: string[]): Promise<Map<string, AdminOpsTaskRow>> {
  if (itemIds.length === 0) return new Map();
  const res = await dbQuery<AdminOpsTaskRow>(
    `SELECT t.id, t.auto_rule_key, t.assigned_staff_id, u.full_name AS assignee_name,
            t.status, t.due_at
     FROM admin_tasks t
     LEFT JOIN users u ON u.id = t.assigned_staff_id
     WHERE t.auto_rule_key = ANY($1::text[])`,
    [itemIds],
  );
  return new Map(res.rows.map((row) => [String(row.auto_rule_key), row]));
}

/**
 * Admin operation items, derived from the live business tables.
 * Sorted by severity, then deadline, then age.
 */
export async function getAdminOperationsData(
  actor: AdminActorContext,
  filters: AdminOpsFilters = {},
): Promise<AdminOperationsData> {
  const today = getTodayIsoVietnam();
  // The arrival window is a Vietnam DATE, so it has to be derived from the
  // Vietnam today. Computing it as `now + 24h` in UTC silently dropped every
  // "arriving tomorrow" item between 17:00 and 24:00 UTC — which is 00:00 to
  // 07:00 in Vietnam, the exact hours the ops queue is read for the day ahead.
  const tomorrow = addDaysIso(today, 1);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const [ticketsRes, bookingsRes, servicesRes, refundsRes, notificationsRes, extensionsRes, safetyRes, staffRes, closedTodayRes] =
    await Promise.all([
      dbQuery<Record<string, unknown>>(
        `SELECT t.id, t.ticket_code, t.category, t.priority, t.status, t.subject, t.description,
                t.sla_due_at, t.created_at, t.assigned_staff_id,
                b.id AS booking_id, b.booking_code, b.check_in, b.check_out, b.stay_status,
                s.id AS stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, g.email AS guest_email,
                h.full_name AS host_name,
                a.full_name AS owner_name,
                c.id AS conversation_id, c.host_unread_count
         FROM support_tickets t
         LEFT JOIN bookings b ON b.id = t.booking_id
         LEFT JOIN stays s ON s.id = COALESCE(t.stay_id, b.stay_id)
         LEFT JOIN users g ON g.id = t.guest_id
         LEFT JOIN users h ON h.id = t.host_id
         LEFT JOIN users a ON a.id = t.assigned_staff_id
         LEFT JOIN conversations c
           ON c.stay_id = b.stay_id AND c.guest_id = b.guest_id AND c.host_id = s.host_id
         WHERE t.status IN ('open', 'in_progress', 'waiting_user')
         ORDER BY t.created_at ASC
         LIMIT 300`,
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT b.id, b.booking_code, b.status, b.booking_status, b.stay_status,
                b.check_in, b.check_out, b.guest_checkin_confirmed_at, b.host_checkin_confirmed_at,
                b.checkout_confirmed_at, b.no_show_reported_at, b.created_at,
                s.id AS stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, g.email AS guest_email,
                h.full_name AS host_name,
                c.id AS conversation_id, c.host_unread_count, c.last_message_at
         FROM bookings b
         JOIN stays s ON s.id = b.stay_id
         JOIN users g ON g.id = b.guest_id
         JOIN users h ON h.id = s.host_id
         LEFT JOIN conversations c
           ON c.stay_id = b.stay_id AND c.guest_id = b.guest_id AND c.host_id = s.host_id
         WHERE b.stay_status IN ('upcoming', 'checked_in', 'in_house')
           AND b.booking_status <> 'cancelled'
           AND b.status NOT IN ('cancelled', 'PENDING_PAYMENT')
           AND b.check_in <= $1::date + INTERVAL '1 day'
         ORDER BY b.check_in ASC
         LIMIT 200`,
        [today],
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT r.id, r.booking_id, r.status, r.created_at, r.desired_at, r.quoted_at,
                r.snapshot,
                b.booking_code, b.stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, h.full_name AS host_name
         FROM service_requests r
         JOIN bookings b ON b.id = r.booking_id
         JOIN stays s ON s.id = b.stay_id
         JOIN users g ON g.id = b.guest_id
         JOIN users h ON h.id = s.host_id
         WHERE r.status IN ('pending', 'awaiting_guest', 'confirmed', 'preparing')
           AND (r.created_at < NOW() - INTERVAL '24 hours' OR r.desired_at < NOW())
         ORDER BY r.created_at ASC
         LIMIT 150`,
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT r.id, r.booking_id, r.status, r.refund_type, r.amount_vnd, r.reason, r.created_at,
                b.booking_code, b.stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, h.full_name AS host_name
         FROM refund_requests r
         JOIN bookings b ON b.id = r.booking_id
         JOIN stays s ON s.id = b.stay_id
         JOIN users g ON g.id = b.guest_id
         JOIN users h ON h.id = s.host_id
         WHERE r.status IN ('requested', 'approved', 'processing')
           AND r.created_at < NOW() - INTERVAL '24 hours'
         ORDER BY r.created_at ASC
         LIMIT 100`,
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT n.id, n.booking_id, n.kind, n.category, n.status, n.attempts, n.last_error,
                n.scheduled_for, n.created_at, n.updated_at,
                b.booking_code, b.stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, h.full_name AS host_name
         FROM booking_notifications n
         JOIN bookings b ON b.id = n.booking_id
         JOIN stays s ON s.id = b.stay_id
         JOIN users g ON g.id = b.guest_id
         JOIN users h ON h.id = s.host_id
         WHERE n.status IN ('failed', 'expired')
            OR (n.status = 'pending' AND n.attempts > 0 AND n.scheduled_for < NOW())
         ORDER BY n.updated_at DESC
         LIMIT 100`,
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT e.id, e.booking_id, e.status, e.requested_check_out, e.quoted_total_vnd,
                e.created_at, e.hold_expires_at, e.refund_required, e.fee_vnd,
                b.booking_code, b.check_out, b.stay_id, s.title_en AS stay_title_en,
                s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, h.full_name AS host_name
         FROM stay_extension_requests e
         JOIN bookings b ON b.id = e.booking_id
         JOIN stays s ON s.id = b.stay_id
         JOIN users g ON g.id = b.guest_id
         JOIN users h ON h.id = s.host_id
         WHERE e.refund_required = TRUE
            OR (e.status = 'pending_host' AND e.created_at < NOW() - INTERVAL '24 hours')
            OR (
              e.status = 'awaiting_payment'
              AND e.hold_expires_at IS NOT NULL
              AND e.hold_expires_at < NOW() - INTERVAL '2 hours'
            )
         ORDER BY e.created_at ASC
         LIMIT 100`,
      ),
      dbQuery<Record<string, unknown>>(
        `SELECT r.id, r.report_type, r.severity, r.status, r.summary, r.created_at,
                r.booking_id, r.stay_id, r.assigned_staff_id, a.full_name AS owner_name,
                b.booking_code, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
                g.full_name AS guest_name, h.full_name AS host_name
         FROM safety_reports r
         LEFT JOIN bookings b ON b.id = r.booking_id
         LEFT JOIN stays s ON s.id = COALESCE(r.stay_id, b.stay_id)
         LEFT JOIN users g ON g.id = b.guest_id
         LEFT JOIN users h ON h.id = s.host_id
         LEFT JOIN users a ON a.id = r.assigned_staff_id
         WHERE r.status IN ('open', 'investigating')
         ORDER BY r.created_at ASC
         LIMIT 100`,
      ),
      dbQuery<{ id: string; full_name: string; email: string; title: string | null }>(
        `SELECT u.id, u.full_name, u.email, r.name AS title
         FROM users u
         LEFT JOIN admin_staff_profiles p ON p.user_id = u.id
         LEFT JOIN admin_roles r ON r.id = p.role_id
         WHERE u.role = 'admin'
         ORDER BY u.full_name ASC`,
      ),
      dbQuery<{ count: string | number }>(
        `SELECT COUNT(*) AS count FROM support_tickets
         WHERE status IN ('resolved', 'closed') AND updated_at >= CURRENT_DATE`,
      ),
    ]);

  const items: AdminOpsItem[] = [];

  const base = (): AdminOpsItem => ({
    id: '',
    category: 'support_sla',
    kind: '',
    severity: 'medium',
    createdAt: nowIso,
    dueAt: null,
    overdue: false,
    slaBreached: false,
    href: '/admin',
    actions: [],
    ownerId: null,
    ownerName: '',
    taskId: null,
    bookingId: null,
    bookingCode: '',
    checkIn: null,
    checkOut: null,
    stayStatus: '',
    stayId: null,
    stayTitleEn: '',
    stayTitleVi: '',
    guestName: '',
    guestEmail: '',
    hostName: '',
    ticketId: null,
    ticketCode: '',
    ticketCategory: '',
    ticketPriority: '',
    ticketStatus: '',
    subject: '',
    detail: '',
    slaDueAt: null,
    serviceRequestId: null,
    serviceNameEn: '',
    serviceNameVi: '',
    serviceStatus: '',
    desiredAt: null,
    refundId: null,
    refundStatus: '',
    refundAmountVnd: 0,
    notificationId: null,
    notificationKind: '',
    notificationStatus: '',
    notificationAttempts: 0,
    notificationError: '',
    extensionId: null,
    requestedCheckOut: null,
    safetyReportId: null,
    reportType: '',
    conversationId: null,
    hostUnreadCount: 0,
    lastMessageAt: null,
  });

  // ---- Support tickets: one row per ticket (SLA is a severity signal, not a
  // second row, so the same ticket never appears twice).
  for (const t of ticketsRes.rows) {
    const ticketId = String(t.id);
    const slaDueAt = iso(t.sla_due_at);
    const slaBreached = Boolean(slaDueAt && slaDueAt < nowIso);
    const priority = String(t.priority ?? 'medium');
    const category = ticketCategoryToOps(String(t.category));
    const item = base();
    Object.assign(item, {
      id: `${category}:${ticketId}`,
      category,
      kind: `ticket:${String(t.category)}`,
      severity: ticketSeverity(priority, slaBreached),
      createdAt: iso(t.created_at) ?? nowIso,
      dueAt: slaDueAt,
      overdue: slaBreached,
      slaBreached,
      href: t.ticket_code ? `/admin/operations/support?ticket=${encodeURIComponent(String(t.ticket_code))}` : '/admin/operations/support',
      actions: ['assign', 'note', 'resolve_ticket'] as AdminOpsAction[],
      ownerId: t.assigned_staff_id ? String(t.assigned_staff_id) : null,
      ownerName: t.owner_name ? String(t.owner_name) : '',
      bookingId: t.booking_id ? String(t.booking_id) : null,
      bookingCode: String(t.booking_code ?? ''),
      checkIn: iso(t.check_in),
      checkOut: iso(t.check_out),
      stayStatus: String(t.stay_status ?? ''),
      stayId: t.stay_id ? String(t.stay_id) : null,
      stayTitleEn: String(t.stay_title_en ?? ''),
      stayTitleVi: String(t.stay_title_vi ?? ''),
      guestName: String(t.guest_name ?? ''),
      guestEmail: String(t.guest_email ?? ''),
      hostName: String(t.host_name ?? ''),
      ticketId,
      ticketCode: String(t.ticket_code),
      ticketCategory: String(t.category),
      ticketPriority: priority,
      ticketStatus: String(t.status),
      subject: String(t.subject ?? ''),
      detail: String(t.description ?? ''),
      slaDueAt,
      conversationId: t.conversation_id ? String(t.conversation_id) : null,
      hostUnreadCount: toNum(t.host_unread_count),
    });
    items.push(item);
  }

  // ---- Bookings: at most one item per booking, most severe condition first.
  for (const b of bookingsRes.rows) {
    const stayStatus = String(b.stay_status);
    const checkIn = dateOnly(b.check_in);
    const checkOut = dateOnly(b.check_out);
    const guestConfirmed = Boolean(b.guest_checkin_confirmed_at);
    const hostConfirmed = Boolean(b.host_checkin_confirmed_at);
    const checkoutConfirmed = Boolean(b.checkout_confirmed_at);
    const hostUnread = toNum(b.host_unread_count);
    const lastMessageAt = iso(b.last_message_at);

    const bookingBase = {
      bookingId: String(b.id),
      bookingCode: String(b.booking_code ?? ''),
      checkIn: iso(b.check_in),
      checkOut: iso(b.check_out),
      stayStatus,
      stayId: b.stay_id ? String(b.stay_id) : null,
      stayTitleEn: String(b.stay_title_en ?? ''),
      stayTitleVi: String(b.stay_title_vi ?? ''),
      guestName: String(b.guest_name ?? ''),
      guestEmail: String(b.guest_email ?? ''),
      hostName: String(b.host_name ?? ''),
      conversationId: b.conversation_id ? String(b.conversation_id) : null,
      hostUnreadCount: hostUnread,
      lastMessageAt,
      createdAt: iso(b.created_at) ?? nowIso,
      href: `/admin/operations/bookings?booking=${String(b.id)}`,
    };

    let detected: AdminOpsItem | null = null;

    if (stayStatus === 'upcoming' && checkIn < today && !b.no_show_reported_at) {
      const item = base();
      Object.assign(item, bookingBase, {
        id: `stay_overdue:${String(b.id)}:arrival`,
        category: 'stay_overdue' as AdminOpsCategory,
        kind: 'overdue_arrival',
        severity: 'urgent' as AdminOpsSeverity,
        dueAt: `${checkIn}T05:00:00.000Z`,
        actions: ['assign', 'note', 'report_no_show'] as AdminOpsAction[],
      });
      detected = item;
    } else if (stayStatus !== 'upcoming' && checkOut < today && !checkoutConfirmed) {
      const item = base();
      Object.assign(item, bookingBase, {
        id: `stay_overdue:${String(b.id)}:checkout`,
        category: 'stay_overdue' as AdminOpsCategory,
        kind: 'overdue_checkout',
        severity: 'urgent' as AdminOpsSeverity,
        dueAt: `${checkOut}T05:00:00.000Z`,
        actions: ['assign', 'note', 'confirm_checkout'] as AdminOpsAction[],
      });
      detected = item;
    } else if (
      stayStatus === 'upcoming' &&
      checkIn <= tomorrow &&
      !hostConfirmed
    ) {
      const item = base();
      Object.assign(item, bookingBase, {
        id: `host_unresponsive:${String(b.id)}`,
        category: 'host_unresponsive' as AdminOpsCategory,
        kind: hostUnread > 0 ? 'host_unanswered' : 'room_not_ready',
        severity: (checkIn <= today ? 'urgent' : 'high') as AdminOpsSeverity,
        dueAt: `${checkIn}T05:00:00.000Z`,
        actions: ['assign', 'note'] as AdminOpsAction[],
      });
      detected = item;
    } else if (
      (stayStatus === 'checked_in' || stayStatus === 'in_house') &&
      checkIn < today &&
      guestConfirmed !== hostConfirmed
    ) {
      const item = base();
      Object.assign(item, bookingBase, {
        id: `stay_verification:${String(b.id)}`,
        category: 'stay_verification' as AdminOpsCategory,
        kind: guestConfirmed ? 'host_side_missing' : 'guest_side_missing',
        severity: 'high' as AdminOpsSeverity,
        dueAt: `${checkIn}T05:00:00.000Z`,
        actions: ['assign', 'note'] as AdminOpsAction[],
      });
      detected = item;
    }

    if (detected) items.push(detected);
  }

  // ---- Service requests that missed their working window.
  for (const r of servicesRes.rows) {
    const status = String(r.status);
    const createdAt = iso(r.created_at) ?? nowIso;
    const desiredAt = iso(r.desired_at);
    const quotedAt = iso(r.quoted_at);
    const ageHours = hoursSince(createdAt, now);

    let kind = '';
    let dueAt: string | null = null;
    if (status === 'pending' && ageHours >= 24) {
      kind = 'no_host_answer';
      dueAt = new Date(new Date(createdAt).getTime() + 24 * 3_600_000).toISOString();
    } else if (status === 'awaiting_guest' && quotedAt && hoursSince(quotedAt, now) >= 48) {
      kind = 'guest_no_response';
      dueAt = new Date(new Date(quotedAt).getTime() + 48 * 3_600_000).toISOString();
    } else if ((status === 'confirmed' || status === 'preparing') && desiredAt && desiredAt < nowIso) {
      kind = 'handover_missed';
      dueAt = desiredAt;
    }
    if (!kind) continue;

    const snapshot = (r.snapshot ?? {}) as Record<string, unknown>;
    const item = base();
    Object.assign(item, {
      id: `service_issue:${String(r.id)}`,
      category: 'service_issue' as AdminOpsCategory,
      kind,
      severity: 'high' as AdminOpsSeverity,
      createdAt,
      dueAt,
      href: `/admin/operations/bookings?booking=${String(r.booking_id)}`,
      actions: ['assign', 'note'] as AdminOpsAction[],
      bookingId: String(r.booking_id),
      bookingCode: String(r.booking_code ?? ''),
      stayId: r.stay_id ? String(r.stay_id) : null,
      stayTitleEn: String(r.stay_title_en ?? ''),
      stayTitleVi: String(r.stay_title_vi ?? ''),
      guestName: String(r.guest_name ?? ''),
      hostName: String(r.host_name ?? ''),
      serviceRequestId: String(r.id),
      serviceNameEn: String(snapshot.nameEn ?? snapshot.nameVi ?? ''),
      serviceNameVi: String(snapshot.nameVi ?? snapshot.nameEn ?? ''),
      serviceStatus: status,
      desiredAt,
    });
    items.push(item);
  }

  // ---- Refunds waiting for a finance decision.
  for (const r of refundsRes.rows) {
    const item = base();
    Object.assign(item, {
      id: `payment_issue:${String(r.id)}`,
      category: 'payment_issue' as AdminOpsCategory,
      kind: `refund:${String(r.status)}`,
      severity: 'high' as AdminOpsSeverity,
      createdAt: iso(r.created_at) ?? nowIso,
      dueAt: new Date(new Date(String(r.created_at)).getTime() + 24 * 3_600_000).toISOString(),
      href: '/admin/finance/refunds',
      actions: ['assign', 'note'] as AdminOpsAction[],
      bookingId: String(r.booking_id),
      bookingCode: String(r.booking_code ?? ''),
      stayId: r.stay_id ? String(r.stay_id) : null,
      stayTitleEn: String(r.stay_title_en ?? ''),
      stayTitleVi: String(r.stay_title_vi ?? ''),
      guestName: String(r.guest_name ?? ''),
      hostName: String(r.host_name ?? ''),
      refundId: String(r.id),
      refundStatus: String(r.status),
      refundAmountVnd: toNum(r.amount_vnd),
      detail: String(r.reason ?? ''),
    });
    items.push(item);
  }

  // ---- Journey notification delivery problems.
  for (const n of notificationsRes.rows) {
    const item = base();
    Object.assign(item, {
      id: `notification_failed:${String(n.id)}`,
      category: 'notification_failed' as AdminOpsCategory,
      kind: `notification:${String(n.status)}`,
      severity: 'medium' as AdminOpsSeverity,
      createdAt: iso(n.created_at) ?? nowIso,
      dueAt: iso(n.scheduled_for),
      href: '/admin/workspace/notifications',
      actions: ['assign', 'note', 'retry_notification'] as AdminOpsAction[],
      bookingId: String(n.booking_id),
      bookingCode: String(n.booking_code ?? ''),
      stayId: n.stay_id ? String(n.stay_id) : null,
      stayTitleEn: String(n.stay_title_en ?? ''),
      stayTitleVi: String(n.stay_title_vi ?? ''),
      guestName: String(n.guest_name ?? ''),
      hostName: String(n.host_name ?? ''),
      notificationId: String(n.id),
      notificationKind: String(n.kind ?? ''),
      notificationStatus: String(n.status),
      notificationAttempts: toNum(n.attempts),
      notificationError: String(n.last_error ?? ''),
    });
    items.push(item);
  }

  // ---- Extension requests that need an admin (P5B §6).
  //   refund_required  : the guest paid after the request expired -> refund queue
  //   extension_overdue: host never answered / guest never paid past the grace window
  for (const e of extensionsRes.rows) {
    const item = base();
    const refundRequired = Boolean(e.refund_required);
    Object.assign(item, {
      id: `extension_issue:${String(e.id)}`,
      category: 'extension_issue' as AdminOpsCategory,
      kind: refundRequired ? 'extension_refund_required' : 'extension_pending',
      severity: (refundRequired ? 'urgent' : 'high') as AdminOpsSeverity,
      createdAt: iso(e.created_at) ?? nowIso,
      dueAt: new Date(new Date(String(e.created_at)).getTime() + 24 * 3_600_000).toISOString(),
      href: `/admin/operations/bookings?booking=${String(e.booking_id)}`,
      actions: (refundRequired
        ? ['assign', 'note']
        : ['assign', 'note', 'cancel_extension']) as AdminOpsAction[],
      bookingId: String(e.booking_id),
      bookingCode: String(e.booking_code ?? ''),
      checkOut: iso(e.check_out),
      stayId: e.stay_id ? String(e.stay_id) : null,
      stayTitleEn: String(e.stay_title_en ?? ''),
      stayTitleVi: String(e.stay_title_vi ?? ''),
      guestName: String(e.guest_name ?? ''),
      hostName: String(e.host_name ?? ''),
      extensionId: String(e.id),
      requestedCheckOut: iso(e.requested_check_out),
      subject: refundRequired
        ? 'Extension fee paid after expiry — refund required'
        : String(e.status) === 'awaiting_payment'
          ? 'Extension hold expired without payment'
          : 'Extension request still unanswered by the host',
      detail: refundRequired
        ? `Guest paid ${toNum(e.fee_vnd).toLocaleString('vi-VN')} ₫ after the request was no longer valid.`
        : String(e.status) === 'awaiting_payment'
          ? 'The room hold expired. Release it or contact the guest.'
          : 'The host has not decided within 24 hours.',
    });
    items.push(item);
  }

  // ---- Disputes and safety reports.
  for (const r of safetyRes.rows) {
    const item = base();
    const severity = String(r.severity ?? 'medium');
    Object.assign(item, {
      id: `dispute:${String(r.id)}`,
      category: 'dispute' as AdminOpsCategory,
      kind: `safety:${String(r.report_type)}`,
      severity: (severity === 'critical' || severity === 'high' ? 'urgent' : 'high') as AdminOpsSeverity,
      createdAt: iso(r.created_at) ?? nowIso,
      dueAt: new Date(new Date(String(r.created_at)).getTime() + 48 * 3_600_000).toISOString(),
      href: '/admin/operations/trust-safety',
      actions: ['assign', 'note', 'resolve_safety'] as AdminOpsAction[],
      ownerId: r.assigned_staff_id ? String(r.assigned_staff_id) : null,
      ownerName: r.owner_name ? String(r.owner_name) : '',
      bookingId: r.booking_id ? String(r.booking_id) : null,
      bookingCode: String(r.booking_code ?? ''),
      stayId: r.stay_id ? String(r.stay_id) : null,
      stayTitleEn: String(r.stay_title_en ?? ''),
      stayTitleVi: String(r.stay_title_vi ?? ''),
      guestName: String(r.guest_name ?? ''),
      hostName: String(r.host_name ?? ''),
      safetyReportId: String(r.id),
      reportType: String(r.report_type),
      subject: String(r.summary ?? ''),
      detail: String(r.summary ?? ''),
    });
    items.push(item);
  }

  // ---- Ownership + due date overrides from the existing task center.
  const links = await loadTaskLinks(items.map((i) => i.id));
  for (const item of items) {
    const link = links.get(item.id);
    if (!link) continue;
    item.taskId = String(link.id);
    if (!item.ownerId && link.assigned_staff_id) {
      item.ownerId = String(link.assigned_staff_id);
      item.ownerName = link.assignee_name ? String(link.assignee_name) : '';
    }
    if (!item.dueAt && link.due_at) item.dueAt = iso(link.due_at);
  }

  for (const item of items) {
    item.overdue = Boolean(item.dueAt && item.dueAt < nowIso);
  }

  // ---- Filter + sort.
  const search = (filters.q ?? '').trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filters.category && filters.category !== 'all' && item.category !== filters.category) return false;
    if (filters.severity && filters.severity !== 'all' && item.severity !== filters.severity) return false;
    if (filters.overdueOnly && !item.overdue) return false;
    if (filters.owner === 'me' && item.ownerId !== actor.user.id) return false;
    if (filters.owner === 'unassigned' && item.ownerId) return false;
    if (filters.owner && filters.owner !== 'all' && filters.owner !== 'me' && filters.owner !== 'unassigned') {
      if (item.ownerId !== filters.owner) return false;
    }
    if (search) {
      const haystack = [
        item.bookingCode,
        item.ticketCode,
        item.subject,
        item.detail,
        item.guestName,
        item.hostName,
        item.stayTitleEn,
        item.stayTitleVi,
        item.serviceNameEn,
        item.notificationKind,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  // Severity first (an urgent case outranks an overdue low one), then overdue,
  // then the nearest deadline, then the oldest case.
  filtered.sort((a, b) => {
    const weight = SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity];
    if (weight !== 0) return weight;
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.dueAt && b.dueAt && a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? -1 : 1;
    if (a.dueAt && !b.dueAt) return -1;
    if (!a.dueAt && b.dueAt) return 1;
    return a.createdAt < b.createdAt ? -1 : 1;
  });

  const countsByCategory = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, 0])) as Record<
    AdminOpsCategory,
    number
  >;
  for (const item of items) countsByCategory[item.category] += 1;

  const limit = Math.min(Math.max(filters.limit ?? 60, 1), 200);

  return {
    today,
    actor: { id: actor.user.id, name: actor.user.fullName ?? actor.user.email, roleName: actor.roleName },
    summary: {
      open: items.length,
      overdue: items.filter((i) => i.overdue).length,
      unassigned: items.filter((i) => !i.ownerId).length,
      mine: items.filter((i) => i.ownerId === actor.user.id).length,
      slaBreaches: items.filter((i) => i.slaBreached).length,
      closedToday: toNum(closedTodayRes.rows[0]?.count),
    },
    countsByCategory,
    staff: staffRes.rows.map((s) => ({
      id: String(s.id),
      name: String(s.full_name),
      email: String(s.email),
      roleName: String(s.title ?? 'Admin'),
    })),
    items: filtered.slice(0, limit),
    total: filtered.length,
    filters: {
      category: filters.category ?? 'all',
      severity: filters.severity ?? 'all',
      owner: filters.owner ?? 'all',
      overdueOnly: Boolean(filters.overdueOnly),
      q: filters.q ?? '',
    },
  };
}

// ---------------------------------------------------------------------------
// Ownership (phân công) — ticket owner lives on the ticket, everything else on
// the existing task row keyed by the exception id.
// ---------------------------------------------------------------------------

function splitItemId(itemId: string): { category: AdminOpsCategory; entityId: string } {
  const index = itemId.indexOf(':');
  if (index <= 0) throw new AppError('VALIDATION_ERROR', 'Unknown operation item.');
  return {
    category: itemId.slice(0, index) as AdminOpsCategory,
    entityId: itemId.slice(index + 1),
  };
}

const ENTITY_TYPE_BY_CATEGORY: Record<AdminOpsCategory, string> = {
  checkin_blocked: 'ticket',
  support_sla: 'ticket',
  dispute: 'ticket',
  payment_issue: 'refund',
  host_unresponsive: 'booking',
  stay_overdue: 'booking',
  stay_verification: 'booking',
  service_issue: 'booking',
  extension_issue: 'booking',
  notification_failed: 'booking',
};

async function ensureTaskForItem(
  actor: AdminActorContext,
  item: AdminOpsItem,
  patch: { staffId?: string | null; status?: string; dueAt?: string | null; note?: string },
): Promise<string> {
  const entityId =
    item.bookingId ??
    item.ticketId ??
    item.refundId ??
    item.serviceRequestId ??
    item.extensionId ??
    item.notificationId ??
    item.safetyReportId ??
    '';

  const existing = await dbQuery<{ id: string }>(
    'SELECT id FROM admin_tasks WHERE auto_rule_key = $1 LIMIT 1',
    [item.id],
  );
  let taskId = existing.rows[0] ? String(existing.rows[0].id) : null;

  if (!taskId) {
    taskId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO admin_tasks (
         id, title, description, status, priority, assigned_staff_id, created_by,
         due_at, entity_type, entity_id, auto_rule_key
       ) VALUES ($1,$2,$3,'todo',$4,$5,$6,$7,$8,$9,$10)`,
      [
        taskId,
        item.subject || item.bookingCode || item.id,
        item.detail,
        item.severity === 'urgent' ? 'urgent' : item.severity === 'high' ? 'high' : 'medium',
        patch.staffId ?? null,
        actor.user.id,
        patch.dueAt ?? item.dueAt,
        ENTITY_TYPE_BY_CATEGORY[item.category],
        entityId,
        item.id,
      ],
    );
  } else {
    await dbQuery(
      `UPDATE admin_tasks
       SET assigned_staff_id = COALESCE($2, assigned_staff_id),
           status = COALESCE($3, status),
           due_at = COALESCE($4, due_at),
           updated_at = NOW()
       WHERE id = $1`,
      [taskId, patch.staffId ?? null, patch.status ?? null, patch.dueAt ?? null],
    );
  }

  if (patch.note?.trim()) {
    await dbQuery(
      `INSERT INTO admin_task_comments (id, task_id, author_id, body) VALUES ($1,$2,$3,$4)`,
      [crypto.randomUUID(), taskId, actor.user.id, patch.note.trim()],
    );
  }

  return taskId;
}

/** Finds one item by its stable id (fresh read, no cache). */
export async function getAdminOpsItem(actor: AdminActorContext, itemId: string): Promise<AdminOpsItem> {
  const category = splitItemId(itemId).category;
  const data = await getAdminOperationsData(actor, { category, limit: 200 });
  const found = data.items.find((item) => item.id === itemId);
  if (!found) {
    throw new AppError('NOT_FOUND', 'This operation is no longer open.');
  }
  return found;
}

export async function assignAdminOpsItem(
  actor: AdminActorContext,
  input: { itemId: string; staffId: string | null; dueAt?: string | null; note?: string },
): Promise<{ ok: true; taskId: string | null }> {
  const item = await getAdminOpsItem(actor, input.itemId);
  if (input.staffId && !isValidUuid(input.staffId)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid staff id.');
  }
  if (input.staffId) {
    const staff = await dbQuery<{ id: string }>(
      "SELECT id FROM users WHERE id = $1 AND role = 'admin'",
      [input.staffId],
    );
    if (!staff.rows[0]) throw new AppError('VALIDATION_ERROR', 'Unknown staff member.');
  }

  if (item.ticketId || item.safetyReportId) {
    const table = item.ticketId ? 'support_tickets' : 'safety_reports';
    const id = item.ticketId ?? item.safetyReportId!;
    await dbQuery(`UPDATE ${table} SET assigned_staff_id = $2 WHERE id = $1`, [id, input.staffId]);
  }
  const taskId = await ensureTaskForItem(actor, item, {
    staffId: input.staffId,
    dueAt: input.dueAt ?? null,
    note: input.note,
  });

  await logAdminAudit({
    actor,
    module: 'overview',
    action: 'assign',
    entityType: item.ticketId ? 'support_ticket' : 'admin_operation',
    entityId: item.ticketId ?? item.safetyReportId ?? item.bookingId ?? item.id,
    before: { ownerId: item.ownerId },
    after: { ownerId: input.staffId, itemId: item.id },
    reason: input.note ?? '',
  });
  return { ok: true, taskId };
}

export async function noteAdminOpsItem(
  actor: AdminActorContext,
  input: { itemId: string; body: string; isInternal?: boolean },
): Promise<{ ok: true; taskId: string }> {
  const body = input.body.trim();
  if (body.length < 3) throw new AppError('VALIDATION_ERROR', 'Note is too short.');
  const item = await getAdminOpsItem(actor, input.itemId);

  if (item.ticketId) {
    await dbQuery(
      `INSERT INTO support_ticket_messages (id, ticket_id, sender_id, is_internal_note, body)
       VALUES ($1,$2,$3,$4,$5)`,
      [crypto.randomUUID(), item.ticketId, actor.user.id, input.isInternal !== false, body],
    );
  }
  const taskId = await ensureTaskForItem(actor, item, { note: body });

  await logAdminAudit({
    actor,
    module: 'overview',
    action: 'note',
    entityType: item.ticketId ? 'support_ticket' : 'admin_operation',
    entityId: item.ticketId ?? item.bookingId ?? item.id,
    after: { itemId: item.id, body },
  });
  return { ok: true, taskId };
}

export async function resolveAdminOpsItem(
  actor: AdminActorContext,
  input: { itemId: string; summary: string },
): Promise<{ ok: true }> {
  const summary = input.summary.trim();
  if (summary.length < 4) {
    throw new AppError('VALIDATION_ERROR', 'A resolution summary is required.');
  }
  const item = await getAdminOpsItem(actor, input.itemId);

  if (item.ticketId) {
    await updateSupportTicket(actor, item.ticketId, {
      status: 'resolved',
      resolutionSummary: summary,
      messageBody: summary,
      isInternalNote: true,
    });
  } else if (item.safetyReportId) {
    await resolveSafetyReport(actor, item.safetyReportId, {
      status: 'action_taken',
      actionTaken: summary,
    });
  } else {
    throw new AppError(
      'VALIDATION_ERROR',
      'This item closes itself when the booking state is corrected. Use the booking action instead.',
    );
  }

  await ensureTaskForItem(actor, item, { status: 'done', note: summary });
  await logAdminAudit({
    actor,
    module: 'overview',
    action: 'resolve',
    entityType: item.ticketId ? 'support_ticket' : 'safety_report',
    entityId: item.ticketId ?? item.safetyReportId ?? item.id,
    after: { itemId: item.id, summary },
  });
  return { ok: true };
}

/**
 * Admin releases a stuck extension request (P5B §6). Cancelling releases the
 * room hold, notifies both sides and is always audited.
 */
export async function cancelAdminOpsExtension(
  actor: AdminActorContext,
  itemId: string,
  reason: string,
): Promise<{ ok: true; status: string }> {
  const item = await getAdminOpsItem(actor, itemId);
  if (!item.extensionId) {
    throw new AppError('VALIDATION_ERROR', 'This item is not an extension request.');
  }
  if (!reason.trim()) throw new AppError('VALIDATION_ERROR', 'A reason is required.');
  const { cancelStayExtension } = await import('@/modules/stay-extensions');
  const result = await cancelStayExtension(actor.user, item.extensionId, reason.trim());
  await ensureTaskForItem(actor, item, {
    status: 'done',
    note: `Admin cancelled the extension: ${reason.trim()}`,
  });
  await logAdminAudit({
    actor,
    module: 'overview',
    action: 'cancel_extension',
    entityType: 'stay_extension_request',
    entityId: item.extensionId,
    before: { status: 'active' },
    after: { status: result.extension.status },
    reason: reason.trim(),
  });
  return { ok: true, status: result.extension.status };
}

export async function runAdminOpsIntervention(
  actor: AdminActorContext,
  input: { itemId: string; action: 'confirm_checkout' | 'report_no_show'; note?: string },
): Promise<{ ok: true; result: unknown }> {
  const item = await getAdminOpsItem(actor, input.itemId);
  if (!item.bookingId) throw new AppError('VALIDATION_ERROR', 'This item is not linked to a booking.');

  const note = (input.note ?? '').trim();
  let result: unknown;
  if (input.action === 'confirm_checkout') {
    if (item.category !== 'stay_overdue') {
      throw new AppError('VALIDATION_ERROR', 'Check-out can only be confirmed for an overdue stay.');
    }
    result = await confirmStayCheckOut(actor.user, item.bookingId);
  } else {
    if (item.category !== 'stay_overdue' || item.kind !== 'overdue_arrival') {
      throw new AppError('VALIDATION_ERROR', 'No-show can only be reported for an overdue arrival.');
    }
    if (note.length < 4) {
      throw new AppError('VALIDATION_ERROR', 'A short note is required to report a no-show.');
    }
    result = await reportNoShow(actor.user, item.bookingId, note);
  }

  await ensureTaskForItem(actor, item, {
    status: 'done',
    note: note || (input.action === 'confirm_checkout' ? 'Admin confirmed check-out' : 'Admin reported no-show'),
  });
  await logAdminAudit({
    actor,
    module: 'overview',
    action: input.action,
    entityType: 'booking',
    entityId: item.bookingId,
    before: { stayStatus: item.stayStatus },
    after: { action: input.action, note },
    reason: note,
  });
  return { ok: true, result };
}

export async function retryAdminOpsNotification(
  actor: AdminActorContext,
  itemId: string,
): Promise<{ ok: true; outcome: string }> {
  const item = await getAdminOpsItem(actor, itemId);
  if (!item.notificationId) {
    throw new AppError('VALIDATION_ERROR', 'This item is not a notification delivery.');
  }
  const row = await dbQuery<{ status: string; attempts: number }>(
    'SELECT status, attempts FROM booking_notifications WHERE id = $1',
    [item.notificationId],
  );
  const current = row.rows[0];
  if (!current) throw new AppError('NOT_FOUND', 'Notification not found.');
  if (!['failed', 'expired'].includes(String(current.status))) {
    throw new AppError('CONFLICT', 'Only failed or expired notifications can be retried.');
  }

  await dbQuery(
    `UPDATE booking_notifications
     SET status = 'pending', attempts = 0, scheduled_for = NOW(), last_error = NULL, updated_at = NOW()
     WHERE id = $1`,
    [item.notificationId],
  );
  const outcome = await dispatchBookingNotification(item.notificationId);

  await ensureTaskForItem(actor, item, { status: 'done', note: 'Retried delivery' });
  await logAdminAudit({
    actor,
    module: 'overview',
    action: 'retry_delivery',
    entityType: 'booking_notification',
    entityId: item.notificationId,
    before: { status: current.status, attempts: current.attempts },
    after: { outcome },
  });
  return { ok: true, outcome };
}

export interface AdminOpsTimelineEntry {
  id: string;
  at: string;
  actor: string;
  kind: 'note' | 'message' | 'audit';
  internal: boolean;
  text: string;
}

/** Work log shown in the detail drawer: notes, ticket messages and audit trail. */
export async function getAdminOpsTimeline(
  itemId: string,
  bookingId?: string | null,
  ticketId?: string | null,
): Promise<AdminOpsTimelineEntry[]> {
  const entityIds = [itemId, bookingId ?? '', ticketId ?? ''].filter(Boolean);
  const [notesRes, messagesRes, auditRes] = await Promise.all([
    dbQuery<Record<string, unknown>>(
      `SELECT c.id, c.body, c.created_at, u.full_name AS author
       FROM admin_task_comments c
       JOIN admin_tasks t ON t.id = c.task_id
       LEFT JOIN users u ON u.id = c.author_id
       WHERE t.auto_rule_key = $1
       ORDER BY c.created_at ASC
       LIMIT 100`,
      [itemId],
    ),
    ticketId
      ? dbQuery<Record<string, unknown>>(
          `SELECT m.id, m.body, m.created_at, m.is_internal_note, u.full_name AS author
           FROM support_ticket_messages m
           LEFT JOIN users u ON u.id = m.sender_id
           WHERE m.ticket_id = $1
           ORDER BY m.created_at ASC
           LIMIT 100`,
          [ticketId],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    dbQuery<Record<string, unknown>>(
      `SELECT id, actor_email, action, entity_type, entity_id, reason, created_at
       FROM admin_audit_logs
       WHERE entity_id = ANY($1::text[])
       ORDER BY created_at DESC
       LIMIT 50`,
      [entityIds],
    ),
  ]);

  const entries: AdminOpsTimelineEntry[] = [];
  for (const note of notesRes.rows) {
    entries.push({
      id: `note:${String(note.id)}`,
      at: iso(note.created_at) ?? '',
      actor: String(note.author ?? 'Staff'),
      kind: 'note',
      internal: true,
      text: String(note.body),
    });
  }
  for (const m of messagesRes.rows) {
    entries.push({
      id: `msg:${String(m.id)}`,
      at: iso(m.created_at) ?? '',
      actor: String(m.author ?? 'Staff'),
      kind: 'message',
      internal: Boolean(m.is_internal_note),
      text: String(m.body),
    });
  }
  for (const a of auditRes.rows) {
    entries.push({
      id: `audit:${String(a.id)}`,
      at: iso(a.created_at) ?? '',
      actor: String(a.actor_email ?? 'system'),
      kind: 'audit',
      internal: false,
      text: `${String(a.action)} · ${String(a.entity_type)}${a.reason ? ` · ${String(a.reason)}` : ''}`,
    });
  }
  entries.sort((x, y) => (x.at < y.at ? -1 : 1));
  return entries;
}
