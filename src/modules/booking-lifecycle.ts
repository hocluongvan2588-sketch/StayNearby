import { dbTransaction, type DbClient } from '@/lib/db';
import { AppError } from '@/lib/errors';
import type { SessionUser } from '@/lib/auth/session';
import { getTodayIsoVietnam } from '@/lib/dates';
import { logBookingEventTx } from '@/modules/bookings';
import {
  dispatchBookingNotifications,
  queueBookingNotificationTx,
} from '@/modules/notification-outbox';

/**
 * Stay journey state machine (Guest Journey & Host Operations P1).
 *
 * Rules enforced here:
 * - Check-in and check-out are SEPARATE transitions; the calendar date never
 *   confirms anything by itself (no auto check-in / no auto checkout).
 * - Every transition is permission-checked (guest / host / admin), runs in a
 *   transaction with a row lock + optimistic stay_status guard (concurrency),
 *   and is written to booking_events (audit).
 * - Action-driven notifications are dispatched immediately (never via cron).
 */

export type StayJourneyStage =
  | 'upcoming'
  | 'checked_in'
  | 'in_house'
  | 'checked_out'
  | 'no_show';

interface JourneyBookingRow extends Record<string, unknown> {
  id: string;
  guest_id: string;
  stay_id: string;
  status: string;
  booking_status: string;
  stay_status: StayJourneyStage;
  check_in: string;
  check_out: string;
  guest_checkin_confirmed_at: string | null;
  host_checkin_confirmed_at: string | null;
  checkout_confirmed_at: string | null;
  no_show_reported_at: string | null;
  expected_arrival_time: string | null;
  host_id: string;
  booking_code: string;
  guest_email: string;
  host_email: string;
  guest_locale: string;
  host_locale: string;
}

const LOAD_SQL = `
  SELECT b.id, b.guest_id, b.stay_id, b.status, b.booking_status, b.stay_status,
         b.check_in, b.check_out,
         b.guest_checkin_confirmed_at, b.host_checkin_confirmed_at,
         b.checkout_confirmed_at, b.no_show_reported_at, b.expected_arrival_time,
         b.booking_code,
         s.host_id,
         g.email AS guest_email, g.preferred_locale AS guest_locale,
         h.email AS host_email, h.preferred_locale AS host_locale
  FROM bookings b
  JOIN stays s ON s.id = b.stay_id
  JOIN users g ON g.id = b.guest_id
  JOIN users h ON h.id = s.host_id
  WHERE b.id = $1
  FOR UPDATE OF b`;

/** DB drivers may hand back `date` columns as Date objects — normalise to YYYY-MM-DD. */
function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val ?? '').slice(0, 10);
}

function toIsoTime(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    // TIME columns come back as 1970-01-01T HH:MM:SS when mapped to Date.
    return val.toISOString().slice(11, 16);
  }
  return String(val).slice(0, 5);
}

async function loadBooking(tx: DbClient, bookingId: string): Promise<JourneyBookingRow> {
  const res = await tx.query<JourneyBookingRow>(LOAD_SQL, [bookingId]);
  const row = res.rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Booking not found.');
  return row;
}

function assertActionable(b: JourneyBookingRow) {
  const deadLegacy = ['cancelled', 'PENDING_PAYMENT', 'REFUNDED_WIFI_MISMATCH'];
  const deadAxis = ['cancelled', 'expired', 'pending_payment'];
  if (deadLegacy.includes(b.status) || deadAxis.includes(b.booking_status)) {
    throw new AppError('CONFLICT', 'This booking is no longer active.');
  }
  if (b.status !== 'RESERVED_LOCKED' && b.status !== 'confirmed') {
    throw new AppError('CONFLICT', 'This booking is not confirmed yet.');
  }
}

function assertGuest(b: JourneyBookingRow, actor: SessionUser) {
  if (actor.role !== 'admin' && b.guest_id !== actor.id) {
    throw new AppError('FORBIDDEN', 'Only the booked guest can do this.');
  }
}

function assertHost(b: JourneyBookingRow, actor: SessionUser) {
  if (actor.role !== 'admin' && b.host_id !== actor.id) {
    throw new AppError('FORBIDDEN', 'Only the property host or admin can do this.');
  }
}

function localeOf(raw: unknown): 'vi' | 'en' {
  return raw === 'vi' ? 'vi' : 'en';
}

/**
 * Queues an action-driven notification inside the business transaction.
 * The email itself is sent AFTER commit by the outbox, so a provider failure
 * can never roll back a check-in / check-out / no-show. Returns the outbox id.
 */
async function recordImmediateNotification(
  tx: DbClient,
  params: {
    bookingId: string;
    recipientRole: 'guest' | 'host';
    contact: string;
    locale: 'vi' | 'en';
    kind: string;
    dedupeKey: string;
    subject: string;
    html: string;
    payload: Record<string, unknown>;
  },
): Promise<string | null> {
  return queueBookingNotificationTx(tx, {
    bookingId: params.bookingId,
    recipientRole: params.recipientRole,
    contact: params.contact,
    locale: params.locale,
    kind: params.kind,
    dedupeKey: params.dedupeKey,
    subject: params.subject,
    html: params.html,
    // The outbox stores the rendered email body so retries are byte-identical.
    payload: { ...params.payload, html: params.html },
  });
}

function journeyEmail(title: string, lines: string[], ctaNote?: string): string {
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#17221E">
    <h2 style="margin:0 0 12px;font-size:20px">${title}</h2>
    ${lines.map((l) => `<p style="margin:8px 0;font-size:14px;line-height:1.5">${l}</p>`).join('')}
    ${ctaNote ? `<p style="margin:16px 0 0;font-size:13px;color:#53635D">${ctaNote}</p>` : ''}
    <p style="margin:24px 0 0;font-size:12px;color:#8A9691">VietNomad Stays</p>
  </div>`;
}

// ---------------------------------------------------------------------------
// Check-in (explicit, two-sided)
// ---------------------------------------------------------------------------

export async function confirmStayCheckIn(
  actor: SessionUser,
  bookingId: string,
  side?: 'guest' | 'host',
): Promise<{
  bookingId: string;
  side: 'guest' | 'host';
  stayStatus: StayJourneyStage;
  guestConfirmedAt: string | null;
  hostConfirmedAt: string | null;
}> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');

  const resolvedSide: 'guest' | 'host' =
    actor.role === 'admin'
      ? side ?? 'host'
      : side && side !== (actor.role === 'nomad' ? 'guest' : 'host')
        ? (() => {
            throw new AppError('FORBIDDEN', 'Confirming on behalf of the other party is not allowed.');
          })()
        : actor.role === 'nomad'
          ? 'guest'
          : 'host';

  const queuedNotifications: Array<string | null> = [];
  const result = await dbTransaction(async (tx) => {
    const b = await loadBooking(tx, bookingId);
    if (b.stay_status === 'no_show' || b.stay_status === 'checked_out') {
      throw new AppError('CONFLICT', `Stay is already ${b.stay_status}.`);
    }
    assertActionable(b);
    if (resolvedSide === 'guest') assertGuest(b, actor);
    else assertHost(b, actor);

    const alreadyByThisSide =
      resolvedSide === 'guest' ? b.guest_checkin_confirmed_at : b.host_checkin_confirmed_at;
    if (alreadyByThisSide) {
      // Idempotent retry: return current state without re-writing.
      return {
        bookingId: b.id,
        side: resolvedSide,
        stayStatus: b.stay_status,
        guestConfirmedAt: b.guest_checkin_confirmed_at,
        hostConfirmedAt: b.host_checkin_confirmed_at,
      };
    }

    const now = new Date().toISOString();
    const guestAt = resolvedSide === 'guest' ? now : b.guest_checkin_confirmed_at;
    const hostAt = resolvedSide === 'host' ? now : b.host_checkin_confirmed_at;
    const nextStatus: StayJourneyStage = guestAt && hostAt ? 'in_house' : 'checked_in';

    // Optimistic concurrency: only advance from a journey state we saw under
    // the row lock; a concurrent transition makes this a CONFLICT.
    const upd = await tx.query<{ stay_status: StayJourneyStage }>(
      `UPDATE bookings
       SET stay_status = $2,
           guest_checkin_confirmed_at = $3,
           host_checkin_confirmed_at = $4,
           payout_status = CASE
             WHEN $5::boolean THEN 'paid'::text
             ELSE payout_status
           END
       WHERE id = $1
         AND stay_status IN ('upcoming', 'checked_in')
       RETURNING stay_status`,
      [
        b.id,
        nextStatus,
        guestAt,
        hostAt,
        resolvedSide === 'host', // host handover records direct rent settlement
      ],
    );
    if (!upd.rows[0]) {
      throw new AppError('CONFLICT', 'The stay status changed concurrently. Please retry.');
    }

    if (resolvedSide === 'host') {
      await tx.query(
        `UPDATE host_payouts
         SET status = 'paid', paid_at = NOW(), updated_at = NOW()
         WHERE booking_id = $1 AND status <> 'paid'`,
        [b.id],
      );
    }

    await logBookingEventTx(tx, {
      bookingId: b.id,
      actorUserId: actor.id,
      actorRole: actor.role === 'admin' ? 'admin' : 'host',
      eventType: resolvedSide === 'guest' ? 'guest_checkin_confirmed' : 'host_checkin_confirmed',
      summary:
        resolvedSide === 'guest'
          ? 'Guest confirmed arrival at the property.'
          : 'Host handed over the property and recorded direct rent settlement.',
      metadata: { stayStatus: nextStatus },
    });

    // Immediate notification to the OTHER party (not cron-driven).
    if (resolvedSide === 'guest') {
      queuedNotifications.push(await recordImmediateNotification(tx, {
        bookingId: b.id,
        recipientRole: 'host',
        contact: b.host_email,
        locale: localeOf(b.host_locale),
        kind: 'action_checkin_confirmed',
        dedupeKey: `action:checkin:guest:${b.id}`,
        subject:
          localeOf(b.host_locale) === 'vi'
            ? `[${b.booking_code}] Khách đã xác nhận nhận phòng`
            : `[${b.booking_code}] Guest confirmed check-in`,
        html:
          localeOf(b.host_locale) === 'vi'
            ? journeyEmail('Khách đã xác nhận nhận phòng', [
                `Mã đặt phòng: <strong>${b.booking_code}</strong>`,
                `Khách xác nhận đã đến nơi. Vui lòng hỗ trợ nếu cần.`,
              ])
            : journeyEmail('Guest confirmed check-in', [
                `Booking: <strong>${b.booking_code}</strong>`,
                `The guest has confirmed arrival. Please assist if anything is needed.`,
              ]),
        payload: { bookingCode: b.booking_code, stayStatus: nextStatus },
      }));
    } else {
      queuedNotifications.push(await recordImmediateNotification(tx, {
        bookingId: b.id,
        recipientRole: 'guest',
        contact: b.guest_email,
        locale: localeOf(b.guest_locale),
        kind: 'action_checkin_confirmed',
        dedupeKey: `action:checkin:host:${b.id}`,
        subject:
          localeOf(b.guest_locale) === 'vi'
            ? `[${b.booking_code}] Chủ nhà đã bàn giao chỗ ở`
            : `[${b.booking_code}] Host handed over the property`,
        html:
          localeOf(b.guest_locale) === 'vi'
            ? journeyEmail('Chủ nhà đã xác nhận bàn giao', [
                `Mã đặt phòng: <strong>${b.booking_code}</strong>`,
                `Chủ nhà đã chuẩn bị xong và xác nhận bàn giao. Tiền thuê được thu trực tiếp tại chỗ ở theo thỏa thuận.`,
                `Hãy xác nhận của bạn (nếu chưa) để hoàn tất bước nhận phòng.`,
              ])
            : journeyEmail('Host confirmed the handover', [
                `Booking: <strong>${b.booking_code}</strong>`,
                `The host has prepared the property and confirmed handover. Rent is collected directly at the property as agreed.`,
                `Please confirm your side (if not yet) to complete check-in.`,
              ]),
        payload: { bookingCode: b.booking_code, stayStatus: nextStatus },
      }));
    }

    return {
      bookingId: b.id,
      side: resolvedSide,
      stayStatus: upd.rows[0].stay_status,
      guestConfirmedAt: guestAt,
      hostConfirmedAt: hostAt,
    };
  });
  await dispatchBookingNotifications(queuedNotifications);
  return result;
}

// ---------------------------------------------------------------------------
// Check-out (host/admin; never derived from the date)
// ---------------------------------------------------------------------------

export async function confirmStayCheckOut(actor: SessionUser, bookingId: string): Promise<{
  bookingId: string;
  stayStatus: StayJourneyStage;
  checkoutConfirmedAt: string;
}> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');

  const queuedNotifications: Array<string | null> = [];
  const result = await dbTransaction(async (tx) => {
    const b = await loadBooking(tx, bookingId);
    assertHost(b, actor);
    if (b.stay_status === 'checked_out') {
      // Idempotent retry of an already-completed checkout.
      return {
        bookingId: b.id,
        stayStatus: 'checked_out' as const,
        checkoutConfirmedAt: b.checkout_confirmed_at ?? new Date().toISOString(),
      };
    }
    assertActionable(b);

    if (b.stay_status !== 'checked_in' && b.stay_status !== 'in_house') {
      throw new AppError(
        'CONFLICT',
        b.stay_status === 'upcoming'
          ? 'The guest has not been checked in yet.'
          : `Stay is already ${b.stay_status}.`,
      );
    }

    const nowIso = new Date().toISOString();
    const upd = await tx.query<{ stay_status: StayJourneyStage }>(
      `UPDATE bookings
       SET stay_status = 'checked_out',
           checkout_confirmed_at = $2,
           status = 'CHECKED_IN_COMPLETED',
           booking_status = 'confirmed',
           payout_status = 'paid'
       WHERE id = $1
         AND stay_status IN ('checked_in', 'in_house')
       RETURNING stay_status`,
      [b.id, nowIso],
    );
    if (!upd.rows[0]) {
      throw new AppError('CONFLICT', 'The stay status changed concurrently. Please retry.');
    }

    await tx.query(
      `UPDATE host_payouts
       SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
       WHERE booking_id = $1 AND status <> 'paid'`,
      [b.id],
    );

    await logBookingEventTx(tx, {
      bookingId: b.id,
      actorUserId: actor.id,
      actorRole: actor.role === 'admin' ? 'admin' : 'host',
      eventType: 'stay_checked_out',
      summary: 'Host received the property back and closed the stay.',
      metadata: { stayStatus: 'checked_out' },
    });

    queuedNotifications.push(await recordImmediateNotification(tx, {
      bookingId: b.id,
      recipientRole: 'guest',
      contact: b.guest_email,
      locale: localeOf(b.guest_locale),
      kind: 'action_checkout_confirmed',
      dedupeKey: `action:checkout:${b.id}`,
      subject:
        localeOf(b.guest_locale) === 'vi'
          ? `[${b.booking_code}] Kỳ lưu trú đã hoàn thành`
          : `[${b.booking_code}] Stay completed`,
      html:
        localeOf(b.guest_locale) === 'vi'
          ? journeyEmail('Cảm ơn bạn đã lưu trú cùng VietNomad', [
              `Mã đặt phòng: <strong>${b.booking_code}</strong>`,
              `Chủ nhà đã xác nhận nhận lại phòng. Kỳ lưu trú được ghi nhận hoàn thành.`,
            ], 'Hãy đánh giá chỗ ở để giúp cộng đồng VietNomad.')
          : journeyEmail('Thanks for staying with VietNomad', [
              `Booking: <strong>${b.booking_code}</strong>`,
              `The host has received the property back. Your stay is recorded as completed.`,
            ], 'Please consider reviewing the stay to help the VietNomad community.'),
      payload: { bookingCode: b.booking_code, stayStatus: 'checked_out' },
    }));

    return { bookingId: b.id, stayStatus: 'checked_out' as const, checkoutConfirmedAt: nowIso };
  });
  await dispatchBookingNotifications(queuedNotifications);
  return result;
}

// ---------------------------------------------------------------------------
// No-show (explicit report by host/admin — never automatic)
// ---------------------------------------------------------------------------

export async function reportNoShow(
  actor: SessionUser,
  bookingId: string,
  note: string,
): Promise<{ bookingId: string; stayStatus: StayJourneyStage }> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');
  const trimmed = (note ?? '').trim();
  if (trimmed.length < 4) {
    throw new AppError('VALIDATION_ERROR', 'A short note is required to report a no-show.');
  }

  const queuedNotifications: Array<string | null> = [];
  const result = await dbTransaction(async (tx) => {
    const b = await loadBooking(tx, bookingId);
    assertActionable(b);
    assertHost(b, actor);

    if (b.stay_status !== 'upcoming') {
      throw new AppError('CONFLICT', `Stay is already ${b.stay_status}.`);
    }
    // Reportable from the check-in date onward (host knows on the ground);
    // admins may report at any time while the stay is still upcoming.
    if (actor.role !== 'admin' && getTodayIsoVietnam() < toIsoDate(b.check_in)) {
      throw new AppError('CONFLICT', 'No-show can only be reported on or after the check-in date.');
    }

    const upd = await tx.query<{ stay_status: StayJourneyStage }>(
      `UPDATE bookings
       SET stay_status = 'no_show',
           no_show_reported_at = NOW(),
           no_show_note = $2
       WHERE id = $1 AND stay_status = 'upcoming'
       RETURNING stay_status`,
      [b.id, trimmed],
    );
    if (!upd.rows[0]) {
      throw new AppError('CONFLICT', 'The stay status changed concurrently. Please retry.');
    }

    await logBookingEventTx(tx, {
      bookingId: b.id,
      actorUserId: actor.id,
      actorRole: actor.role === 'admin' ? 'admin' : 'host',
      eventType: 'no_show_reported',
      summary: `No-show reported: ${trimmed}`,
      metadata: { stayStatus: 'no_show' },
    });

    queuedNotifications.push(await recordImmediateNotification(tx, {
      bookingId: b.id,
      recipientRole: 'guest',
      contact: b.guest_email,
      locale: localeOf(b.guest_locale),
      kind: 'action_no_show',
      dedupeKey: `action:no_show:${b.id}`,
      subject:
        localeOf(b.guest_locale) === 'vi'
          ? `[${b.booking_code}] Ghi nhận không nhận phòng`
          : `[${b.booking_code}] No-show recorded`,
      html:
        localeOf(b.guest_locale) === 'vi'
          ? journeyEmail('Không ghi nhận bạn nhận phòng', [
              `Mã đặt phòng: <strong>${b.booking_code}</strong>`,
              `Chủ nhà báo không ghi nhận khách nhận phòng theo lịch ${toIsoDate(b.check_in)}.`,
              `Nếu bạn cần hỗ trợ hoặc cho rằng có sự hiểu lầm, hãy liên hệ VietNomad ngay.`,
            ])
          : journeyEmail('No-show recorded for your booking', [
              `Booking: <strong>${b.booking_code}</strong>`,
              `The host reported that the stay did not begin on ${toIsoDate(b.check_in)}.`,
              `If this is a misunderstanding or you need help, contact VietNomad right away.`,
            ]),
      payload: { bookingCode: b.booking_code, stayStatus: 'no_show' },
    }));

    return { bookingId: b.id, stayStatus: 'no_show' as const };
  });
  await dispatchBookingNotifications(queuedNotifications);
  return result;
}

// ---------------------------------------------------------------------------
// Arrival information (guest provides ahead of check-in)
// ---------------------------------------------------------------------------

export async function recordArrivalInfo(
  actor: SessionUser,
  bookingId: string,
  input: {
    expectedArrivalTime?: string | null;
    arrivalNote?: string | null;
    flightInfo?: string | null;
  },
): Promise<{ bookingId: string }> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');

  const time = input.expectedArrivalTime?.trim() || null;
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new AppError('VALIDATION_ERROR', 'Expected arrival time must be HH:MM.');
  }
  const arrivalNote = (input.arrivalNote ?? '').trim().slice(0, 500);
  const flightInfo = (input.flightInfo ?? '').trim().slice(0, 200);

  return dbTransaction(async (tx) => {
    const b = await loadBooking(tx, bookingId);
    assertActionable(b);
    assertGuest(b, actor);
    if (b.stay_status !== 'upcoming' && b.stay_status !== 'checked_in') {
      throw new AppError('CONFLICT', 'Arrival details can no longer be changed for this stay.');
    }

    await tx.query(
      `UPDATE bookings
       SET expected_arrival_time = COALESCE($2, expected_arrival_time),
           arrival_note = CASE WHEN $3::text IS NOT NULL THEN $3 ELSE arrival_note END,
           flight_info = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE flight_info END
       WHERE id = $1`,
      [b.id, time, input.arrivalNote === undefined ? null : arrivalNote, input.flightInfo === undefined ? null : flightInfo],
    );

    await logBookingEventTx(tx, {
      bookingId: b.id,
      actorUserId: actor.id,
      actorRole: actor.role === 'admin' ? 'admin' : 'guest',
      eventType: 'arrival_info_updated',
      summary: 'Guest updated expected arrival details.',
      metadata: {
        expectedArrivalTime: time ?? undefined,
        hasFlightInfo: Boolean(flightInfo),
        hasNote: Boolean(arrivalNote),
      },
    });

    return { bookingId: b.id };
  });
}

// ---------------------------------------------------------------------------
// Read model — journey stage + available actions (for My Trips / host UI)
// ---------------------------------------------------------------------------

export interface StayJourneyView {
  bookingId: string;
  stage: StayJourneyStage;
  checkIn: string;
  checkOut: string;
  guestConfirmed: boolean;
  hostConfirmed: boolean;
  checkoutConfirmed: boolean;
  expectedArrivalTime: string | null;
  actions: {
    guest: Array<'confirm_checkin' | 'update_arrival'>;
    host: Array<'confirm_checkin' | 'confirm_checkout' | 'report_no_show'>;
  };
}

export async function getStayJourney(
  actor: SessionUser,
  bookingId: string,
): Promise<StayJourneyView> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');
  return dbTransaction(async (tx) => {
    const b = await loadBooking(tx, bookingId);
    if (actor.role !== 'admin' && b.guest_id !== actor.id && b.host_id !== actor.id) {
      throw new AppError('FORBIDDEN', 'You cannot view this stay journey.');
    }
    const active =
      b.status === 'RESERVED_LOCKED' ||
      b.status === 'confirmed' ||
      b.booking_status === 'confirmed';
    const guestActions: StayJourneyView['actions']['guest'] = [];
    const hostActions: StayJourneyView['actions']['host'] = [];
    const stage: StayJourneyStage = b.stay_status;
    if (active && (stage === 'upcoming' || stage === 'checked_in' || stage === 'in_house')) {
      if (!b.guest_checkin_confirmed_at) guestActions.push('confirm_checkin');
      if (stage === 'upcoming') guestActions.push('update_arrival');
      if (!b.host_checkin_confirmed_at) hostActions.push('confirm_checkin');
      if (stage === 'upcoming') hostActions.push('report_no_show');
      if (stage === 'checked_in' || stage === 'in_house') hostActions.push('confirm_checkout');
    }
    return {
      bookingId: b.id,
      stage: b.stay_status,
      checkIn: toIsoDate(b.check_in),
      checkOut: toIsoDate(b.check_out),
      guestConfirmed: Boolean(b.guest_checkin_confirmed_at),
      hostConfirmed: Boolean(b.host_checkin_confirmed_at),
      checkoutConfirmed: Boolean(b.checkout_confirmed_at),
      expectedArrivalTime: toIsoTime(b.expected_arrival_time),
      actions: { guest: guestActions, host: hostActions },
    };
  });
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
