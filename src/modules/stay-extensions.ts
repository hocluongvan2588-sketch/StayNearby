/**
 * Stay Extension — service layer (P5B).
 *
 * Flow (requirements §1–§5):
 *   guest picks a new check-out in My Trips
 *     -> quote (availability + nights + extra rent + platform fee, read-only)
 *     -> request created ................ status `pending_host`
 *     -> host approves .................. status `awaiting_payment`, room held 24h
 *        host rejects ................... status `rejected`
 *     -> guest confirms the final price . `guest_confirmed_at`
 *     -> guest pays the platform fee .... payment_transactions (stay_extension_fee)
 *     -> settlement (same tx as payment) status `confirmed`, booking extended
 *     -> no payment in time ............. status `expired`, hold released
 *
 * Reuse rules:
 * - inventory: existing `room_night_locks` engine, extend `held_units` for holds;
 * - payments: existing gateway + webhook + sandbox confirm, new purpose value;
 * - notifications: existing outbox (`booking_notifications`);
 * - audit: existing `booking_events` + admin audit for admin interventions;
 * - no parallel booking/payment/task store.
 */

import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { MAX_NIGHTS } from '@/lib/business-rules';
import { addDaysIso, diffNightsIso, enumerateStayNights, getTodayIsoVietnam, isValidIsoDate, isValidUuid } from '@/lib/dates';
import { dbQuery, dbTransaction, toNum, type DbClient } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { logBookingEventTx } from '@/modules/bookings';
import { buildPolicySnapshot, parseHouseRules } from '@/lib/stay-policy';
import { parseLivingCosts } from '@/lib/living-costs';
import {
  dispatchBookingNotifications,
} from '@/modules/notification-outbox';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import {
  ACTIVE_EXTENSION_STATUSES,
  EXTENSION_HOLD_HOURS,
  EXTENSION_HOST_RESPONSE_HOURS,
  EXTENSION_MIN_NIGHTS,
  canTransitionExtension,
  computeExtensionQuote,
  isStayExtendable,
  type ExtensionQuote,
  type StayExtensionStatus,
} from '@/modules/stay-extension-core';
import {
  queueExtensionNotificationTx,
  type ExtensionEmailContext,
} from '@/modules/stay-extension-notify';
import { logAdminAudit } from '@/modules/admin-rbac';

export interface StayExtensionView {
  id: string;
  bookingId: string;
  status: StayExtensionStatus;
  oldCheckOut: string;
  requestedCheckOut: string;
  nights: number;
  nightlyRateVnd: number;
  rentVnd: number;
  feeVnd: number;
  totalVnd: number;
  quoteConfirmedAt: string | null;
  hostResponseDueAt: string | null;
  holdExpiresAt: string | null;
  guestNote: string;
  hostNote: string;
  refundRequired: boolean;
  createdAt: string;
  settledAt: string | null;
  /** True when the guest can still pay this request. */
  paymentOpen: boolean;
}

interface ExtensionRow extends Record<string, unknown> {
  id: string;
  booking_id: string;
  status: StayExtensionStatus;
  requested_check_out: string | Date;
  old_check_out: string | Date | null;
  extension_nights: number;
  nightly_rate_vnd: string | number;
  rent_vnd: string | number;
  fee_vnd: string | number;
  quoted_total_vnd: string | number;
  guest_note: string;
  host_note: string;
  hold_expires_at: string | null;
  host_response_due_at: string | null;
  guest_confirmed_at: string | null;
  settled_at: string | null;
  refund_required: boolean;
  created_at: string;
}

interface BookingRow extends Record<string, unknown> {
  id: string;
  booking_code: string;
  guest_id: string;
  stay_id: string;
  room_id: string;
  package_id: string;
  status: string;
  booking_status: string;
  stay_status: string;
  check_in: string | Date;
  check_out: string | Date;
  nights: number;
  checkout_confirmed_at: string | null;
  no_show_reported_at: string | null;
  title_en: string;
  title_vi: string;
  host_id: string;
  units_total: number;
  default_min_nights: number | null;
  extra_night_vnd: string | number;
  guests_count: number;
  adults_count?: number | string | null;
  children_count?: number | string | null;
  infants_count?: number | string | null;
  pets_count?: number | string | null;
  living_costs: unknown;
  house_rules: unknown;
  pet_friendly: boolean;
  cancellation_policy: string;
  checkin_from: string | null;
  checkout_before: string | null;
  guest_name: string;
  guest_email: string;
  guest_locale: string | null;
  host_name: string;
  host_email: string;
  host_locale: string | null;
}

function isoDate(value: string | Date | null | undefined): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function toView(row: ExtensionRow): StayExtensionView {
  const holdExpiresAt = row.hold_expires_at ? new Date(row.hold_expires_at).toISOString() : null;
  const paymentOpen =
    row.status === 'awaiting_payment' &&
    Boolean(holdExpiresAt) &&
    new Date(holdExpiresAt as string).getTime() > Date.now();
  return {
    id: row.id,
    bookingId: row.booking_id,
    status: row.status,
    oldCheckOut: isoDate(row.old_check_out),
    requestedCheckOut: isoDate(row.requested_check_out),
    nights: toNum(row.extension_nights),
    nightlyRateVnd: toNum(row.nightly_rate_vnd),
    rentVnd: toNum(row.rent_vnd),
    feeVnd: toNum(row.fee_vnd),
    totalVnd: toNum(row.quoted_total_vnd),
    quoteConfirmedAt: row.guest_confirmed_at ? new Date(row.guest_confirmed_at).toISOString() : null,
    hostResponseDueAt: row.host_response_due_at ? new Date(row.host_response_due_at).toISOString() : null,
    holdExpiresAt,
    guestNote: row.guest_note ?? '',
    hostNote: row.host_note ?? '',
    refundRequired: Boolean(row.refund_required),
    createdAt: new Date(row.created_at).toISOString(),
    settledAt: row.settled_at ? new Date(row.settled_at).toISOString() : null,
    paymentOpen,
  };
}

async function loadBooking(tx: DbClient, bookingId: string): Promise<BookingRow> {
  const res = await tx.query<BookingRow>(
    `SELECT b.id, b.booking_code, b.guest_id, b.stay_id, b.room_id, b.package_id, b.status,
            b.booking_status, b.stay_status, b.check_in, b.check_out, b.nights,
            b.checkout_confirmed_at, b.no_show_reported_at,
            s.title_en, s.title_vi, s.host_id, r.units_total, s.default_min_nights,
            s.living_costs, s.house_rules, s.pet_friendly, s.cancellation_policy,
            s.checkin_from, s.checkout_before,
            b.guests_count, b.adults_count, b.children_count, b.infants_count, b.pets_count,
            p.extra_night_vnd,
            g.full_name AS guest_name, g.email AS guest_email, g.preferred_locale AS guest_locale,
            h.full_name AS host_name, h.email AS host_email, h.preferred_locale AS host_locale
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     JOIN stay_rooms r ON r.id = b.room_id
     JOIN stay_packages p ON p.id = b.package_id
     JOIN users g ON g.id = b.guest_id
     JOIN users h ON h.id = s.host_id
     WHERE b.id = $1`,
    [bookingId],
  );
  const booking = res.rows[0];
  if (!booking) throw new AppError('NOT_FOUND', 'Booking not found.');
  return booking;
}

function assertGuestOwnsBooking(booking: BookingRow, actor: SessionUser): void {
  if (actor.role !== 'admin' && booking.guest_id !== actor.id) {
    throw new AppError('FORBIDDEN', 'This booking belongs to another member.');
  }
}

function assertExtendable(booking: BookingRow): void {
  if (booking.status === 'CANCELLED') {
    throw new AppError('CONFLICT', 'A cancelled booking cannot be extended.');
  }
  if (booking.booking_status !== 'confirmed') {
    throw new AppError('CONFLICT', 'Only confirmed bookings can be extended.');
  }
  if (!isStayExtendable(booking.stay_status)) {
    throw new AppError('CONFLICT', 'This stay is already closed and cannot be extended.');
  }
  if (booking.checkout_confirmed_at) {
    throw new AppError('CONFLICT', 'Check-out is already confirmed for this stay.');
  }
  if (booking.no_show_reported_at) {
    throw new AppError('CONFLICT', 'A no-show was reported for this booking.');
  }
}

/**
 * Availability + price for a new check-out date. Read-only: nothing is held and
 * nothing is written, so guests can explore options freely.
 */
export async function quoteStayExtension(
  actor: SessionUser,
  bookingId: string,
  requestedCheckOut: string,
): Promise<{
  quote: ExtensionQuote;
  available: boolean;
  unavailableDates: string[];
  oldCheckOut: string;
  requestedCheckOut: string;
  extraNightFallbackVnd: number;
}> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');
  if (!isValidIsoDate(requestedCheckOut)) {
    throw new AppError('VALIDATION_ERROR', 'New check-out date must be YYYY-MM-DD.');
  }

  // Release holds that already expired on this room before pricing availability.
  const roomHint = await dbQuery<{ room_id: string }>('SELECT room_id FROM bookings WHERE id = $1', [bookingId]);
  if (roomHint.rows[0]?.room_id) await releaseExpiredExtensionHolds([String(roomHint.rows[0].room_id)]);

  return dbTransaction(async (tx) => {
    const booking = await loadBooking(tx, bookingId);
    assertGuestOwnsBooking(booking, actor);
    assertExtendable(booking);

    const oldCheckOut = isoDate(booking.check_out);
    if (requestedCheckOut <= oldCheckOut) {
      throw new AppError('VALIDATION_ERROR', 'The new check-out must be after the current check-out.');
    }
    const nights = diffNightsIso(oldCheckOut, requestedCheckOut);
    if (nights < EXTENSION_MIN_NIGHTS) {
      throw new AppError('VALIDATION_ERROR', `An extension needs at least ${EXTENSION_MIN_NIGHTS} night.`);
    }
    if (toNum(booking.nights) + nights > MAX_NIGHTS) {
      throw new AppError('VALIDATION_ERROR', `A stay cannot exceed ${MAX_NIGHTS} nights in total.`);
    }

    const computed = await computeQuoteTx(tx, booking, oldCheckOut, requestedCheckOut);
    const availability = await checkAvailabilityTx(tx, booking, oldCheckOut, requestedCheckOut);
    return {
      quote: computed.quote,
      available: availability.unavailableDates.length === 0,
      unavailableDates: availability.unavailableDates,
      oldCheckOut,
      requestedCheckOut,
      extraNightFallbackVnd: toNum(booking.extra_night_vnd),
    };
  });
}

async function computeQuoteTx(
  tx: DbClient,
  booking: BookingRow,
  oldCheckOut: string,
  requestedCheckOut: string,
): Promise<{ quote: ExtensionQuote; rates: number[] }> {
  const nights = enumerateStayNights(oldCheckOut, requestedCheckOut);
  const overrideRes = await tx.query<{ stay_date: string | Date; custom_nightly_vnd: string | number | null }>(
    `SELECT stay_date, custom_nightly_vnd
     FROM room_night_locks
     WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $3::date`,
    [booking.room_id, oldCheckOut, requestedCheckOut],
  );
  const overrides = new Map<string, number>();
  for (const row of overrideRes.rows) {
    if (row.custom_nightly_vnd !== null && row.custom_nightly_vnd !== undefined) {
      overrides.set(isoDate(row.stay_date), toNum(row.custom_nightly_vnd));
    }
  }

  // Marginal night price of the existing package. A 7-night booking extended by
  // one night costs exactly one `extra_night_vnd`; per-date overrides win.
  const fallbackRate = Math.max(1, toNum(booking.extra_night_vnd));
  const rates = nights.map((dateIso) => overrides.get(dateIso) ?? fallbackRate);
  const feeConfig = await getPlatformFeeConfig(tx);
  const quote = computeExtensionQuote({
    nightlyRatesVnd: rates,
    feeRate: feeConfig.serviceFeeRate,
    existingNights: toNum(booking.nights),
  });
  return { quote, rates };
}

async function checkAvailabilityTx(
  tx: DbClient,
  booking: BookingRow,
  oldCheckOut: string,
  requestedCheckOut: string,
): Promise<{ unavailableDates: string[] }> {
  const unitsTotal = Math.max(1, toNum(booking.units_total));
  const res = await tx.query<{
    stay_date: string | Date;
    booked_units: number;
    blocked_units: number;
    held_units: number | null;
  }>(
    `SELECT stay_date, booked_units, blocked_units, COALESCE(held_units, 0) AS held_units
     FROM room_night_locks
     WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $3::date
     FOR UPDATE`,
    [booking.room_id, oldCheckOut, requestedCheckOut],
  );
  const unavailableDates: string[] = [];
  for (const row of res.rows) {
    const used = toNum(row.booked_units) + toNum(row.blocked_units) + toNum(row.held_units);
    if (used + 1 > unitsTotal) unavailableDates.push(isoDate(row.stay_date));
  }
  return { unavailableDates };
}

function emailCtxFrom(
  booking: BookingRow,
  ext: { id: string; requested_check_out: string | Date; old_check_out: string | Date | null; extension_nights: number; rent_vnd: string | number; fee_vnd: string | number; quoted_total_vnd: string | number; hold_expires_at?: string | null },
): ExtensionEmailContext {
  return {
    bookingId: booking.id,
    extensionId: ext.id,
    bookingCode: booking.booking_code,
    stayTitle: booking.title_en,
    guestName: booking.guest_name,
    guestEmail: booking.guest_email,
    guestLocale: booking.guest_locale === 'vi' ? 'vi' : 'en',
    hostName: booking.host_name,
    hostEmail: booking.host_email,
    hostLocale: booking.host_locale === 'vi' ? 'vi' : 'en',
    oldCheckOut: isoDate(ext.old_check_out ?? booking.check_out),
    newCheckOut: isoDate(ext.requested_check_out),
    nights: toNum(ext.extension_nights),
    rentVnd: toNum(ext.rent_vnd),
    feeVnd: toNum(ext.fee_vnd),
    totalVnd: toNum(ext.quoted_total_vnd),
    holdExpiresAt: ext.hold_expires_at ?? null,
  };
}

/** Guest submits an extension request. */
export async function createStayExtensionRequest(
  actor: SessionUser,
  bookingId: string,
  input: { requestedCheckOut: string; guestNote?: string; acceptedPolicy?: boolean },
): Promise<{ extension: StayExtensionView; quote: ExtensionQuote }> {
  if (!isValidUuid(bookingId)) throw new AppError('VALIDATION_ERROR', 'Invalid booking id.');
  if (!isValidIsoDate(input.requestedCheckOut)) {
    throw new AppError('VALIDATION_ERROR', 'New check-out date must be YYYY-MM-DD.');
  }
  const note = (input.guestNote ?? '').trim().slice(0, 500);
  // P8 — the guest re-reads and re-confirms the costs/rules for the extension.
  // Nothing on the original stay period is rewritten.
  if (input.acceptedPolicy !== true) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Confirm the costs, house rules and terms before requesting an extension.',
    );
  }

  const roomHint = await dbQuery<{ room_id: string }>('SELECT room_id FROM bookings WHERE id = $1', [bookingId]);
  if (roomHint.rows[0]?.room_id) await releaseExpiredExtensionHolds([String(roomHint.rows[0].room_id)]);

  const queued: Array<string | null> = [];
  const result = await dbTransaction(async (tx) => {
    const booking = await loadBooking(tx, bookingId);
    assertGuestOwnsBooking(booking, actor);
    assertExtendable(booking);

    const oldCheckOut = isoDate(booking.check_out);
    if (input.requestedCheckOut <= oldCheckOut) {
      throw new AppError('VALIDATION_ERROR', 'The new check-out must be after the current check-out.');
    }
    const nights = diffNightsIso(oldCheckOut, input.requestedCheckOut);
    if (nights < EXTENSION_MIN_NIGHTS) {
      throw new AppError('VALIDATION_ERROR', `An extension needs at least ${EXTENSION_MIN_NIGHTS} night.`);
    }
    if (toNum(booking.nights) + nights > MAX_NIGHTS) {
      throw new AppError('VALIDATION_ERROR', `A stay cannot exceed ${MAX_NIGHTS} nights in total.`);
    }

    const activeRes = await tx.query<{ id: string }>(
      `SELECT id FROM stay_extension_requests
       WHERE booking_id = $1 AND status = ANY($2::text[])
       FOR UPDATE`,
      [booking.id, ACTIVE_EXTENSION_STATUSES],
    );
    if (activeRes.rows[0]) {
      throw new AppError('CONFLICT', 'There is already an open extension request for this booking.');
    }

    const { quote } = await computeQuoteTx(tx, booking, oldCheckOut, input.requestedCheckOut);
    const availability = await checkAvailabilityTx(tx, booking, oldCheckOut, input.requestedCheckOut);
    if (availability.unavailableDates.length > 0) {
      throw new AppError(
        'UNAVAILABLE',
        `The room is already taken on ${availability.unavailableDates[0]} and later nights.`,
      );
    }

    const id = crypto.randomUUID();
    // Snapshot of the policy that applies to the extended stay. The original
    // booking row is never touched: this is additive, not retroactive.
    const policySnapshot = buildPolicySnapshot({
      houseRules: parseHouseRules(booking.house_rules),
      petFriendly: Boolean(booking.pet_friendly),
      checkinFrom: booking.checkin_from ?? '',
      checkoutBefore: booking.checkout_before ?? '',
      minNights: toNum(booking.default_min_nights) || toNum(booking.nights),
      livingCosts: parseLivingCosts(booking.living_costs),
      nights: toNum(booking.nights) + quote.nights,
      guests: Math.max(1, toNum(booking.guests_count, 1)),
      // The extension is priced for the same party, so a declared pet fee keeps
      // counting the pets that are actually arriving.
      party: {
        adultsCount: toNum(booking.adults_count, 0) || Math.max(1, toNum(booking.guests_count, 1)),
        childrenCount: toNum(booking.children_count, 0),
        infantsCount: toNum(booking.infants_count, 0),
        petsCount: toNum(booking.pets_count, 0),
      },
      cancellationPolicy: booking.cancellation_policy,
    });
    await tx.query(
      `INSERT INTO stay_extension_requests (
         id, booking_id, requested_check_out, status, quoted_total_vnd, fee_vnd, guest_note,
         extension_nights, nightly_rate_vnd, rent_vnd, old_check_out,
         host_response_due_at, last_action_by, created_at, updated_at, policy_snapshot
       ) VALUES ($1,$2,$3::date,'pending_host',$4,$5,$6,$7,$8,$9,$10::date,$11,'guest',NOW(),NOW(),$12::jsonb)`,
      [
        id,
        booking.id,
        input.requestedCheckOut,
        quote.totalVnd,
        quote.feeVnd,
        note,
        quote.nights,
        quote.nightlyRateVnd,
        quote.rentVnd,
        oldCheckOut,
        new Date(Date.now() + EXTENSION_HOST_RESPONSE_HOURS * 3_600_000).toISOString(),
        JSON.stringify(policySnapshot),
      ],
    );

    const rowRes = await tx.query<ExtensionRow>('SELECT * FROM stay_extension_requests WHERE id = $1', [id]);
    const row = rowRes.rows[0];

    queued.push(
      await queueExtensionNotificationTx(tx, {
        kind: 'extension_requested_host',
        recipientRole: 'host',
        ctx: emailCtxFrom(booking, row),
      }),
    );

    await logBookingEventTx(tx, {
      bookingId: booking.id,
      actorUserId: actor.id,
      actorRole: 'guest',
      eventType: 'extension_requested',
      summary: `Guest requested an extension to ${input.requestedCheckOut} (${quote.nights} night(s)).`,
      metadata: { extensionId: id, rentVnd: quote.rentVnd, feeVnd: quote.feeVnd },
    });

    return { extension: toView(row), quote };
  });

  await dispatchBookingNotifications(queued);
  return result;
}

/** Guest cancels their own request (or admin cancels on their behalf). */
export async function cancelStayExtension(
  actor: SessionUser,
  extensionId: string,
  reason?: string,
): Promise<{ extension: StayExtensionView }> {
  if (!isValidUuid(extensionId)) throw new AppError('VALIDATION_ERROR', 'Invalid extension id.');
  const queued: Array<string | null> = [];

  const result = await dbTransaction(async (tx) => {
    const extRes = await tx.query<ExtensionRow>(
      'SELECT * FROM stay_extension_requests WHERE id = $1 FOR UPDATE',
      [extensionId],
    );
    const ext = extRes.rows[0];
    if (!ext) throw new AppError('NOT_FOUND', 'Extension request not found.');
    const booking = await loadBooking(tx, ext.booking_id);

    const isGuest = booking.guest_id === actor.id;
    const isHost = booking.host_id === actor.id;
    if (actor.role !== 'admin' && !isGuest && !isHost) {
      throw new AppError('FORBIDDEN', 'You cannot cancel this extension request.');
    }
    if (ext.status === 'confirmed') {
      throw new AppError('CONFLICT', 'A confirmed extension cannot be cancelled here.');
    }
    if (!canTransitionExtension(ext.status, 'cancelled')) {
      throw new AppError('CONFLICT', `A ${ext.status} request cannot be cancelled.`);
    }

    if (ext.status === 'awaiting_payment' && ext.hold_expires_at) {
      for (const dateIso of enumerateStayNights(isoDate(ext.old_check_out ?? booking.check_out), isoDate(ext.requested_check_out))) {
        await tx.query(
          `UPDATE room_night_locks SET held_units = GREATEST(0, held_units - 1)
           WHERE room_id = $1 AND stay_date = $2::date`,
          [booking.room_id, dateIso],
        );
      }
    }

    const actorKind = actor.role === 'admin' ? 'admin' : isHost ? 'host' : 'guest';
    await tx.query(
      `UPDATE stay_extension_requests
       SET status = 'cancelled', cancelled_at = NOW(), cancelled_reason = $2,
           last_action_by = $3, updated_at = NOW()
       WHERE id = $1`,
      [extensionId, (reason ?? '').slice(0, 300), actorKind],
    );

    const ctx = emailCtxFrom(booking, ext);
    queued.push(
      await queueExtensionNotificationTx(tx, {
        kind: actorKind === 'guest' ? 'extension_cancelled_host' : 'extension_cancelled_guest',
        recipientRole: actorKind === 'guest' ? 'host' : 'guest',
        ctx,
      }),
    );

    await logBookingEventTx(tx, {
      bookingId: booking.id,
      actorUserId: actor.id,
      actorRole: actorKind === 'host' ? 'host' : actorKind === 'admin' ? 'admin' : 'guest',
      eventType: 'extension_cancelled',
      summary: `Extension request cancelled by ${actorKind}.`,
      metadata: { extensionId, reason: reason ?? '' },
    });

    const rowRes = await tx.query<ExtensionRow>('SELECT * FROM stay_extension_requests WHERE id = $1', [extensionId]);
    return { extension: toView(rowRes.rows[0]) };
  });

  await dispatchBookingNotifications(queued);
  return result;
}

/** Host (or admin) approves or rejects the request. */
export async function decideStayExtensionAsHost(
  actor: SessionUser,
  extensionId: string,
  input: { decision: 'approve' | 'reject'; hostNote?: string },
): Promise<{ extension: StayExtensionView; unavailableDates?: string[] }> {
  if (!isValidUuid(extensionId)) throw new AppError('VALIDATION_ERROR', 'Invalid extension id.');
  const note = (input.hostNote ?? '').trim().slice(0, 500);
  const queued: Array<string | null> = [];

  const result = await dbTransaction(async (tx) => {
    const extRes = await tx.query<ExtensionRow>(
      'SELECT * FROM stay_extension_requests WHERE id = $1 FOR UPDATE',
      [extensionId],
    );
    const ext = extRes.rows[0];
    if (!ext) throw new AppError('NOT_FOUND', 'Extension request not found.');
    const booking = await loadBooking(tx, ext.booking_id);

    if (actor.role !== 'admin' && booking.host_id !== actor.id) {
      throw new AppError('FORBIDDEN', 'Only the host of this stay can decide the extension.');
    }
    if (ext.status === 'awaiting_payment' || ext.status === 'confirmed') {
      // Idempotent: the host refreshed while the guest was paying.
      return { extension: toView(ext) };
    }
    if (!canTransitionExtension(ext.status, input.decision === 'approve' ? 'awaiting_payment' : 'rejected')) {
      throw new AppError('CONFLICT', `A ${ext.status} request can no longer be decided.`);
    }

    if (input.decision === 'reject') {
      await tx.query(
        `UPDATE stay_extension_requests
         SET status = 'rejected', decided_at = NOW(), host_note = $2, last_action_by = 'host', updated_at = NOW()
         WHERE id = $1`,
        [extensionId, note],
      );
      queued.push(
        await queueExtensionNotificationTx(tx, {
          kind: 'extension_rejected_guest',
          recipientRole: 'guest',
          ctx: emailCtxFrom(booking, ext),
        }),
      );
      await logBookingEventTx(tx, {
        bookingId: booking.id,
        actorUserId: actor.id,
        actorRole: actor.role === 'admin' ? 'admin' : 'host',
        eventType: 'extension_rejected',
        summary: 'Host declined the extension request.',
        metadata: { extensionId, hostNote: note },
      });
      const rowRes = await tx.query<ExtensionRow>('SELECT * FROM stay_extension_requests WHERE id = $1', [extensionId]);
      return { extension: toView(rowRes.rows[0]) };
    }

    // Approve: hold the exact room for the extension window, re-checking the
    // inventory under a row lock so two approvals can never both succeed.
    const oldCheckOut = isoDate(ext.old_check_out ?? booking.check_out);
    const newCheckOut = isoDate(ext.requested_check_out);
    if (isoDate(booking.check_out) !== oldCheckOut) {
      throw new AppError('CONFLICT', 'The booking dates changed; ask the guest to send a new request.');
    }
    const unitsTotal = Math.max(1, toNum(booking.units_total));
    for (const dateIso of enumerateStayNights(oldCheckOut, newCheckOut)) {
      await tx.query(
        `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units, held_units)
         VALUES ($1, $2, $3::date, 0, 0, 0)
         ON CONFLICT (room_id, stay_date) DO NOTHING`,
        [crypto.randomUUID(), booking.room_id, dateIso],
      );
      const lockRes = await tx.query<{ id: string; booked_units: number; blocked_units: number; held_units: number }>(
        `SELECT id, booked_units, blocked_units, COALESCE(held_units, 0) AS held_units
         FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date FOR UPDATE`,
        [booking.room_id, dateIso],
      );
      const lock = lockRes.rows[0];
      const used = toNum(lock.booked_units) + toNum(lock.blocked_units) + toNum(lock.held_units);
      if (used + 1 > unitsTotal) {
        await tx.query(
          `UPDATE stay_extension_requests
           SET status = 'rejected', decided_at = NOW(), host_note = $2,
               cancelled_reason = 'no_availability', last_action_by = 'host', updated_at = NOW()
           WHERE id = $1`,
          [extensionId, note],
        );
        queued.push(
          await queueExtensionNotificationTx(tx, {
            kind: 'extension_rejected_guest',
            recipientRole: 'guest',
            ctx: emailCtxFrom(booking, ext),
          }),
        );
        await logBookingEventTx(tx, {
          bookingId: booking.id,
          actorUserId: actor.id,
          actorRole: 'host',
          eventType: 'extension_rejected_no_availability',
          summary: 'Extension could not be approved: the room was taken on one of the nights.',
          metadata: { extensionId, unavailableDate: dateIso },
        });
        const rowRes = await tx.query<ExtensionRow>(
          'SELECT * FROM stay_extension_requests WHERE id = $1',
          [extensionId],
        );
        return { extension: toView(rowRes.rows[0]), unavailableDates: [dateIso] };
      }
      await tx.query('UPDATE room_night_locks SET held_units = held_units + 1 WHERE id = $1', [lock.id]);
    }

    const holdExpiresAt = new Date(Date.now() + EXTENSION_HOLD_HOURS * 3_600_000).toISOString();
    await tx.query(
      `UPDATE stay_extension_requests
       SET status = 'awaiting_payment', decided_at = NOW(), host_note = $2,
           hold_expires_at = $3, last_action_by = 'host', updated_at = NOW()
       WHERE id = $1`,
      [extensionId, note, holdExpiresAt],
    );

    queued.push(
      await queueExtensionNotificationTx(tx, {
        kind: 'extension_approved_guest',
        recipientRole: 'guest',
        ctx: { ...emailCtxFrom(booking, ext), holdExpiresAt },
      }),
    );
    await logBookingEventTx(tx, {
      bookingId: booking.id,
      actorUserId: actor.id,
      actorRole: actor.role === 'admin' ? 'admin' : 'host',
      eventType: 'extension_approved',
      summary: `Host approved the extension to ${newCheckOut}; room held until payment.`,
      metadata: { extensionId, holdExpiresAt },
    });

    const rowRes = await tx.query<ExtensionRow>('SELECT * FROM stay_extension_requests WHERE id = $1', [extensionId]);
    return { extension: toView(rowRes.rows[0]) };
  });

  await dispatchBookingNotifications(queued);
  return result;
}

/**
 * Guest confirms the final quoted price. Required before the payment session can
 * be created — this is the "khách xác nhận mức giá cuối cùng" step.
 */
export async function confirmStayExtensionQuote(
  actor: SessionUser,
  extensionId: string,
): Promise<{ extension: StayExtensionView }> {
  if (!isValidUuid(extensionId)) throw new AppError('VALIDATION_ERROR', 'Invalid extension id.');
  return dbTransaction(async (tx) => {
    const extRes = await tx.query<ExtensionRow>(
      'SELECT * FROM stay_extension_requests WHERE id = $1 FOR UPDATE',
      [extensionId],
    );
    const ext = extRes.rows[0];
    if (!ext) throw new AppError('NOT_FOUND', 'Extension request not found.');
    const booking = await loadBooking(tx, ext.booking_id);
    assertGuestOwnsBooking(booking, actor);

    if (ext.status !== 'awaiting_payment') {
      throw new AppError('CONFLICT', 'This request is not waiting for your payment.');
    }
    if (ext.hold_expires_at && new Date(ext.hold_expires_at).getTime() <= Date.now()) {
      throw new AppError('CONFLICT', 'The room hold expired. Please send a new request.');
    }
    if (!ext.guest_confirmed_at) {
      await tx.query(
        `UPDATE stay_extension_requests
         SET guest_confirmed_at = NOW(), last_action_by = 'guest', updated_at = NOW()
         WHERE id = $1`,
        [extensionId],
      );
    }
    const rowRes = await tx.query<ExtensionRow>('SELECT * FROM stay_extension_requests WHERE id = $1', [extensionId]);
    return { extension: toView(rowRes.rows[0]) };
  });
}

/** Extension requests for a set of bookings (My Trips payload). */
export async function getStayExtensionsForBookings(
  bookingIds: string[],
): Promise<Map<string, StayExtensionView[]>> {
  const map = new Map<string, StayExtensionView[]>();
  if (bookingIds.length === 0) return map;
  const res = await dbQuery<ExtensionRow>(
    `SELECT * FROM stay_extension_requests
     WHERE booking_id = ANY($1::uuid[])
     ORDER BY created_at DESC`,
    [bookingIds],
  );
  for (const row of res.rows) {
    const list = map.get(row.booking_id) ?? [];
    list.push(toView(row));
    map.set(row.booking_id, list);
  }
  return map;
}

/** Host inbox: requests that need a decision, plus the ones in payment. */
export async function listHostStayExtensions(actor: SessionUser): Promise<{
  extensions: Array<StayExtensionView & { bookingCode: string; stayTitle: string; guestName: string; checkIn: string }>;
}> {
  const res = await dbQuery<
    ExtensionRow & {
      booking_code: string;
      stay_title: string;
      guest_name: string;
      check_in: string | Date;
    }
  >(
    `SELECT e.*, b.booking_code, s.title_en AS stay_title, g.full_name AS guest_name, b.check_in
     FROM stay_extension_requests e
     JOIN bookings b ON b.id = e.booking_id
     JOIN stays s ON s.id = b.stay_id
     JOIN users g ON g.id = b.guest_id
     WHERE s.host_id = $1
       AND e.status IN ('pending_host', 'awaiting_payment')
     ORDER BY CASE e.status WHEN 'pending_host' THEN 0 ELSE 1 END, e.created_at ASC`,
    [actor.id],
  );
  return {
    extensions: res.rows.map((row) => ({
      ...toView(row),
      bookingCode: String(row.booking_code),
      stayTitle: String(row.stay_title),
      guestName: String(row.guest_name),
      checkIn: isoDate(row.check_in),
    })),
  };
}

/**
 * Expire stale requests.
 * - no host decision within the response window -> expired
 * - guest did not pay within the hold window -> expired + hold released
 *
 * Called by the daily cron (all rooms) and lazily by availability-sensitive
 * paths (`releaseExpiredExtensionHolds`) so a dead hold can never keep a room
 * locked for up to 24 hours just because the cron has not run yet.
 *
 * `dispatch: false` keeps the notification rows `pending` (the cron's retry
 * sweep sends them) so a search/quote request never waits on the email provider.
 */
export async function expireStaleStayExtensions(
  now: Date = new Date(),
  options: { roomIds?: string[]; dispatch?: boolean } = {},
): Promise<{
  expiredUnanswered: number;
  expiredUnpaid: number;
  queuedNotifications: number;
}> {
  const roomIds = (options.roomIds ?? []).filter((id) => isValidUuid(id));
  if (options.roomIds && options.roomIds.length > 0 && roomIds.length === 0) {
    return { expiredUnanswered: 0, expiredUnpaid: 0, queuedNotifications: 0 };
  }
  const roomFilter = roomIds.length > 0 ? 'AND b.room_id = ANY($2::uuid[])' : '';
  const staleRes = await dbQuery<{ id: string }>(
    `SELECT e.id FROM stay_extension_requests e
     JOIN bookings b ON b.id = e.booking_id
     WHERE ((e.status = 'pending_host' AND e.host_response_due_at IS NOT NULL AND e.host_response_due_at <= $1::timestamptz)
        OR (e.status = 'awaiting_payment' AND e.hold_expires_at IS NOT NULL AND e.hold_expires_at <= $1::timestamptz))
       ${roomFilter}
     ORDER BY e.created_at ASC
     LIMIT 200`,
    roomIds.length > 0 ? [now.toISOString(), roomIds] : [now.toISOString()],
  );

  let expiredUnanswered = 0;
  let expiredUnpaid = 0;
  const dispatched: Array<string | null> = [];

  for (const row of staleRes.rows) {
    const queued: Array<string | null> = [];
    const kind = await dbTransaction(async (tx) => {
      const extRes = await tx.query<ExtensionRow>(
        'SELECT * FROM stay_extension_requests WHERE id = $1 FOR UPDATE',
        [row.id],
      );
      const ext = extRes.rows[0];
      if (!ext) return null;
      const isUnanswered = ext.status === 'pending_host';
      const isUnpaid = ext.status === 'awaiting_payment' && ext.hold_expires_at && new Date(ext.hold_expires_at) <= now;
      if (!isUnanswered && !isUnpaid) return null;

      const booking = await loadBooking(tx, ext.booking_id);

      if (isUnpaid) {
        for (const dateIso of enumerateStayNights(isoDate(ext.old_check_out ?? booking.check_out), isoDate(ext.requested_check_out))) {
          await tx.query(
            `UPDATE room_night_locks SET held_units = GREATEST(0, held_units - 1)
             WHERE room_id = $1 AND stay_date = $2::date`,
            [booking.room_id, dateIso],
          );
        }
      }

      await tx.query(
        `UPDATE stay_extension_requests
         SET status = 'expired', expired_at = NOW(),
             cancelled_reason = $2, last_action_by = 'system', updated_at = NOW()
         WHERE id = $1`,
        [row.id, isUnpaid ? 'hold_expired' : 'host_unresponsive'],
      );

      const ctx = emailCtxFrom(booking, ext);
      queued.push(
        await queueExtensionNotificationTx(tx, {
          kind: 'extension_expired_guest',
          recipientRole: 'guest',
          ctx,
        }),
      );
      queued.push(
        await queueExtensionNotificationTx(tx, {
          kind: 'extension_expired_host',
          recipientRole: 'host',
          ctx,
        }),
      );
      await logBookingEventTx(tx, {
        bookingId: booking.id,
        actorRole: 'system',
        eventType: 'extension_expired',
        summary: isUnpaid
          ? 'Extension expired: the guest did not pay the platform fee in time.'
          : 'Extension expired: the host did not respond in time.',
        metadata: { extensionId: row.id },
      });
      return isUnpaid ? 'unpaid' : 'unanswered';
    });

    if (kind === 'unpaid') expiredUnpaid += 1;
    if (kind === 'unanswered') expiredUnanswered += 1;
    dispatched.push(...queued);
  }

  if (options.dispatch !== false) await dispatchBookingNotifications(dispatched);
  return { expiredUnanswered, expiredUnpaid, queuedNotifications: dispatched.filter(Boolean).length };
}

/**
 * Lazy release for a date window: used by search availability (P6 §6) so a
 * stale hold on the searched dates never hides a room from results.
 */
export async function releaseExpiredHoldsTouchingDates(
  checkIn: string,
  checkOut: string,
): Promise<number> {
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) return 0;
  try {
    const res = await dbQuery<{ room_id: string }>(
      `SELECT DISTINCT b.room_id
       FROM stay_extension_requests e
       JOIN bookings b ON b.id = e.booking_id
       WHERE e.status = 'awaiting_payment'
         AND e.hold_expires_at IS NOT NULL
         AND e.hold_expires_at <= NOW()
         AND e.requested_check_out > $1::date
         AND COALESCE(e.old_check_out, b.check_out) < $2::date
       LIMIT 200`,
      [checkIn, checkOut],
    );
    return releaseExpiredExtensionHolds(res.rows.map((r) => String(r.room_id)));
  } catch {
    return 0;
  }
}

/**
 * Lazy release used by quote / request / booking availability checks (P6 §6):
 * expired holds are released the moment someone needs the room, instead of
 * waiting for the next daily cron run. Notifications stay queued for the cron.
 */
export async function releaseExpiredExtensionHolds(roomIds: string[]): Promise<number> {
  const ids = Array.from(new Set(roomIds.filter((id) => isValidUuid(id))));
  if (ids.length === 0) return 0;
  try {
    const out = await expireStaleStayExtensions(new Date(), { roomIds: ids, dispatch: false });
    return out.expiredUnpaid;
  } catch {
    // Never block a booking/quote because the sweep hiccuped — the cron retries.
    return 0;
  }
}

/**
 * Admin intervention (P5B §6): release a stuck request and/or expire it.
 * Always audited — admin operations must leave a trail.
 */
export async function cancelStayExtensionAsAdmin(
  actor: SessionUser,
  extensionId: string,
  reason: string,
): Promise<{ extension: StayExtensionView }> {
  if (!reason.trim()) throw new AppError('VALIDATION_ERROR', 'A reason is required.');
  const result = await cancelStayExtension(actor, extensionId, reason.trim());
  await logAdminAudit({
    actor,
    module: 'operations',
    action: 'cancel_stay_extension',
    entityType: 'stay_extension_request',
    entityId: extensionId,
    reason: reason.trim(),
    before: { status: 'active' },
    after: { status: result.extension.status },
  });
  return result;
}

/** Small helper for UI copy: tonight + n days in Asia/Ho_Chi_Minh. */
export function defaultExtensionCheckOut(currentCheckOut: string, nights = 2): string {
  const today = getTodayIsoVietnam();
  const base = currentCheckOut >= today ? currentCheckOut : today;
  return addDaysIso(base, Math.max(EXTENSION_MIN_NIGHTS, nights));
}
