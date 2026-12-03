import crypto from 'node:crypto';
import { getConfig } from '@/lib/config';
import { dbQuery, dbTransaction, toNum } from '@/lib/db';
import { renderJourneyEmail, withAppBase, type EmailAction, type EmailFact } from '@/lib/email-templates';
import { AppError } from '@/lib/errors';
import { formatPlaceCategoryLabel, type Locale } from '@/lib/i18n';
import { createGuestSupportTicket } from '@/modules/support';
import { getDestinationLocalPlaces, getUpcomingEventsForDestination } from '@/modules/catalog';
import { dispatchBookingNotification } from '@/modules/notification-outbox';
import { logBookingEventTx } from '@/modules/bookings';
import type { SessionUser } from '@/lib/auth/session';

/**
 * Guest journey notifications (P3).
 *
 * Nine milestones, driven by one daily sweep that rides on the existing cron
 * (no new infrastructure):
 *   1 booking_confirmed   immediate, at payment/approval (action driven)
 *   2 prepare_7d          check_in - 7d      business
 *   3 reminder_24h        check_in - 1d      business
 *   4 checkin_day         check_in 07:00     business
 *   5 care_24h            check-in confirmed + 1d   care
 *   6 discovery_in_stay   check_in + 2d      discovery (rate limited, opt-out)
 *   7 extension_reminder  check_out - 3d     business
 *   8 checkout_24h        check_out - 1d     business
 *   9 review_invite       check_out + 1d     business (completed stays only)
 *
 * Guarantees:
 * - Times are computed in the stay's own timezone (stays.timezone), never the
 *   server's.
 * - Every milestone row carries a dedupe key derived from booking + anchor
 *   date, so repeated cron runs and retries can never duplicate a send.
 * - Before each send the sweep re-reads the booking: cancelled, no-show and
 *   re-dated stays get their stale pending rows cancelled, never sent.
 * - Bookings arriving late (e.g. booked 2 days ahead) are collapsed: only the
 *   highest-priority milestone for that booking is sent in one run.
 * - A milestone older than its delivery window is marked `expired`, never sent
 *   as if it were on time (missed cron visibility).
 */

export type NotificationCategory = 'business' | 'care' | 'discovery';

export type MilestoneKind =
  | 'booking_confirmed'
  | 'prepare_7d'
  | 'reminder_24h'
  | 'checkin_day'
  | 'care_24h'
  | 'discovery_in_stay'
  | 'extension_reminder'
  | 'checkout_24h'
  | 'review_invite';

interface MilestoneRule {
  kind: MilestoneKind;
  category: NotificationCategory;
  anchor: 'check_in' | 'check_in_confirmed' | 'check_out';
  /** Negative = before the anchor, positive = after. */
  offsetDays: number;
  /** Local wall-clock time in the stay timezone, HH:MM. */
  localTime: string;
  /** Hours after scheduled_at during which the milestone is still relevant. */
  windowHours: number;
  priority: number;
  minNights?: number;
}

export const DEFAULT_MILESTONE_RULES: Record<MilestoneKind, MilestoneRule> = {
  // Delivered synchronously when payment/approval happens; the sweep never
  // enqueues it, it only reconciles it.
  booking_confirmed: {
    kind: 'booking_confirmed',
    category: 'business',
    anchor: 'check_in',
    offsetDays: 0,
    localTime: '00:00',
    windowHours: 48,
    priority: 90,
  },
  prepare_7d: {
    kind: 'prepare_7d',
    category: 'business',
    anchor: 'check_in',
    offsetDays: -7,
    localTime: '09:00',
    windowHours: 96,
    priority: 30,
  },
  reminder_24h: {
    kind: 'reminder_24h',
    category: 'business',
    anchor: 'check_in',
    offsetDays: -1,
    localTime: '09:00',
    windowHours: 24,
    priority: 40,
  },
  checkin_day: {
    kind: 'checkin_day',
    category: 'business',
    anchor: 'check_in',
    offsetDays: 0,
    localTime: '07:00',
    windowHours: 15,
    priority: 50,
  },
  care_24h: {
    kind: 'care_24h',
    category: 'care',
    anchor: 'check_in_confirmed',
    offsetDays: 1,
    localTime: '10:00',
    windowHours: 72,
    priority: 60,
  },
  discovery_in_stay: {
    kind: 'discovery_in_stay',
    category: 'discovery',
    anchor: 'check_in',
    offsetDays: 2,
    localTime: '10:00',
    windowHours: 72,
    priority: 20,
  },
  extension_reminder: {
    kind: 'extension_reminder',
    category: 'business',
    anchor: 'check_out',
    offsetDays: -3,
    localTime: '09:00',
    windowHours: 72,
    priority: 35,
    minNights: 3,
  },
  checkout_24h: {
    kind: 'checkout_24h',
    category: 'business',
    anchor: 'check_out',
    offsetDays: -1,
    localTime: '09:00',
    windowHours: 24,
    priority: 55,
  },
  review_invite: {
    kind: 'review_invite',
    category: 'business',
    anchor: 'check_out',
    offsetDays: 1,
    localTime: '10:00',
    windowHours: 168,
    priority: 10,
  },
};

export const MILESTONE_ORDER: MilestoneKind[] = [
  'booking_confirmed',
  'prepare_7d',
  'reminder_24h',
  'checkin_day',
  'care_24h',
  'discovery_in_stay',
  'extension_reminder',
  'checkout_24h',
  'review_invite',
];

const DEFAULT_TZ = 'Asia/Ho_Chi_Minh';

/** Delivery priority between categories when a run has to choose. */
const CATEGORY_RANK: Record<NotificationCategory, number> = {
  business: 3,
  care: 2,
  discovery: 1,
};

// ---------------------------------------------------------------------------
// Time helpers (no date library dependency)
// ---------------------------------------------------------------------------

export function addDaysIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function safeTimezone(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

function tzOffsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return (asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000;
}

/** Convert a local wall-clock time in `timeZone` to the matching UTC instant. */
export function zonedTimeToUtc(dateIso: string, hhmm: string, timeZone: string): Date {
  const tz = safeTimezone(timeZone);
  const [y, m, d] = dateIso.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  let ts = naive - tzOffsetMinutes(tz, new Date(naive)) * 60000;
  ts = naive - tzOffsetMinutes(tz, new Date(ts)) * 60000;
  return new Date(ts);
}

/** Local calendar date (YYYY-MM-DD) of an instant, in the stay timezone. */
export function localDateIso(at: Date, timeZone: string): string {
  const tz = safeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function formatStayDate(dateIso: string, locale: Locale): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return dateIso;
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

// ---------------------------------------------------------------------------
// Milestone configuration (platform_settings.key = 'journey_milestones')
// ---------------------------------------------------------------------------

export interface MilestoneOverride {
  offsetDays?: number;
  localTime?: string;
  windowHours?: number;
  enabled?: boolean;
}

export async function getMilestoneRules(): Promise<
  Record<MilestoneKind, MilestoneRule & { enabled: boolean }>
> {
  const base = Object.fromEntries(
    MILESTONE_ORDER.map((kind) => [kind, { ...DEFAULT_MILESTONE_RULES[kind], enabled: true }]),
  ) as Record<MilestoneKind, MilestoneRule & { enabled: boolean }>;

  try {
    const res = await dbQuery<{ value_json: unknown }>(
      `SELECT value_json FROM platform_settings WHERE key = 'journey_milestones'`,
    );
    const raw = res.rows[0]?.value_json;
    const config =
      raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>)
        ? (raw as { value: unknown }).value
        : raw;
    if (config && typeof config === 'object') {
      for (const kind of MILESTONE_ORDER) {
        const override = (config as Record<string, unknown>)[kind] as MilestoneOverride | undefined;
        if (!override || typeof override !== 'object') continue;
        const target = base[kind];
        if (Number.isFinite(override.offsetDays)) target.offsetDays = Number(override.offsetDays);
        if (typeof override.localTime === 'string' && /^\d{2}:\d{2}$/.test(override.localTime)) {
          target.localTime = override.localTime;
        }
        if (Number.isFinite(override.windowHours) && Number(override.windowHours) > 0) {
          target.windowHours = Number(override.windowHours);
        }
        if (typeof override.enabled === 'boolean') target.enabled = override.enabled;
      }
    }
  } catch {
    // Missing table/row: defaults are the source of truth.
  }
  return base;
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export interface NotificationPreferences {
  business: boolean;
  care: boolean;
  discovery: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  business: true,
  care: true,
  discovery: true,
};

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const res = await dbQuery<{ category: string; enabled: boolean }>(
    `SELECT category, enabled FROM notification_preferences WHERE user_id = $1`,
    [userId],
  );
  const prefs = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  for (const row of res.rows) {
    if (row.category === 'business' || row.category === 'care' || row.category === 'discovery') {
      // Business messages always deliver: they carry booking/check-in/payment
      // facts. Only the two optional categories can be turned off.
      if (row.category === 'business') continue;
      prefs[row.category] = Boolean(row.enabled);
    }
  }
  return prefs;
}

export async function setNotificationPreferences(
  userId: string,
  input: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  const entries: Array<[NotificationCategory, boolean]> = [];
  if (typeof input.care === 'boolean') entries.push(['care', input.care]);
  if (typeof input.discovery === 'boolean') entries.push(['discovery', input.discovery]);
  for (const [category, enabled] of entries) {
    await dbQuery(
      `INSERT INTO notification_preferences (user_id, category, enabled, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id, category) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [userId, category, enabled],
    );
  }
  return getNotificationPreferences(userId);
}

// ---------------------------------------------------------------------------
// Care check-in (milestone 5): "Everything is fine" / "I need help"
// ---------------------------------------------------------------------------

export interface CareCheckinView {
  bookingId: string;
  bookingCode: string;
  stayTitle: string;
  checkIn: string;
  checkOut: string;
  response: 'ok' | 'need_help' | null;
  respondedAt: string | null;
  ticketId: string | null;
  note: string;
  hostName: string;
  locale: Locale;
}

export async function getCareCheckin(
  user: SessionUser,
  bookingId: string,
): Promise<CareCheckinView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) return null;
  const res = await dbQuery<Record<string, unknown>>(
    `SELECT b.id, b.booking_code, b.check_in, b.check_out, b.stay_status,
            s.title_en, s.title_vi, hu.full_name AS host_name, gu.preferred_locale,
            c.response, c.responded_at, c.ticket_id, c.note
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     JOIN users hu ON hu.id = s.host_id
     JOIN users gu ON gu.id = b.guest_id
     LEFT JOIN stay_care_checkins c ON c.booking_id = b.id AND c.kind = 'post_checkin_24h'
     WHERE b.id = $1 AND (b.guest_id = $2 OR $3::boolean)`,
    [bookingId, user.id, user.role === 'admin'],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    bookingId: String(row.id),
    bookingCode: String(row.booking_code),
    stayTitle: String(row.title_en ?? ''),
    checkIn: String(row.check_in).slice(0, 10),
    checkOut: String(row.check_out).slice(0, 10),
    response: (row.response as 'ok' | 'need_help' | null) ?? null,
    respondedAt: row.responded_at ? new Date(String(row.responded_at)).toISOString() : null,
    ticketId: row.ticket_id ? String(row.ticket_id) : null,
    note: String(row.note ?? ''),
    hostName: String(row.host_name ?? ''),
    locale: row.preferred_locale === 'vi' ? 'vi' : 'en',
  };
}

/**
 * Record the guest's answer to the post check-in care message.
 *
 * - "ok" is stored as a satisfaction signal, never as a ticket.
 * - "need_help" opens ONE support ticket through the existing support module
 *   (booking linked, host and guest resolved, priority/SLA from that module).
 * - Silence is NOT treated as satisfaction: no row, no ticket, and the
 *   scheduler keeps it visible as unanswered.
 */
export async function recordCareResponse(
  user: SessionUser,
  bookingId: string,
  input: { response: 'ok' | 'need_help'; note?: string },
) {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');
  }
  if (input.response !== 'ok' && input.response !== 'need_help') {
    throw new AppError('VALIDATION_ERROR', 'Invalid response.');
  }
  const note = (input.note ?? '').trim().slice(0, 500);

  const owner = await dbQuery<{ guest_id: string; stay_status: string }>(
    'SELECT guest_id, stay_status FROM bookings WHERE id = $1',
    [bookingId],
  );
  const booking = owner.rows[0];
  if (!booking) throw new AppError('NOT_FOUND', 'Booking not found.');
  if (booking.guest_id !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'You can only answer for your own stay.');
  }
  if (!['checked_in', 'in_house', 'checked_out'].includes(String(booking.stay_status))) {
    throw new AppError('CONFLICT', 'Care check-in is only available after check-in.');
  }

  const existing = await dbQuery<{ id: string; response: string; ticket_id: string | null }>(
    `SELECT id, response, ticket_id FROM stay_care_checkins
     WHERE booking_id = $1 AND kind = 'post_checkin_24h'`,
    [bookingId],
  );
  if (existing.rows[0]) {
    return {
      alreadyResponded: true,
      response: existing.rows[0].response as 'ok' | 'need_help',
      ticketId: existing.rows[0].ticket_id,
    };
  }

  let ticketId: string | null = null;
  if (input.response === 'need_help') {
    const created = await createGuestSupportTicket(user, {
      category: 'booking',
      issueSubCategory: 'care_checkin_help',
      bookingId,
      subject: note ? note.slice(0, 80) : 'Guest needs help after check-in',
      description:
        note ||
        'Guest answered the 24h care message with "I need help". No detail was provided yet; please reach out.',
    });
    ticketId = created.id;
  }

  await dbQuery(
    `INSERT INTO stay_care_checkins (id, booking_id, kind, response, ticket_id, note, responded_at)
     VALUES ($1, $2, 'post_checkin_24h', $3, $4, $5, NOW())
     ON CONFLICT (booking_id, kind) DO NOTHING`,
    [crypto.randomUUID(), bookingId, input.response, ticketId, note],
  );

  await dbTransaction(async (tx) => {
    await logBookingEventTx(tx, {
      bookingId,
      actorUserId: user.id,
      actorRole: user.role === 'admin' ? 'admin' : 'guest',
      eventType: input.response === 'need_help' ? 'care_checkin_need_help' : 'care_checkin_ok',
      summary:
        input.response === 'need_help'
          ? `Guest asked for help after check-in${ticketId ? ` (ticket ${ticketId.slice(0, 8)})` : ''}.`
          : 'Guest confirmed everything is fine after check-in.',
    });
  });

  return { alreadyResponded: false, response: input.response, ticketId };
}

// ---------------------------------------------------------------------------
// Booking snapshot + candidate computation
// ---------------------------------------------------------------------------

interface BookingJourneyRow extends Record<string, unknown> {
  id: string;
  booking_code: string;
  check_in: string | Date;
  check_out: string | Date;
  nights: number;
  status: string;
  booking_status: string;
  stay_status: string;
  guest_id: string;
  guest_checkin_confirmed_at: string | Date | null;
  checkout_confirmed_at: string | Date | null;
  no_show_reported_at: string | Date | null;
  stay_id: string;
  stay_slug: string;
  title_en: string | null;
  title_vi: string | null;
  timezone: string | null;
  exact_address: string;
  checkin_instructions_en: string;
  checkin_instructions_vi: string | null;
  destination_id: string | null;
  destination_slug: string | null;
  destination_name_en: string | null;
  destination_name_vi: string | null;
  guest_name: string;
  guest_email: string;
  guest_locale: string | null;
  host_name: string;
  host_whatsapp: string;
  pay_at_checkin_vnd: string | number;
  guest_total_vnd: string | number;
}

interface Candidate {
  kind: MilestoneKind;
  category: NotificationCategory;
  scheduledAt: Date;
  anchorDate: string;
  windowHours: number;
  priority: number;
  dedupeKey: string;
  /** True when the milestone is structurally valid but its delivery window has
   *  already passed (missed cron). Kept so pending rows can be expired rather
   *  than cancelled as if the booking had changed. */
  expired: boolean;
}

function isoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

/**
 * Which milestones still make sense for this booking right now?
 * Pure function: no DB access, so it is easy to unit test with a simulated
 * clock.
 */
export function buildCandidates(
  row: Pick<
    BookingJourneyRow,
    | 'id'
    | 'booking_code'
    | 'check_in'
    | 'check_out'
    | 'nights'
    | 'booking_status'
    | 'stay_status'
    | 'status'
    | 'guest_checkin_confirmed_at'
    | 'checkout_confirmed_at'
    | 'no_show_reported_at'
    | 'timezone'
  >,
  rules: Record<MilestoneKind, MilestoneRule & { enabled: boolean }>,
  now: Date,
): Candidate[] {
  const checkIn = isoDate(row.check_in);
  const checkOut = isoDate(row.check_out);
  const tz = safeTimezone(row.timezone);
  const nights = Number(row.nights) || 0;

  const cancelled =
    row.booking_status === 'cancelled' ||
    row.booking_status === 'expired' ||
    row.status === 'cancelled' ||
    row.status === 'PENDING_PAYMENT' ||
    row.status === 'PENDING_HOST_APPROVAL';
  const noShow = row.stay_status === 'no_show' || Boolean(row.no_show_reported_at);
  const checkedOut = row.stay_status === 'checked_out';
  const checkedIn = row.stay_status === 'checked_in' || row.stay_status === 'in_house';
  const guestConfirmedAt = row.guest_checkin_confirmed_at
    ? new Date(row.guest_checkin_confirmed_at as string)
    : null;
  const checkoutAt = row.checkout_confirmed_at ? new Date(row.checkout_confirmed_at) : null;

  // A cancelled or no-show booking never produces journey mail.
  if (cancelled || noShow) return [];

  const out: Candidate[] = [];
  const push = (kind: MilestoneKind, scheduledAt: Date, anchorDate: string) => {
    const rule = rules[kind];
    if (!rule.enabled) return;
    const ageHours = (now.getTime() - scheduledAt.getTime()) / 3600000;
    out.push({
      kind,
      category: rule.category,
      scheduledAt,
      anchorDate,
      windowHours: rule.windowHours,
      priority: rule.priority,
      dedupeKey: `journey:${kind}:${row.id}:${anchorDate}`,
      expired: ageHours > rule.windowHours,
    });
  };
  const schedule = (kind: MilestoneKind, localDate: string) => {
    const rule = rules[kind];
    return zonedTimeToUtc(localDate, rule.localTime, tz);
  };

  const nowMs = now.getTime();
  const localToday = localDateIso(now, tz);

  // Arrival milestones (only before arrival, and only if the guest has not
  // already confirmed check-in: once confirmed, "prepare / remind" is obsolete).
  // Milestones whose moment passed but the booking is still pre-arrival stay
  // "applicable" so a pending row can be expired instead of cancelled.
  if (!guestConfirmedAt && !checkedOut && localToday <= checkIn) {
    for (const kind of ['prepare_7d', 'reminder_24h', 'checkin_day'] as MilestoneKind[]) {
      const scheduled = schedule(kind, addDaysIso(checkIn, rules[kind].offsetDays));
      if (scheduled.getTime() > nowMs) continue; // not due yet
      push(kind, scheduled, checkIn);
    }
  }

  // Post check-in care: anchored on the guest's own check-in confirmation.
  if (guestConfirmedAt && !checkedOut) {
    const confirmDate = localDateIso(guestConfirmedAt, tz);
    const scheduled = schedule('care_24h', addDaysIso(confirmDate, rules.care_24h.offsetDays));
    if (scheduled.getTime() <= nowMs) push('care_24h', scheduled, confirmDate);
  }

  // Discovery: during the stay, one per booking, and at least one night long.
  if ((checkedIn || (guestConfirmedAt && !checkedOut)) && nights >= 2) {
    const scheduled = schedule('discovery_in_stay', addDaysIso(checkIn, rules.discovery_in_stay.offsetDays));
    if (scheduled.getTime() <= nowMs) push('discovery_in_stay', scheduled, checkIn);
  }

  // Extension nudge: only for stays long enough to be worth extending.
  if (!checkedOut && nights >= (rules.extension_reminder.minNights ?? 3)) {
    const scheduled = schedule('extension_reminder', addDaysIso(checkOut, rules.extension_reminder.offsetDays));
    if (scheduled.getTime() <= nowMs) push('extension_reminder', scheduled, checkOut);
  }

  // Checkout reminder before departure.
  if (!checkedOut && !checkoutAt) {
    const scheduled = schedule('checkout_24h', addDaysIso(checkOut, rules.checkout_24h.offsetDays));
    if (scheduled.getTime() <= nowMs) push('checkout_24h', scheduled, checkOut);
  }

  // Review invitation: completed stays only, and only when checkout was
  // actually confirmed by a human (no-show / cancelled stays excluded above).
  if (checkedOut) {
    const scheduled = schedule('review_invite', addDaysIso(checkOut, rules.review_invite.offsetDays));
    if (scheduled.getTime() <= nowMs) push('review_invite', scheduled, checkOut);
  }

  return out;
}

// ---------------------------------------------------------------------------
// Email content
// ---------------------------------------------------------------------------

function stayTitle(row: BookingJourneyRow, locale: Locale): string {
  const en = row.title_en ?? 'Your stay';
  const vi = row.title_vi ?? en;
  return locale === 'vi' ? vi : en;
}

function destinationName(row: BookingJourneyRow, locale: Locale): string {
  const en = row.destination_name_en ?? '';
  const vi = row.destination_name_vi ?? en;
  return locale === 'vi' ? vi : en;
}

async function discoveryContent(row: BookingJourneyRow, locale: Locale) {
  const places = row.destination_slug
    ? await getDestinationLocalPlaces(row.destination_slug).catch(() => [])
    : [];
  const events = row.destination_id
    ? await getUpcomingEventsForDestination(row.destination_id, 3).catch(() => [])
    : [];
  const placeItems = places
    .slice(0, 3)
    .map((p) =>
      p.category ? `${p.name}, ${formatPlaceCategoryLabel(p.category, locale).toLowerCase()}` : p.name,
    );
  const eventItems = events.slice(0, 2).map((e) => {
    const title = locale === 'vi' ? e.titleVi || e.titleEn : e.titleEn;
    // startAt is a driver-dependent value (ISO string or Date.toString()).
    const parsed = e.startAt ? new Date(String(e.startAt)) : null;
    const when =
      parsed && !Number.isNaN(parsed.getTime())
        ? formatStayDate(parsed.toISOString().slice(0, 10), locale)
        : '';
    return when ? `${title} · ${when}` : title;
  });
  return { placeItems, eventItems };
}

export interface MilestoneEmail {
  subject: string;
  html: string;
  payload: Record<string, unknown>;
}

export async function buildMilestoneEmail(
  kind: MilestoneKind,
  row: BookingJourneyRow,
  options: { appBaseUrl?: string } = {},
): Promise<MilestoneEmail> {
  const locale: Locale = row.guest_locale === 'vi' ? 'vi' : 'en';
  const app = options.appBaseUrl ?? getConfig().appBaseUrl;
  const title = stayTitle(row, locale);
  const code = row.booking_code;
  const checkIn = formatStayDate(isoDate(row.check_in), locale);
  const checkOut = formatStayDate(isoDate(row.check_out), locale);
  const nights = Number(row.nights) || 0;
  const dashboard = `${app}/dashboard`;
  const facts: EmailFact[] =
    locale === 'vi'
      ? [
          { label: 'Mã đặt phòng', value: code },
          { label: 'Chỗ ở', value: title },
          { label: 'Nhận phòng', value: checkIn },
          { label: 'Trả phòng', value: checkOut },
          { label: 'Số đêm', value: `${nights} đêm` },
        ]
      : [
          { label: 'Booking', value: code },
          { label: 'Stay', value: title },
          { label: 'Check-in', value: checkIn },
          { label: 'Check-out', value: checkOut },
          { label: 'Nights', value: `${nights} ${nights === 1 ? 'night' : 'nights'}` },
        ];

  let email: {
    preheader: string;
    headline: string;
    intro: string;
    paragraphs?: string[];
    actions?: EmailAction[];
    note?: string;
    listTitle?: string;
    list?: string[];
    localFacts?: EmailFact[];
  };

  switch (kind) {
    case 'booking_confirmed':
      email = {
        preheader:
          locale === 'vi'
            ? `Đơn ${code} đã được xác nhận cho ${title}.`
            : `Booking ${code} is confirmed for ${title}.`,
        headline: locale === 'vi' ? 'Đơn đặt phòng đã được xác nhận' : 'Your booking is confirmed',
        intro:
          locale === 'vi'
            ? `Chủ nhà đã xác nhận kỳ lưu trú của bạn tại ${title}. Địa chỉ chính xác và hướng dẫn nhận phòng đã có sẵn trong trang chuyến đi của bạn.`
            : `The host confirmed your stay at ${title}. The exact address and door instructions are on your trip page now.`,
        actions: [{ label: locale === 'vi' ? 'Xem chuyến đi' : 'View my trip', href: dashboard }],
      };
      break;
    case 'prepare_7d':
      email = {
        preheader:
          locale === 'vi'
            ? `Một tuần nữa bạn có mặt tại ${title}.`
            : `One week until ${title}.`,
        headline: locale === 'vi' ? 'Một tuần nữa là đến ngày nhận phòng' : 'One week until check-in',
        intro:
          locale === 'vi'
            ? 'Đây là lúc phù hợp để chốt giờ đến, xem lại yêu cầu đặc biệt và chuẩn bị giấy tờ. Bạn cũng có thể gửi câu hỏi cho chủ nhà ngay trong chuyến đi.'
            : 'This is a good moment to confirm your arrival time, review any special requests and prepare your documents. You can message the host from your trip page.',
        localFacts: [
          {
            label: locale === 'vi' ? 'Khu vực' : 'Area',
            value: destinationName(row, locale) || (locale === 'vi' ? 'Đang cập nhật' : 'To be confirmed'),
          },
          {
            label: locale === 'vi' ? 'Chủ nhà' : 'Host',
            value: row.host_name,
          },
        ],
        actions: [
          { label: locale === 'vi' ? 'Cập nhật giờ đến' : 'Update arrival time', href: dashboard },
          { label: locale === 'vi' ? 'Nhắn chủ nhà' : 'Message host', href: dashboard, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Địa chỉ chính xác và hướng dẫn nhận phòng đã có trong trang chuyến đi của bạn; chủ nhà sẽ xác nhận phòng sẵn sàng trước giờ nhận phòng.'
            : 'The exact address and door instructions are already on your trip page; the host confirms the room is ready before check-in time.',
      };
      break;
    case 'reminder_24h':
      email = {
        preheader:
          locale === 'vi' ? `Ngày mai là ngày nhận phòng tại ${title}.` : `Check-in at ${title} is tomorrow.`,
        headline: locale === 'vi' ? 'Ngày mai nhận phòng' : 'Check-in is tomorrow',
        intro:
          locale === 'vi'
            ? 'Bạn vẫn cần xác nhận nhận phòng trong trang chuyến đi để chủ nhà biết bạn đang trên đường tới.'
            : 'Please confirm your check-in on the trip page so the host knows you are on the way.',
        actions: [
          { label: locale === 'vi' ? 'Xác nhận nhận phòng' : 'Confirm check-in', href: dashboard },
          { label: locale === 'vi' ? 'Xem hướng dẫn' : 'View check-in details', href: `${app}/stays/${row.stay_slug}#neighborhood`, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Nếu kế hoạch thay đổi, hãy báo chủ nhà trong chuyến đi trước giờ nhận phòng.'
            : 'If your plans change, tell the host from the trip page before check-in time.',
      };
      break;
    case 'checkin_day':
      email = {
        preheader:
          locale === 'vi' ? `Hôm nay nhận phòng tại ${title}.` : `You check in at ${title} today.`,
        headline: locale === 'vi' ? 'Hôm nay nhận phòng' : 'You check in today',
        intro:
          locale === 'vi'
            ? 'Chủ nhà đã xác nhận phòng sẵn sàng. Địa chỉ và hướng dẫn nhận phòng ở ngay bên dưới, và vẫn luôn có trong trang chuyến đi của bạn.'
            : 'The host confirmed the room is ready. The address and door instructions are below, and remain on your trip page.',
        localFacts: [
          {
            label: locale === 'vi' ? 'Địa chỉ' : 'Address',
            value: row.exact_address,
          },
          {
            label: locale === 'vi' ? 'Hướng dẫn' : 'Instructions',
            value:
              (locale === 'vi' ? row.checkin_instructions_vi : row.checkin_instructions_en) ||
              row.checkin_instructions_en ||
              (locale === 'vi' ? 'Chủ nhà sẽ gửi tin nhắn trước giờ hẹn.' : 'The host will message you before your arrival time.'),
          },
          {
            label: locale === 'vi' ? 'Liên hệ chủ nhà' : 'Host contact',
            value: row.host_whatsapp,
          },
        ],
        actions: [
          { label: locale === 'vi' ? 'Xác nhận đã nhận phòng' : 'Confirm check-in', href: dashboard },
          { label: locale === 'vi' ? 'Gọi chủ nhà' : 'Contact host', href: `https://wa.me/${row.host_whatsapp.replace(/[^\d]/g, '')}`, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Trả trực tiếp cho chủ nhà khi nhận phòng. Không chuyển khoản cho bên thứ ba.'
            : 'Pay the host directly at check-in. Never transfer money to a third party.',
      };
      break;
    case 'care_24h': {
      const careLink = `${app}/care/${row.id}`;
      email = {
        preheader:
          locale === 'vi' ? 'Mọi thứ ở chỗ nghỉ đã ổn chưa?' : 'Is everything alright at your stay?',
        headline: locale === 'vi' ? 'Bạn thấy chỗ nghỉ thế nào?' : 'How is your stay going?',
        intro:
          locale === 'vi'
            ? 'Bạn đã nhận phòng được một ngày. Chúng tôi muốn biết mọi thứ có đúng như mô tả không.'
            : 'You checked in a day ago. We would like to know whether everything matches what was described.',
        paragraphs:
          locale === 'vi'
            ? ['Chọn một trong hai câu trả lời bên dưới. Nếu cần hỗ trợ, yêu cầu của bạn được chuyển ngay tới đúng bộ phận phụ trách kèm thông tin đơn.']
            : ['Pick one of the two answers below. If you need help, your request goes straight to the responsible team with the booking attached.'],
        actions: [
          { label: locale === 'vi' ? 'Mọi thứ đều ổn' : 'Everything is fine', href: careLink },
          { label: locale === 'vi' ? 'Tôi cần hỗ trợ' : 'I need help', href: careLink, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Đây không phải khảo sát marketing. Không trả lời cũng không bị tính là hài lòng.'
            : 'This is not a marketing survey. Leaving it unanswered is never treated as satisfaction.',
      };
      break;
    }
    case 'discovery_in_stay': {
      const { placeItems, eventItems } = await discoveryContent(row, locale);
      email = {
        preheader:
          locale === 'vi'
            ? `Vài gợi ý quanh ${destinationName(row, locale) || 'khu bạn ở'}.`
            : `A few places around ${destinationName(row, locale) || 'your area'}.`,
        headline: locale === 'vi' ? 'Gợi ý cho những ngày còn lại' : 'Ideas for the rest of your stay',
        intro:
          locale === 'vi'
            ? 'Danh sách ngắn những nơi làm việc và ăn uống gần chỗ nghỉ, cùng sự kiện đang diễn ra trong khu vực.'
            : 'A short list of work-friendly and eating spots near your stay, plus events happening in the area.',
        listTitle: locale === 'vi' ? 'Gần chỗ nghỉ' : 'Near your stay',
        list: [...placeItems, ...eventItems],
        actions: [
          { label: locale === 'vi' ? 'Xem hướng dẫn khu vực' : 'Explore the area', href: `${app}/stays/${row.stay_slug}#neighborhood` },
        ],
        note:
          locale === 'vi'
            ? 'Gợi ý được giới hạn một lần mỗi kỳ lưu trú. Bạn có thể tắt mục này trong phần tùy chọn nhận thông báo.'
            : 'Suggestions are limited to once per stay. You can turn this off in your notification preferences.',
      };
      break;
    }
    case 'extension_reminder':
      email = {
        preheader:
          locale === 'vi' ? 'Bạn muốn ở thêm vài đêm?' : 'Would you like to stay a few more nights?',
        headline: locale === 'vi' ? 'Gia hạn kỳ lưu trú' : 'Extend your stay',
        intro:
          locale === 'vi'
            ? 'Nếu muốn ở thêm, bạn có thể gửi yêu cầu gia hạn. Chúng tôi kiểm tra phòng trống, giá và phí trước khi bạn xác nhận; đơn hiện tại giữ nguyên cho đến lúc đó.'
            : 'If you want more nights, send an extension request. Availability, price and fees are checked before you confirm, and your current booking stays unchanged until then.',
        actions: [
          { label: locale === 'vi' ? 'Gửi yêu cầu gia hạn' : 'Request an extension', href: `${app}/dashboard#extension` },
          { label: locale === 'vi' ? 'Xem đơn hiện tại' : 'View current booking', href: dashboard, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Gia hạn chỉ có hiệu lực sau khi chủ nhà xác nhận và phí được báo trước.'
            : 'An extension only takes effect after host approval, with fees quoted upfront.',
      };
      break;
    case 'checkout_24h':
      email = {
        preheader:
          locale === 'vi' ? `Mai là ngày trả phòng tại ${title}.` : `Check-out at ${title} is tomorrow.`,
        headline: locale === 'vi' ? 'Trả phòng vào ngày mai' : 'Check-out is tomorrow',
        intro:
          locale === 'vi'
            ? 'Hãy chốt giờ trả phòng với chủ nhà, kiểm tra đồ đạc và xác nhận trả phòng trong trang chuyến đi khi bạn rời đi.'
            : 'Confirm your departure time with the host, check your belongings, and mark check-out on the trip page when you leave.',
        actions: [
          { label: locale === 'vi' ? 'Hướng dẫn trả phòng' : 'Check-out help', href: dashboard },
          { label: locale === 'vi' ? 'Nhắn chủ nhà' : 'Message host', href: dashboard, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Thanh toán phần còn lại trực tiếp cho chủ nhà theo thỏa thuận khi nhận phòng.'
            : 'The remaining balance is settled directly with the host, as agreed at check-in.',
      };
      break;
    case 'review_invite':
      email = {
        preheader:
          locale === 'vi' ? `Chia sẻ cảm nhận về ${title}.` : `Share your experience at ${title}.`,
        headline: locale === 'vi' ? 'Chuyến đi đã kết thúc' : 'Your stay has ended',
        intro:
          locale === 'vi'
            ? 'Cảm ơn bạn đã ở cùng VietNomad. Một đánh giá ngắn giúp khách sau chọn đúng chỗ, đặc biệt là về tốc độ wifi và độ yên tĩnh.'
            : 'Thanks for staying with VietNomad. A short review helps the next guest choose well, especially about wifi speed and quietness.',
        actions: [
          {
            label: locale === 'vi' ? 'Viết đánh giá' : 'Write a review',
            href: `${app}/stays/${row.stay_slug}#guest-reviews`,
          },
          { label: locale === 'vi' ? 'Đặt lại chỗ này' : 'Book again', href: `${app}/stays/${row.stay_slug}`, variant: 'secondary' },
        ],
        note:
          locale === 'vi'
            ? 'Chỉ những kỳ lưu trú đã hoàn tất mới nhận được lời mời này.'
            : 'Only stays that actually completed receive this invitation.',
      };
      break;
  }

  const html = withAppBase(
    renderJourneyEmail({
      locale,
      preheader: email.preheader,
      headline: email.headline,
      intro: email.intro,
      facts: [...facts, ...(email.localFacts ?? [])],
      paragraphs: email.paragraphs,
      actions: email.actions,
      note: email.note,
      listTitle: email.listTitle,
      list: email.list,
    }),
    app,
  );

  return { subject: email.headline, html, payload: { milestone: kind, html, category: rules_category(kind) } };
}

function rules_category(kind: MilestoneKind): NotificationCategory {
  return DEFAULT_MILESTONE_RULES[kind].category;
}

// ---------------------------------------------------------------------------
// Scheduler sweep
// ---------------------------------------------------------------------------

export interface JourneySweepOptions {
  now?: Date;
  dryRun?: boolean;
  /** Restrict to one booking (used by tests and admin actions). */
  bookingId?: string;
  limit?: number;
}

export interface JourneySweepResult {
  evaluated: number;
  created: number;
  cancelled: number;
  due: number;
  sent: number;
  suppressed: number;
  expired: number;
  failed: number;
  details: Array<{ bookingCode: string; kind: string; status: string; reason?: string }>;
}

export async function runJourneyNotifications(
  options: JourneySweepOptions = {},
): Promise<JourneySweepResult> {
  const now = options.now ?? new Date();
  const rules = await getMilestoneRules();
  const result: JourneySweepResult = {
    evaluated: 0,
    created: 0,
    cancelled: 0,
    due: 0,
    sent: 0,
    suppressed: 0,
    expired: 0,
    failed: 0,
    details: [],
  };

  const bookings = await dbQuery<BookingJourneyRow>(
    `SELECT b.id, b.booking_code, b.check_in, b.check_out, b.nights, b.status,
            b.booking_status, b.stay_status, b.guest_id,
            b.guest_checkin_confirmed_at, b.checkout_confirmed_at, b.no_show_reported_at,
            s.id AS stay_id, s.slug AS stay_slug, s.title_en, s.title_vi, s.timezone,
            s.exact_address, s.checkin_instructions_en, s.checkin_instructions_vi,
            s.destination_id, d.slug AS destination_slug,
            d.name_en AS destination_name_en, d.name_vi AS destination_name_vi,
            g.full_name AS guest_name, g.email AS guest_email, g.preferred_locale AS guest_locale,
            hu.full_name AS host_name, s.host_whatsapp,
            b.pay_at_checkin_vnd, b.guest_total_vnd
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     LEFT JOIN destinations d ON d.id = s.destination_id
     JOIN users g ON g.id = b.guest_id
     JOIN users hu ON hu.id = s.host_id
     WHERE b.check_out >= CURRENT_DATE - INTERVAL '14 days'
       AND b.check_in <= CURRENT_DATE + INTERVAL '120 days'
       AND ($1::uuid IS NULL OR b.id = $1::uuid)
     ORDER BY b.check_in ASC
     LIMIT $2`,
    [options.bookingId ?? null, options.limit ?? 200],
  );

  const bookingIds = bookings.rows.map((r) => String(r.id));

  const existing = bookingIds.length
    ? await dbQuery<{
        id: string;
        booking_id: string;
        kind: string;
        dedupe_key: string | null;
        status: string;
        scheduled_for: string | Date | null;
        category: string;
      }>(
        `SELECT id, booking_id, kind, dedupe_key, status, scheduled_for, category
         FROM booking_notifications
         WHERE booking_id = ANY($1::uuid[])
           AND kind IS NOT NULL
           AND status IN ('pending','suppressed','expired','cancelled')`,
        [bookingIds],
      )
    : { rows: [] };

  const byBooking = new Map<string, typeof existing.rows>();
  for (const row of existing.rows) {
    const list = byBooking.get(String(row.booking_id)) ?? [];
    list.push(row);
    byBooking.set(String(row.booking_id), list);
  }

  // Preload preferences for all guests.
  const guestIds = [...new Set(bookings.rows.map((r) => String(r.guest_id)))];
  const prefs = new Map<string, NotificationPreferences>();
  for (const guestId of guestIds) {
    prefs.set(guestId, await getNotificationPreferences(guestId));
  }

  const toDispatch: Array<{ id: string; bookingId: string; kind: string; code: string }> = [];

  for (const row of bookings.rows) {
    result.evaluated += 1;
    const candidates = buildCandidates(row, rules, now);
    const existingRows = byBooking.get(String(row.id)) ?? [];
    const liveKeys = new Set(candidates.map((c) => c.dedupeKey));
    const storedKeys = new Set(existingRows.map((r) => r.dedupe_key ?? ''));

    // Reconcile: pending milestones that no longer apply (cancelled, no-show,
    // re-dated, already confirmed) are cancelled, never sent stale.
    for (const row2 of existingRows) {
      if (row2.status !== 'pending') continue;
      const key = row2.dedupe_key ?? '';
      if (liveKeys.has(key)) continue;
      if (options.dryRun) {
        result.cancelled += 1;
        continue;
      }
      const upd = await dbQuery(
        `UPDATE booking_notifications
         SET status = 'cancelled', last_error = 'milestone_no_longer_applicable', updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [row2.id],
      );
      if (upd.rowCount) {
        result.cancelled += 1;
        result.details.push({
          bookingCode: String(row.booking_code),
          kind: String(row2.kind),
          status: 'cancelled',
          reason: 'no_longer_applicable',
        });
      }
    }

    // Enqueue newly due milestones.
    for (const candidate of candidates) {
      if (storedKeys.has(candidate.dedupeKey)) continue;
      // Missed window: never enqueue a late send. The milestone stays absent
      // from the guest inbox and the miss is visible in the sweep counters.
      if (candidate.expired) {
        result.expired += 1;
        result.details.push({
          bookingCode: String(row.booking_code),
          kind: candidate.kind,
          status: 'expired',
          reason: 'window_missed_before_enqueue',
        });
        continue;
      }
      const email = await buildMilestoneEmail(candidate.kind, row);
      if (options.dryRun) {
        result.created += 1;
        continue;
      }
      try {
        const ins = await dbQuery<{ id: string }>(
          `INSERT INTO booking_notifications (
             id, booking_id, recipient_role, channel, recipient_contact, subject,
             payload_json, status, kind, dedupe_key, attempts, locale,
             scheduled_for, category, anchor_date, milestone_due_at
           ) VALUES ($1,$2,'guest','email',$3,$4,$5,'pending',$6,$7,0,$8,$9,$10,$11,$12)
           ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            crypto.randomUUID(),
            row.id,
            row.guest_email,
            email.subject,
            JSON.stringify(email.payload),
            candidate.kind,
            candidate.dedupeKey,
            row.guest_locale === 'vi' ? 'vi' : 'en',
            candidate.scheduledAt.toISOString(),
            candidate.category,
            candidate.anchorDate,
            candidate.scheduledAt.toISOString(),
          ],
        );
        if (ins.rows[0]) {
          result.created += 1;
          toDispatch.push({
            id: String(ins.rows[0].id),
            bookingId: String(row.id),
            kind: candidate.kind,
            code: String(row.booking_code),
          });
        }
      } catch (err) {
        result.failed += 1;
        result.details.push({
          bookingCode: String(row.booking_code),
          kind: candidate.kind,
          status: 'error',
          reason: err instanceof Error ? err.message : 'enqueue failed',
        });
      }
    }
  }

  if (options.dryRun) return result;

  // Dispatch due milestones, grouped by booking to avoid a burst of emails for
  // one stay. Due = scheduled time reached, still inside its window, and the
  // guest has not muted that category.
  const dueRows = await dbQuery<{
    id: string;
    booking_id: string;
    kind: string;
    category: string;
    scheduled_for: string | Date;
    milestone_due_at: string | Date | null;
  }>(
    `SELECT bn.id, bn.booking_id, bn.kind, bn.category, bn.scheduled_for, bn.milestone_due_at
     FROM booking_notifications bn
     WHERE bn.status = 'pending'
       AND bn.kind IS NOT NULL
       AND bn.scheduled_for IS NOT NULL
       AND bn.scheduled_for <= $1
       AND ($2::uuid IS NULL OR bn.booking_id = $2::uuid)
     ORDER BY bn.scheduled_for ASC, bn.created_at ASC
     LIMIT 100`,
    [now.toISOString(), options.bookingId ?? null],
  );

  const grouped = new Map<string, typeof dueRows.rows>();
  for (const row of dueRows.rows) {
    const list = grouped.get(String(row.booking_id)) ?? [];
    list.push(row);
    grouped.set(String(row.booking_id), list);
  }

  const priorityOf = (kind: string) =>
    rules[kind as MilestoneKind]?.priority ?? 0;

  for (const [bookingId, rows] of grouped) {
    result.due += rows.length;
    const guestPrefs = prefs.get(
      String(bookings.rows.find((b) => String(b.id) === bookingId)?.guest_id ?? ''),
    ) ?? DEFAULT_NOTIFICATION_PREFERENCES;

    // Expired (cron missed) rows are recorded, never sent late.
    const live: typeof rows = [];
    for (const row of rows) {
      const scheduled = new Date(row.milestone_due_at ?? row.scheduled_for).getTime();
      const windowHours = rules[String(row.kind) as MilestoneKind]?.windowHours ?? 24;
      const ageHours = (now.getTime() - scheduled) / 3600000;
      if (ageHours > windowHours) {
        await dbQuery(
          `UPDATE booking_notifications
           SET status = 'expired', last_error = 'window_missed', updated_at = NOW()
           WHERE id = $1 AND status = 'pending'`,
          [row.id],
        );
        result.expired += 1;
        result.details.push({
          bookingCode:
            String(bookings.rows.find((b) => String(b.id) === bookingId)?.booking_code ?? ''),
          kind: String(row.kind),
          status: 'expired',
          reason: 'window_missed',
        });
        continue;
      }
      const category = String(row.category) as NotificationCategory;
      if (category === 'care' && !guestPrefs.care) {
        await suppress(row.id, 'preference_disabled');
        result.suppressed += 1;
        continue;
      }
      if (category === 'discovery' && !guestPrefs.discovery) {
        await suppress(row.id, 'preference_disabled');
        result.suppressed += 1;
        continue;
      }
      live.push(row);
    }

    // Discovery rate limit: at most one discovery email per guest per 14 days,
    // across all of their bookings.
    const discoveryRows = live.filter((r) => r.category === 'discovery');
    for (const row of discoveryRows) {
      const guestId = String(
        bookings.rows.find((b) => String(b.id) === bookingId)?.guest_id ?? '',
      );
      // Production-safe window: sends always happen at the real clock, so the
      // cooldown is measured against NOW() rather than the sweep's simulated time.
      const recent = await dbQuery<{ count: number | string }>(
        `SELECT COUNT(*)::int AS count FROM booking_notifications bn
         JOIN bookings b ON b.id = bn.booking_id
         WHERE b.guest_id = $1
           AND bn.category = 'discovery'
           AND bn.status IN ('sent_via_resend','logged_in_db')
           AND bn.sent_at >= NOW() - INTERVAL '14 days'`,
        [guestId],
      );
      if (toNum(recent.rows[0]?.count ?? 0) > 0) {
        await suppress(row.id, 'rate_limited');
        result.suppressed += 1;
        live.splice(live.indexOf(row), 1);
      }
    }

    if (live.length === 0) continue;

    // Anti-burst rule with an information-loss guard:
    // - Business notifications are mandatory: they are NEVER suppressed by
    //   another milestone of the same booking.
    // - Optional categories (care, discovery) only fill a run when no business
    //   message is due, and lose against each other by rank then priority.
    //   Every suppression is stored with a reason so Admin can audit it.
    live.sort((a, b) => {
      const rank = CATEGORY_RANK[String(b.category) as NotificationCategory] -
        CATEGORY_RANK[String(a.category) as NotificationCategory];
      if (rank !== 0) return rank;
      return priorityOf(String(b.kind)) - priorityOf(String(a.kind));
    });
    const businessRows = live.filter((r) => r.category === 'business');
    const toSend =
      businessRows.length > 0
        ? businessRows
        : live.slice(0, 1);
    const suppressedRows = live.filter((r) => !toSend.includes(r));
    for (const row of suppressedRows) {
      await suppress(row.id, `lower_priority_category:${toSend[0]!.id}`);
      result.suppressed += 1;
    }

    for (const row of toSend) {
      const outcome = await dispatchBookingNotification(String(row.id));
      if (outcome === 'sent') {
        result.sent += 1;
        result.details.push({
          bookingCode:
            String(bookings.rows.find((b) => String(b.id) === bookingId)?.booking_code ?? ''),
          kind: String(row.kind),
          status: 'sent',
        });
      } else {
        result.failed += 1;
        result.details.push({
          bookingCode:
            String(bookings.rows.find((b) => String(b.id) === bookingId)?.booking_code ?? ''),
          kind: String(row.kind),
          status: outcome === 'skipped' ? 'skipped' : 'failed',
        });
      }
    }
  }

  return result;
}

async function suppress(id: string, reason: string) {
  await dbQuery(
    `UPDATE booking_notifications
     SET status = 'suppressed', last_error = $2, updated_at = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [id, reason.slice(0, 200)],
  );
}

// ---------------------------------------------------------------------------
// Immediate milestone 1: booking confirmed (host approval path)
// ---------------------------------------------------------------------------

/**
 * Queue + send the booking-confirmed journey email right after a host approval
 * (the payment path already sends it inline). Action-driven, never waits for
 * the daily cron.
 */
export async function notifyBookingConfirmedNow(bookingId: string): Promise<void> {
  try {
    const res = await dbQuery<BookingJourneyRow>(
      `SELECT b.id, b.booking_code, b.check_in, b.check_out, b.nights, b.status,
              b.booking_status, b.stay_status, b.guest_id,
              b.guest_checkin_confirmed_at, b.checkout_confirmed_at, b.no_show_reported_at,
              s.id AS stay_id, s.slug AS stay_slug, s.title_en, s.title_vi, s.timezone,
              s.exact_address, s.checkin_instructions_en, s.checkin_instructions_vi,
              s.destination_id, d.slug AS destination_slug,
              d.name_en AS destination_name_en, d.name_vi AS destination_name_vi,
              g.full_name AS guest_name, g.email AS guest_email, g.preferred_locale AS guest_locale,
              hu.full_name AS host_name, s.host_whatsapp,
              b.pay_at_checkin_vnd, b.guest_total_vnd
       FROM bookings b
       JOIN stays s ON s.id = b.stay_id
       LEFT JOIN destinations d ON d.id = s.destination_id
       JOIN users g ON g.id = b.guest_id
       JOIN users hu ON hu.id = s.host_id
       WHERE b.id = $1`,
      [bookingId],
    );
    const row = res.rows[0];
    if (!row) return;
    const checkIn = isoDate(row.check_in);
    const dedupeKey = `journey:booking_confirmed:${row.id}:${checkIn}`;
    const email = await buildMilestoneEmail('booking_confirmed', row);
    const ins = await dbQuery<{ id: string }>(
      `INSERT INTO booking_notifications (
         id, booking_id, recipient_role, channel, recipient_contact, subject,
         payload_json, status, kind, dedupe_key, attempts, locale,
         scheduled_for, category, anchor_date, milestone_due_at
       ) VALUES ($1,$2,'guest','email',$3,$4,$5,'pending','booking_confirmed',$6,0,$7,NOW(),'business',$8,NOW())
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        crypto.randomUUID(),
        row.id,
        row.guest_email,
        email.subject,
        JSON.stringify(email.payload),
        dedupeKey,
        row.guest_locale === 'vi' ? 'vi' : 'en',
        checkIn,
      ],
    );
    if (ins.rows[0]) await dispatchBookingNotification(String(ins.rows[0].id));
  } catch {
    // Notifications must never break the approval response.
  }
}
