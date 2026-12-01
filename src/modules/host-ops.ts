import { addDaysIso, enumerateStayNights, getTodayIsoVietnam } from '@/lib/dates';
import { dbQuery, toNum } from '@/lib/db';
import type { SessionUser } from '@/lib/auth/session';
import { listHostServiceRequests, type ServiceRequestStatus, type ServiceRequestView } from '@/modules/stay-extras';

/**
 * Host Operations data (P4).
 *
 * One read model assembled from the existing business tables only:
 * bookings + booking lifecycle confirmations, service_requests, conversations,
 * support_tickets, stay_extension_requests. No parallel task store, no cached
 * counters, no hard-coded demo numbers.
 *
 * Scope rule: every query filters by the signed-in host (stays.host_id or
 * support_tickets.host_id), so a host with several properties only ever sees
 * their own stays, guests, messages and tickets.
 */

export type HostOpsTaskType =
  | 'support_overdue'
  | 'support_open'
  | 'message_unread'
  | 'service_needs_reply'
  | 'service_handover'
  | 'arrival_unconfirmed'
  | 'room_prepare'
  | 'checkout_confirm'
  | 'stay_overrun'
  | 'extension_request';

export type HostOpsPriority = 'critical' | 'high' | 'normal';

export interface HostOpsTask {
  id: string;
  type: HostOpsTaskType;
  priority: HostOpsPriority;
  bookingId: string | null;
  bookingCode: string;
  guestName: string;
  stayTitleEn: string;
  stayTitleVi: string;
  serviceRequestId: string | null;
  serviceNameEn: string;
  serviceNameVi: string;
  supportTicketId: string | null;
  conversationId: string | null;
  subject: string;
  dueAt: string | null;
  createdAt: string;
  overdue: boolean;
}

export interface HostOpsServiceItem {
  id: string;
  nameEn: string;
  nameVi: string;
  status: ServiceRequestStatus;
  quantity: number;
  desiredAt: string | null;
  guestNote: string;
}

export interface HostOpsBooking {
  bookingId: string;
  bookingCode: string;
  stayId: string;
  staySlug: string;
  stayTitleEn: string;
  stayTitleVi: string;
  cityEn: string;
  cityVi: string;
  roomNameEn: string;
  roomNameVi: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestsCount: number;
  adultsCount: number;
  childrenCount: number;
  infantsCount: number;
  petsCount: number;
  stayStatus: string;
  status: string;
  arrivalTime: string | null;
  flightInfo: string;
  arrivalNote: string;
  guestNote: string;
  guestConfirmedAt: string | null;
  hostConfirmedAt: string | null;
  checkoutConfirmedAt: string | null;
  payAtCheckinVnd: number;
  payoutStatus: string;
  exactAddress: string;
  checkinInstructionsEn: string;
  checkinInstructionsVi: string;
  houseRules: string[];
  remainingNights: number | null;
  conversationId: string | null;
  services: HostOpsServiceItem[];
  supportOpen: number;
  extension: { status: string; requestedCheckOut: string; quotedTotalVnd: number } | null;
  /** Set when the extension already holds the room (host approved, guest paying). */
}

export interface HostOpsStay {
  id: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  cityEn: string;
  cityVi: string;
  status: string;
}

export interface HostOperationsData {
  today: string;
  activeStayId: string | null;
  stays: HostOpsStay[];
  summary: {
    arrivalsToday: number;
    departuresToday: number;
    inHouse: number;
    openTasks: number;
    overdueTasks: number;
  };
  todayArrivals: HostOpsBooking[];
  todayDepartures: HostOpsBooking[];
  arriving: HostOpsBooking[];
  inStay: HostOpsBooking[];
  departing: HostOpsBooking[];
  tasks: HostOpsTask[];
  /** P5B: extension requests waiting for the host (decision) or the guest (payment). */
  extensionRequests: HostOpsExtensionRequest[];
}

export interface HostOpsExtensionRequest {
  id: string;
  bookingId: string;
  bookingCode: string;
  guestName: string;
  stayTitleEn: string;
  stayTitleVi: string;
  status: 'pending_host' | 'awaiting_payment';
  oldCheckOut: string;
  requestedCheckOut: string;
  nights: number;
  rentVnd: number;
  feeVnd: number;
  totalVnd: number;
  guestNote: string;
  holdExpiresAt: string | null;
  hostResponseDueAt: string | null;
  createdAt: string;
}

const ACTIVE_STATUSES = [
  'PENDING_HOST_APPROVAL',
  'RESERVED_LOCKED',
  'CHECKED_IN_COMPLETED',
  'confirmed',
  'completed',
];

const ACTIVE_SERVICE_STATUSES: ServiceRequestStatus[] = [
  'pending',
  'awaiting_guest',
  'confirmed',
  'preparing',
];

const PRIORITY_WEIGHT: Record<HostOpsPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
};

function iso(date: string | Date | null): string | null {
  if (!date) return null;
  return (date instanceof Date ? date : new Date(String(date))).toISOString();
}

function dateOnly(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function houseRuleLines(raw: unknown, locale: 'en' | 'vi'): string[] {
  const rules = (raw ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  const quiet = typeof rules.quietHours === 'string' ? rules.quietHours : '';
  if (quiet) out.push(locale === 'vi' ? `Yên tĩnh ${quiet}` : `Quiet hours ${quiet}`);
  if (rules.smokingAllowed === false) out.push(locale === 'vi' ? 'Không hút thuốc' : 'No smoking');
  if (rules.partiesAllowed === false) out.push(locale === 'vi' ? 'Không tổ chức tiệc' : 'No parties');
  if (rules.petsNote) out.push(String(rules.petsNote));
  return out;
}

export async function getHostOperationsData(
  user: SessionUser,
  params: { stayId?: string } = {},
): Promise<HostOperationsData> {
  const today = getTodayIsoVietnam();
  const stayFilter = params.stayId && /^[0-9a-f-]{36}$/i.test(params.stayId) ? params.stayId : null;

  const staysRes = await dbQuery<{
    id: string;
    slug: string;
    title_en: string;
    title_vi: string;
    status: string;
    exact_address: string;
    checkin_instructions_en: string;
    checkin_instructions_vi: string;
    house_rules: unknown;
    destination_name_en: string | null;
    destination_name_vi: string | null;
  }>(
    `SELECT s.id, s.slug, s.title_en, s.title_vi, s.status, s.exact_address,
            s.checkin_instructions_en, s.checkin_instructions_vi, s.house_rules,
            d.name_en AS destination_name_en, d.name_vi AS destination_name_vi
     FROM stays s
     LEFT JOIN destinations d ON d.id = s.destination_id
     WHERE s.host_id = $1
     ORDER BY s.created_at ASC`,
    [user.id],
  );

  const stayMeta = new Map(
    staysRes.rows.map((s) => [
      String(s.id),
      {
        slug: String(s.slug),
        titleEn: String(s.title_en),
        titleVi: String(s.title_vi),
        cityEn: String(s.destination_name_en ?? ''),
        cityVi: String(s.destination_name_vi ?? s.destination_name_en ?? ''),
        exactAddress: String(s.exact_address ?? ''),
        checkinEn: String(s.checkin_instructions_en ?? ''),
        checkinVi: String(s.checkin_instructions_vi ?? ''),
        houseRules: String(s.house_rules ?? ''),
      },
    ]),
  );

  const bookingsRes = await dbQuery<Record<string, unknown>>(
    `SELECT b.id, b.booking_code, b.stay_id, b.room_id, b.status, b.booking_status,
            b.stay_status, b.check_in, b.check_out, b.nights, b.guests_count,
            b.adults_count, b.children_count, b.infants_count, b.pets_count,
            b.guest_note, b.expected_arrival_time, b.arrival_note, b.flight_info,
            b.guest_checkin_confirmed_at, b.host_checkin_confirmed_at,
            b.checkout_confirmed_at, b.no_show_reported_at,
            b.pay_at_checkin_vnd, b.payout_status,
            sr.name_en AS room_name_en, sr.name_vi AS room_name_vi,
            u.id AS guest_id, u.full_name AS guest_name, u.email AS guest_email,
            u.phone AS guest_phone,
            c.id AS conversation_id,
            (SELECT COUNT(*)::int FROM support_tickets t
              WHERE t.booking_id = b.id AND t.status IN ('open','in_progress','waiting_user')) AS support_open
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     JOIN stay_rooms sr ON sr.id = b.room_id
     JOIN users u ON u.id = b.guest_id
     LEFT JOIN conversations c
       ON c.stay_id = b.stay_id AND c.guest_id = b.guest_id AND c.host_id = s.host_id
     WHERE s.host_id = $1
       AND b.status = ANY($2::text[])
       -- Normal window, plus in-house stays that already ran past their
       -- check-out and still need closing (capped to 30 days).
       AND (
         b.check_out >= $3::date - INTERVAL '1 day'
         OR (
           b.stay_status IN ('checked_in', 'in_house')
           AND b.checkout_confirmed_at IS NULL
           AND b.check_out >= $3::date - INTERVAL '30 days'
         )
       )
       AND b.check_in <= $3::date + INTERVAL '21 days'
       AND ($4::uuid IS NULL OR s.id = $4::uuid)
     ORDER BY b.check_in ASC, b.check_out ASC`,
    [user.id, ACTIVE_STATUSES, today, stayFilter],
  );

  const serviceRequests = await listHostServiceRequests(user, stayFilter ? { stayId: stayFilter } : {});
  const servicesByBooking = new Map<string, ServiceRequestView[]>();
  for (const request of serviceRequests) {
    if (!ACTIVE_SERVICE_STATUSES.includes(request.status)) continue;
    const list = servicesByBooking.get(request.bookingId) ?? [];
    list.push(request);
    servicesByBooking.set(request.bookingId, list);
  }

  const convRes = await dbQuery<{
    id: string;
    booking_id: string | null;
    stay_id: string;
    guest_id: string;
    host_unread_count: number;
    last_message_at: string | Date;
    last_message_preview: string;
  }>(
    `SELECT c.id, c.booking_id, c.stay_id, c.guest_id, c.host_unread_count,
            c.last_message_at, c.last_message_preview
     FROM conversations c
     JOIN stays s ON s.id = c.stay_id
     WHERE s.host_id = $1
       AND c.host_unread_count > 0
       AND ($2::uuid IS NULL OR s.id = $2::uuid)
     ORDER BY c.last_message_at ASC`,
    [user.id, stayFilter],
  );

  const supportRes = await dbQuery<{
    id: string;
    ticket_code: string;
    category: string;
    subject: string;
    status: string;
    priority: string;
    sla_due_at: string | Date | null;
    created_at: string | Date;
    booking_id: string | null;
    booking_code: string | null;
    guest_name: string | null;
    stay_id: string | null;
    stay_title_en: string | null;
    stay_title_vi: string | null;
  }>(
    `SELECT t.id, t.ticket_code, t.category, t.subject, t.status, t.priority,
            t.sla_due_at, t.created_at, t.booking_id,
            b.booking_code, gu.full_name AS guest_name,
            t.stay_id, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi
     FROM support_tickets t
     JOIN stays s ON s.id = t.stay_id
     LEFT JOIN bookings b ON b.id = t.booking_id
     LEFT JOIN users gu ON gu.id = t.guest_id
     WHERE t.host_id = $1
       AND t.status IN ('open','in_progress','waiting_user')
       AND ($2::uuid IS NULL OR t.stay_id = $2::uuid)
     ORDER BY t.created_at ASC`,
    [user.id, stayFilter],
  );

  const extensionRes = await dbQuery<{
    booking_id: string;
    status: string;
    requested_check_out: string | Date;
    quoted_total_vnd: string | number;
  }>(
    `SELECT e.booking_id, e.status, e.requested_check_out, e.quoted_total_vnd
     FROM stay_extension_requests e
     JOIN bookings b ON b.id = e.booking_id
     JOIN stays s ON s.id = b.stay_id
     WHERE s.host_id = $1 AND e.status IN ('pending_host','awaiting_payment')`,
    [user.id],
  );
  const extensionByBooking = new Map(
    extensionRes.rows.map((e) => [
      String(e.booking_id),
      {
        status: String(e.status),
        requestedCheckOut: dateOnly(e.requested_check_out),
        quotedTotalVnd: toNum(e.quoted_total_vnd),
      },
    ]),
  );

  const conversationByBooking = new Map<string, string>();
  const conversationByGuestStay = new Map<string, string>();
  for await (const row of convRes.rows) {
    if (row.booking_id) conversationByBooking.set(String(row.booking_id), String(row.id));
  }
  // Unread conversations may not carry a booking id (inquiry threads): map by stay+guest.
  const allConvRes = await dbQuery<{ id: string; booking_id: string | null; stay_id: string; guest_id: string }>(
    `SELECT c.id, c.booking_id, c.stay_id, c.guest_id
     FROM conversations c JOIN stays s ON s.id = c.stay_id
     WHERE s.host_id = $1`,
    [user.id],
  );
  for (const row of allConvRes.rows) {
    if (row.booking_id) conversationByBooking.set(String(row.booking_id), String(row.id));
    conversationByGuestStay.set(`${row.stay_id}:${row.guest_id}`, String(row.id));
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const soon = addDaysIso(today, 2);

  const bookings: HostOpsBooking[] = bookingsRes.rows.map((b) => {
    const bookingId = String(b.id);
    const stayId = String(b.stay_id);
    const guestId = String(b.guest_id);
    const meta = stayMeta.get(stayId);
    const checkOut = dateOnly(b.check_out as string | Date);
    const services = (servicesByBooking.get(bookingId) ?? []).map((s) => ({
      id: s.id,
      nameEn: String(s.snapshot.nameEn ?? s.snapshot.nameVi ?? 'Service'),
      nameVi: String(s.snapshot.nameVi ?? s.snapshot.nameEn ?? 'Dịch vụ'),
      status: s.status,
      quantity: s.quantity,
      desiredAt: s.desiredAt,
      guestNote: s.guestNote,
    }));
    return {
      bookingId,
      bookingCode: String(b.booking_code),
      stayId,
      staySlug: meta?.slug ?? '',
      stayTitleEn: meta?.titleEn ?? '',
      stayTitleVi: meta?.titleVi ?? '',
      cityEn: meta?.cityEn ?? '',
      cityVi: meta?.cityVi ?? '',
      roomNameEn: String(b.room_name_en ?? ''),
      roomNameVi: String(b.room_name_vi ?? ''),
      guestName: String(b.guest_name ?? ''),
      guestEmail: String(b.guest_email ?? ''),
      guestPhone: String(b.guest_phone ?? ''),
      checkIn: dateOnly(b.check_in as string | Date),
      checkOut,
      nights: toNum(b.nights),
      guestsCount: toNum(b.guests_count, 1),
      adultsCount: toNum(b.adults_count, 0) || toNum(b.guests_count, 1),
      childrenCount: toNum(b.children_count, 0),
      infantsCount: toNum(b.infants_count, 0),
      petsCount: toNum(b.pets_count, 0),
      stayStatus: String(b.stay_status ?? 'upcoming'),
      status: String(b.status),
      arrivalTime: b.expected_arrival_time ? String(b.expected_arrival_time).slice(0, 5) : null,
      flightInfo: String(b.flight_info ?? ''),
      arrivalNote: String(b.arrival_note ?? ''),
      guestNote: String(b.guest_note ?? ''),
      guestConfirmedAt: iso(b.guest_checkin_confirmed_at as string | Date | null),
      hostConfirmedAt: iso(b.host_checkin_confirmed_at as string | Date | null),
      checkoutConfirmedAt: iso(b.checkout_confirmed_at as string | Date | null),
      payAtCheckinVnd: toNum(b.pay_at_checkin_vnd),
      payoutStatus: String(b.payout_status ?? ''),
      exactAddress: meta?.exactAddress ?? '',
      checkinInstructionsEn: meta?.checkinEn ?? '',
      checkinInstructionsVi: meta?.checkinVi ?? '',
      houseRules: houseRuleLines(
        (() => {
          try {
            return JSON.parse(meta?.houseRules || '{}');
          } catch {
            return {};
          }
        })(),
        'vi',
      ),
      remainingNights: checkOut > today ? enumerateStayNights(today, checkOut).length : 0,
      conversationId:
        conversationByBooking.get(bookingId) ?? conversationByGuestStay.get(`${stayId}:${guestId}`) ?? null,
      services,
      supportOpen: toNum(b.support_open),
      extension: extensionByBooking.get(bookingId) ?? null,
    };
  });

  const isUpcoming = (b: HostOpsBooking) => b.stayStatus === 'upcoming';
  const isInHouse = (b: HostOpsBooking) => b.stayStatus === 'checked_in' || b.stayStatus === 'in_house';

  const todayArrivals = bookings.filter((b) => b.checkIn === today && isUpcoming(b));
  const todayDepartures = bookings.filter((b) => b.checkOut === today && isInHouse(b));

  // Arriving: not yet checked in, arrival today or within 14 days.
  const arriving = bookings
    .filter((b) => isUpcoming(b) && b.checkIn >= today && b.checkIn <= addDaysIso(today, 14))
    .slice(0, 12);

  // Departing comes first for guests whose stay ends within 2 days, so the same
  // stay never appears in both "in stay" and "departing".
  const departing = bookings.filter(
    (b) => isInHouse(b) && b.checkOut >= today && b.checkOut <= soon,
  );
  // A guest past check-out without a closed stay stays "in house" (and is flagged
  // as an overrun) until the host confirms the check-out, so it is never nowhere.
  const inStay = bookings.filter(
    (b) => isInHouse(b) && (b.checkOut > soon || b.checkOut < today),
  );

  const tasks: HostOpsTask[] = [];
  const bookingById = new Map(bookings.map((b) => [b.bookingId, b]));

  const pushTask = (task: Omit<HostOpsTask, 'overdue'> & { overdue?: boolean }) => {
    tasks.push({ ...task, overdue: task.overdue ?? Boolean(task.dueAt && task.dueAt < nowIso) });
  };

  const bookingFields = (bookingId: string | null) => {
    const booking = bookingId ? bookingById.get(bookingId) : undefined;
    return {
      bookingId: bookingId,
      bookingCode: booking?.bookingCode ?? '',
      guestName: booking?.guestName ?? '',
      stayTitleEn: booking?.stayTitleEn ?? '',
      stayTitleVi: booking?.stayTitleVi ?? '',
      conversationId: booking?.conversationId ?? null,
    };
  };

  for (const ticket of supportRes.rows) {
    const priority: HostOpsPriority =
      ticket.priority === 'urgent' || ticket.priority === 'high'
        ? 'critical'
        : ticket.sla_due_at && iso(ticket.sla_due_at)! < nowIso
          ? 'critical'
          : 'high';
    pushTask({
      id: `support:${ticket.id}`,
      type: ticket.sla_due_at && iso(ticket.sla_due_at)! < nowIso ? 'support_overdue' : 'support_open',
      priority,
      ...bookingFields(ticket.booking_id ? String(ticket.booking_id) : null),
      serviceRequestId: null,
      serviceNameEn: '',
      serviceNameVi: '',
      supportTicketId: String(ticket.id),
      subject: String(ticket.subject ?? ''),
      dueAt: iso(ticket.sla_due_at),
      createdAt: iso(ticket.created_at) ?? nowIso,
    });
  }

  for (const conv of convRes.rows) {
    const fields = bookingFields(conv.booking_id ? String(conv.booking_id) : null);
    const lastAt = iso(conv.last_message_at);
    const ageHours = lastAt ? (now - new Date(lastAt).getTime()) / 3_600_000 : 0;
    pushTask({
      id: `message:${conv.id}`,
      type: 'message_unread',
      priority: ageHours >= 12 ? 'critical' : 'high',
      ...fields,
      conversationId: String(conv.id),
      serviceRequestId: null,
      serviceNameEn: '',
      serviceNameVi: '',
      supportTicketId: null,
      subject: String(conv.last_message_preview ?? ''),
      dueAt: lastAt ? new Date(new Date(lastAt).getTime() + 24 * 3_600_000).toISOString() : null,
      createdAt: lastAt ?? nowIso,
    });
    if (fields.bookingId) {
      const booking = bookingById.get(fields.bookingId);
      if (booking) booking.conversationId = String(conv.id);
    }
  }

  for (const request of serviceRequests) {
    if (!ACTIVE_SERVICE_STATUSES.includes(request.status)) continue;
    const booking = bookingById.get(request.bookingId);
    if (!booking) continue;
    const nameEn = String(request.snapshot.nameEn ?? request.snapshot.nameVi ?? 'Service');
    const nameVi = String(request.snapshot.nameVi ?? request.snapshot.nameEn ?? 'Dịch vụ');
    const needsReply = request.status === 'pending';
    const handoverDue =
      request.desiredAt ??
      (booking.checkIn === today ? `${today}T12:00:00.000Z` : null);
    pushTask({
      id: `service:${request.id}`,
      type: needsReply ? 'service_needs_reply' : 'service_handover',
      priority: needsReply ? 'high' : 'normal',
      ...bookingFields(request.bookingId),
      serviceRequestId: request.id,
      serviceNameEn: nameEn,
      serviceNameVi: nameVi,
      supportTicketId: null,
      subject: nameEn,
      dueAt: needsReply
        ? new Date(new Date(request.createdAt).getTime() + 24 * 3_600_000).toISOString()
        : handoverDue,
      createdAt: request.createdAt,
    });
  }

  for (const booking of bookings) {
    // A pending request on a stay that is already closed is history, not work.
    if (
      booking.extension?.status === 'pending_host' &&
      !booking.checkoutConfirmedAt &&
      (isInHouse(booking) || isUpcoming(booking))
    ) {
      pushTask({
        id: `extension:${booking.bookingId}`,
        type: 'extension_request',
        priority: 'high',
        ...bookingFields(booking.bookingId),
        serviceRequestId: null,
        serviceNameEn: '',
        serviceNameVi: '',
        supportTicketId: null,
        subject: '',
        dueAt: null,
        createdAt: nowIso,
      });
    }

    if (isUpcoming(booking) && booking.checkIn <= addDaysIso(today, 1)) {
      if (!booking.arrivalTime && !booking.guestConfirmedAt) {
        pushTask({
          id: `arrival:${booking.bookingId}`,
          type: 'arrival_unconfirmed',
          priority: booking.checkIn === today ? 'high' : 'normal',
          ...bookingFields(booking.bookingId),
          serviceRequestId: null,
          serviceNameEn: '',
          serviceNameVi: '',
          supportTicketId: null,
          subject: '',
          dueAt: `${booking.checkIn}T05:00:00.000Z`,
          createdAt: nowIso,
        });
      }
      if (!booking.hostConfirmedAt) {
        pushTask({
          id: `prepare:${booking.bookingId}`,
          type: 'room_prepare',
          priority: booking.checkIn === today ? 'critical' : 'high',
          ...bookingFields(booking.bookingId),
          serviceRequestId: null,
          serviceNameEn: '',
          serviceNameVi: '',
          supportTicketId: null,
          subject: '',
          dueAt: `${booking.checkIn}T05:00:00.000Z`,
          createdAt: nowIso,
        });
      }
    }

    if (isInHouse(booking) && booking.checkOut === today && !booking.checkoutConfirmedAt) {
      pushTask({
        id: `checkout:${booking.bookingId}`,
        type: 'checkout_confirm',
        priority: 'high',
        ...bookingFields(booking.bookingId),
        serviceRequestId: null,
        serviceNameEn: '',
        serviceNameVi: '',
        supportTicketId: null,
        subject: '',
        dueAt: `${booking.checkOut}T05:00:00.000Z`,
        createdAt: nowIso,
      });
    }

    // Stay ran past its checkout date without a confirmed check-out.
    if (isInHouse(booking) && booking.checkOut < today && !booking.checkoutConfirmedAt) {
      pushTask({
        id: `overrun:${booking.bookingId}`,
        type: 'stay_overrun',
        priority: 'critical',
        ...bookingFields(booking.bookingId),
        serviceRequestId: null,
        serviceNameEn: '',
        serviceNameVi: '',
        supportTicketId: null,
        subject: '',
        dueAt: `${booking.checkOut}T05:00:00.000Z`,
        createdAt: nowIso,
      });
    }
  }

  tasks.sort((a, b) => {
    const byPriority = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
    if (byPriority !== 0) return byPriority;
    if (a.dueAt && b.dueAt) return a.dueAt < b.dueAt ? -1 : a.dueAt > b.dueAt ? 1 : 0;
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return a.createdAt < b.createdAt ? -1 : 1;
  });

  const extensionRequestsRes = await dbQuery<Record<string, unknown>>(
    `SELECT e.id, e.booking_id, e.status, e.old_check_out, e.requested_check_out,
            e.extension_nights, e.rent_vnd, e.fee_vnd, e.quoted_total_vnd, e.guest_note,
            e.hold_expires_at, e.host_response_due_at, e.created_at,
            b.booking_code, b.check_in, s.title_en AS stay_title_en, s.title_vi AS stay_title_vi,
            g.full_name AS guest_name
     FROM stay_extension_requests e
     JOIN bookings b ON b.id = e.booking_id
     JOIN stays s ON s.id = b.stay_id
     JOIN users g ON g.id = b.guest_id
     WHERE s.host_id = $1
       AND e.status IN ('pending_host', 'awaiting_payment')
       AND ($2::uuid IS NULL OR s.id = $2::uuid)
     ORDER BY CASE e.status WHEN 'pending_host' THEN 0 ELSE 1 END, e.created_at ASC`,
    [user.id, stayFilter],
  );

  return {
    today,
    activeStayId: stayFilter,
    stays: staysRes.rows.map((s) => ({
      id: String(s.id),
      slug: String(s.slug),
      titleEn: String(s.title_en),
      titleVi: String(s.title_vi),
      cityEn: String(s.destination_name_en ?? ''),
      cityVi: String(s.destination_name_vi ?? s.destination_name_en ?? ''),
      status: String(s.status),
    })),
    summary: {
      arrivalsToday: todayArrivals.length,
      departuresToday: todayDepartures.length,
      inHouse: bookings.filter((b) => isInHouse(b)).length,
      openTasks: tasks.length,
      overdueTasks: tasks.filter((t) => t.overdue).length,
    },
    todayArrivals,
    todayDepartures,
    arriving,
    inStay,
    departing,
    tasks,
    extensionRequests: extensionRequestsRes.rows.map((e) => ({
      id: String(e.id),
      bookingId: String(e.booking_id),
      bookingCode: String(e.booking_code ?? ''),
      guestName: String(e.guest_name ?? ''),
      stayTitleEn: String(e.stay_title_en ?? ''),
      stayTitleVi: String(e.stay_title_vi ?? ''),
      status: String(e.status) === 'awaiting_payment' ? 'awaiting_payment' : 'pending_host',
      oldCheckOut: dateOnly(e.old_check_out as string | Date),
      requestedCheckOut: dateOnly(e.requested_check_out as string | Date),
      nights: toNum(e.extension_nights),
      rentVnd: toNum(e.rent_vnd),
      feeVnd: toNum(e.fee_vnd),
      totalVnd: toNum(e.quoted_total_vnd),
      guestNote: String(e.guest_note ?? ''),
      holdExpiresAt: iso(e.hold_expires_at as string | Date | null),
      hostResponseDueAt: iso(e.host_response_due_at as string | Date | null),
      createdAt: iso(e.created_at as string | Date) ?? nowIso,
    })),
  };
}
