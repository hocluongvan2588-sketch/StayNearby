/**
 * Stay Extension — payment settlement (P5B §4/§5).
 *
 * Runs inside the SAME transaction that marks the payment transaction as paid
 * (`finalizeTransactionPaid`), so:
 * - a successful payment can never confirm an extension without updating the
 *   booking, and a booking update failure rolls the payment back to `pending`
 *   so the gateway webhook retry can finish the job;
 * - a duplicate webhook is idempotent (extension already `confirmed`);
 * - a payment that arrives after the request expired/cancelled never silently
 *   extends the stay: the request is flagged `refund_required`, a refund request
 *   is queued for operations, and the guest is notified.
 *
 * Inventory: the hold booked at host approval (`room_night_locks.held_units`) is
 * converted into `booked_units` under a row lock, after re-verifying the exact
 * room the guest is staying in. Competing requests can never double-book.
 */

import crypto from 'node:crypto';
import { diffNightsIso, enumerateStayNights } from '@/lib/dates';
import { toNum, type DbClient } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { logBookingEventTx } from '@/modules/bookings';
import {
  queueExtensionNotificationTx,
  type ExtensionEmailContext,
} from '@/modules/stay-extension-notify';
import { isStayExtendable, type StayExtensionStatus } from '@/modules/stay-extension-core';

export interface SettleExtensionPaymentResult {
  outcome: 'confirmed' | 'already_confirmed' | 'refund_required' | 'refund_already_queued';
  extensionId: string;
  bookingId: string;
  checkOut?: string;
  nights?: number;
  refundRequestId?: string;
  queuedNotifications: Array<string | null>;
}

interface ExtensionRow extends Record<string, unknown> {
  id: string;
  booking_id: string;
  status: StayExtensionStatus;
  requested_check_out: string | Date;
  old_check_out: string | Date | null;
  extension_nights: number;
  rent_vnd: string | number;
  fee_vnd: string | number;
  quoted_total_vnd: string | number;
  guest_note: string;
  hold_expires_at: string | null;
  refund_required: boolean;
}

interface BookingRow extends Record<string, unknown> {
  id: string;
  booking_code: string;
  guest_id: string;
  stay_id: string;
  room_id: string;
  status: string;
  booking_status: string;
  stay_status: string;
  check_in: string | Date;
  check_out: string | Date;
  nights: number;
  wholesale_total_vnd: string | number;
  service_fee_vnd: string | number;
  pay_at_checkin_vnd: string | number;
  booking_fee_online_vnd: string | number;
  guest_total_vnd: string | number;
  title_en: string;
  title_vi: string;
  host_id: string;
  units_total: number;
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

async function loadRows(
  tx: DbClient,
  extensionId: string,
): Promise<{ ext: ExtensionRow; booking: BookingRow }> {
  const extRes = await tx.query<ExtensionRow>(
    `SELECT * FROM stay_extension_requests WHERE id = $1 FOR UPDATE`,
    [extensionId],
  );
  const ext = extRes.rows[0];
  if (!ext) throw new AppError('NOT_FOUND', 'Extension request not found.');

  const bookingRes = await tx.query<BookingRow>(
    `SELECT b.id, b.booking_code, b.guest_id, b.stay_id, b.room_id, b.status, b.booking_status,
            b.stay_status, b.check_in, b.check_out, b.nights, b.wholesale_total_vnd,
            b.service_fee_vnd, b.pay_at_checkin_vnd, b.booking_fee_online_vnd, b.guest_total_vnd,
            s.title_en, s.title_vi, s.host_id, r.units_total,
            g.full_name AS guest_name, g.email AS guest_email, g.preferred_locale AS guest_locale,
            h.full_name AS host_name, h.email AS host_email, h.preferred_locale AS host_locale
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     JOIN stay_rooms r ON r.id = b.room_id
     JOIN users g ON g.id = b.guest_id
     JOIN users h ON h.id = s.host_id
     WHERE b.id = $1
     FOR UPDATE OF b`,
    [ext.booking_id],
  );
  const booking = bookingRes.rows[0];
  if (!booking) throw new AppError('NOT_FOUND', 'Booking not found.');
  return { ext, booking };
}

function emailContext(ext: ExtensionRow, booking: BookingRow): ExtensionEmailContext {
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
    holdExpiresAt: ext.hold_expires_at,
  };
}

/**
 * Release the inventory hold created when the host approved the request.
 * Returns true when a hold was actually released (idempotent otherwise).
 */
async function releaseHoldTx(tx: DbClient, ext: ExtensionRow, booking: BookingRow): Promise<boolean> {
  if (ext.status !== 'awaiting_payment' || !ext.hold_expires_at) return false;
  const oldCheckOut = isoDate(ext.old_check_out ?? booking.check_out);
  const newCheckOut = isoDate(ext.requested_check_out);
  const nights = enumerateStayNights(oldCheckOut, newCheckOut);
  for (const dateIso of nights) {
    await tx.query(
      `UPDATE room_night_locks
       SET held_units = GREATEST(0, held_units - 1)
       WHERE room_id = $1 AND stay_date = $2::date`,
      [booking.room_id, dateIso],
    );
  }
  return true;
}

/**
 * Convert the hold into confirmed room nights and verify availability one final
 * time. Any conflict aborts the whole payment transaction.
 */
async function bookExtensionNightsTx(
  tx: DbClient,
  ext: ExtensionRow,
  booking: BookingRow,
): Promise<void> {
  const oldCheckOut = isoDate(ext.old_check_out ?? booking.check_out);
  const newCheckOut = isoDate(ext.requested_check_out);
  const nights = enumerateStayNights(oldCheckOut, newCheckOut);
  const unitsTotal = toNum(booking.units_total) || 1;

  for (const dateIso of nights) {
    await tx.query(
      `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units, held_units)
       VALUES ($1, $2, $3::date, 0, 0, 0)
       ON CONFLICT (room_id, stay_date) DO NOTHING`,
      [crypto.randomUUID(), booking.room_id, dateIso],
    );
    const lockRes = await tx.query<{ id: string; booked_units: number; blocked_units: number; held_units: number }>(
      `SELECT id, booked_units, blocked_units, held_units
       FROM room_night_locks
       WHERE room_id = $1 AND stay_date = $2::date
       FOR UPDATE`,
      [booking.room_id, dateIso],
    );
    const lock = lockRes.rows[0];
    if (!lock) throw new AppError('CONFLICT', 'Room inventory row disappeared during confirmation.');

    // Our own hold is released first so it cannot block its own confirmation.
    const heldAfterRelease = Math.max(0, toNum(lock.held_units) - 1);
    if (toNum(lock.booked_units) + toNum(lock.blocked_units) + heldAfterRelease + 1 > unitsTotal) {
      throw new AppError(
        'CONFLICT',
        `The room is no longer available on ${dateIso}. Nothing was charged beyond the platform fee already received.`,
      );
    }
    await tx.query(
      `UPDATE room_night_locks
       SET held_units = $2, booked_units = booked_units + 1
       WHERE id = $1`,
      [lock.id, heldAfterRelease],
    );
  }
}

async function queueRefundTx(
  tx: DbClient,
  ext: ExtensionRow,
  booking: BookingRow,
  transactionId: string,
  feeVnd: number,
  reason: string,
): Promise<{ refundRequestId: string; queuedNotifications: Array<string | null> }> {
  const refundId = crypto.randomUUID();
  await tx.query(
    `INSERT INTO refund_requests (
       id, booking_id, payment_transaction_id, requested_by, refund_type,
       amount_vnd, reason, status, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,'admin_goodwill',$5,$6,'requested',NOW(),NOW())`,
    [refundId, booking.id, transactionId, booking.guest_id, feeVnd, reason],
  );
  await tx.query(
    `UPDATE stay_extension_requests
     SET refund_required = TRUE, updated_at = NOW(), cancelled_reason = $2
     WHERE id = $1`,
    [ext.id, reason],
  );

  const ctx = emailContext(ext, booking);
  const queued = [
    await queueExtensionNotificationTx(tx, {
      kind: 'extension_refund_required_guest',
      recipientRole: 'guest',
      ctx: { ...ctx, feeVnd },
    }),
  ];
  await logBookingEventTx(tx, {
    bookingId: booking.id,
    actorRole: 'system',
    eventType: 'extension_refund_required',
    summary: 'Extension fee received after the request was no longer valid — refund queued.',
    metadata: { extensionId: ext.id, refundRequestId: refundId, reason, transactionId },
  });
  return { refundRequestId: refundId, queuedNotifications: queued };
}

/**
 * Settle a paid extension-fee transaction. Must be called with the payment
 * transaction's client so the payment row, the booking, the inventory and the
 * extension row all commit together.
 */
export async function settleExtensionPaymentTx(
  tx: DbClient,
  params: {
    extensionId: string;
    transactionId: string;
    paidAmountVnd?: number;
  },
): Promise<SettleExtensionPaymentResult> {
  const { ext, booking } = await loadRows(tx, params.extensionId);

  if (ext.status === 'confirmed') {
    return {
      outcome: 'already_confirmed',
      extensionId: ext.id,
      bookingId: booking.id,
      checkOut: isoDate(ext.requested_check_out),
      nights: toNum(ext.extension_nights),
      queuedNotifications: [],
    };
  }

  const feeVnd = toNum(ext.fee_vnd);
  if (typeof params.paidAmountVnd === 'number' && params.paidAmountVnd > 0 && params.paidAmountVnd < feeVnd) {
    // Partial payment: the extension can never be confirmed. Release the hold,
    // close the request and refund exactly what arrived (P6 §4 money integrity).
    if (ext.status === 'awaiting_payment') {
      await releaseHoldTx(tx, ext, booking);
      await tx.query(
        `UPDATE stay_extension_requests
         SET status = 'expired', cancelled_reason = 'underpaid_on_payment', expired_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'awaiting_payment'`,
        [ext.id],
      );
    }
    const refund = await queueRefundTx(
      tx,
      ext,
      booking,
      params.transactionId,
      params.paidAmountVnd,
      `Partial extension payment received (${params.paidAmountVnd} of ${feeVnd} VND); the extension was not confirmed and the transfer must be refunded.`,
    );
    return {
      outcome: 'refund_required',
      extensionId: ext.id,
      bookingId: booking.id,
      refundRequestId: refund.refundRequestId,
      queuedNotifications: refund.queuedNotifications,
    };
  }

  const holdExpired = !ext.hold_expires_at || new Date(ext.hold_expires_at).getTime() <= Date.now();
  const bookingMoved = isoDate(booking.check_out) !== isoDate(ext.old_check_out ?? booking.check_out);
  const bookingClosed =
    booking.status === 'CANCELLED' || booking.stay_status === 'checked_out' || booking.stay_status === 'no_show';
  const guestConfirmed = ext.guest_confirmed_at !== null && ext.guest_confirmed_at !== undefined;

  // Payment that cannot (or must not) become an extension: refund through the
  // existing refund process, never extend silently.
  if (ext.status !== 'awaiting_payment' || holdExpired || bookingMoved || bookingClosed || !guestConfirmed) {
    if (ext.refund_required) {
      return {
        outcome: 'refund_already_queued',
        extensionId: ext.id,
        bookingId: booking.id,
        queuedNotifications: [],
      };
    }
    if (ext.status === 'awaiting_payment') {
      await releaseHoldTx(tx, ext, booking);
      await tx.query(
        `UPDATE stay_extension_requests
         SET status = 'expired', cancelled_reason = $2, expired_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'awaiting_payment'`,
        [ext.id, holdExpired ? 'hold_expired_on_payment' : 'request_not_payable'],
      );
    }
    const reason = holdExpired
      ? 'Payment received after the room hold expired; the extension could not be confirmed.'
      : bookingMoved
        ? 'Payment received after the booking check-out had already changed.'
        : bookingClosed
          ? 'Payment received after the booking was closed.'
          : 'Payment received for a request that was no longer payable.';
    const refund = await queueRefundTx(tx, ext, booking, params.transactionId, feeVnd, reason);
    return {
      outcome: 'refund_required',
      extensionId: ext.id,
      bookingId: booking.id,
      refundRequestId: refund.refundRequestId,
      queuedNotifications: refund.queuedNotifications,
    };
  }

  if (!isStayExtendable(booking.stay_status)) {
    throw new AppError('CONFLICT', `A stay in state "${booking.stay_status}" cannot be extended.`);
  }

  const extensionNights = diffNightsIso(isoDate(ext.old_check_out ?? booking.check_out), isoDate(ext.requested_check_out));
  if (extensionNights !== toNum(ext.extension_nights) || extensionNights < 1) {
    throw new AppError('CONFLICT', 'Extension night count no longer matches the request.');
  }

  await bookExtensionNightsTx(tx, ext, booking);

  const rentVnd = toNum(ext.rent_vnd);
  const newCheckOut = isoDate(ext.requested_check_out);

  // Extend the existing booking in place. The original booking amounts are kept
  // and the extension adds only its own rent + fee (no re-pricing, no double fee).
  const upd = await tx.query(
    `UPDATE bookings
     SET check_out = $2::date,
         nights = nights + $3,
         wholesale_total_vnd = wholesale_total_vnd + $4,
         pay_at_checkin_vnd = pay_at_checkin_vnd + $4,
         service_fee_vnd = service_fee_vnd + $5,
         booking_fee_online_vnd = booking_fee_online_vnd + $5,
         guest_total_vnd = guest_total_vnd + $4 + $5
     WHERE id = $1 AND check_out = $6::date`,
    [booking.id, newCheckOut, extensionNights, rentVnd, feeVnd, isoDate(booking.check_out)],
  );
  if (!upd.rowCount) {
    throw new AppError('CONFLICT', 'The booking changed while the extension was being confirmed.');
  }

  await tx.query(
    `UPDATE stay_extension_requests
     SET status = 'confirmed', settled_at = NOW(), updated_at = NOW(), last_action_by = 'system'
     WHERE id = $1`,
    [ext.id],
  );

  // Platform fee invoice for the extension only (the rent line is settled
  // directly between guest and host).
  await tx.query(
    `INSERT INTO invoices (
       id, invoice_number, invoice_type, booking_id, user_id,
       subtotal_vnd, tax_vnd, total_vnd, currency, status, metadata_json
     ) VALUES ($1,$2,'extension_fee',$3,$4,$5,0,$5,'VND','issued',$6::jsonb)
     ON CONFLICT (invoice_number) DO NOTHING`,
    [
      crypto.randomUUID(),
      `INV-${booking.booking_code}-EXT${ext.id.slice(0, 8).toUpperCase()}`,
      booking.id,
      booking.guest_id,
      feeVnd,
      JSON.stringify({ extensionId: ext.id, rentVnd, nights: extensionNights }),
    ],
  );

  await tx.query(
    `INSERT INTO ledger_entries (id, entry_type, booking_id, payment_transaction_id, host_id, amount_vnd, description)
     VALUES ($1,'platform_revenue',$2,$3,$4,$5,$6)`,
    [
      crypto.randomUUID(),
      booking.id,
      params.transactionId,
      booking.host_id ?? null,
      feeVnd,
      `Extension platform fee (${extensionNights} nights, booking ${booking.booking_code})`,
    ],
  );

  await logBookingEventTx(tx, {
    bookingId: booking.id,
    actorRole: 'system',
    eventType: 'stay_extended',
    summary: `Stay extended by ${extensionNights} night(s) to ${newCheckOut}.`,
    metadata: { extensionId: ext.id, rentVnd, feeVnd, nights: extensionNights, checkOut: newCheckOut },
  });

  const ctx = emailContext(ext, booking);
  const queuedNotifications = [
    await queueExtensionNotificationTx(tx, { kind: 'extension_confirmed_guest', recipientRole: 'guest', ctx }),
    await queueExtensionNotificationTx(tx, { kind: 'extension_confirmed_host', recipientRole: 'host', ctx }),
  ];

  return {
    outcome: 'confirmed',
    extensionId: ext.id,
    bookingId: booking.id,
    checkOut: newCheckOut,
    nights: extensionNights,
    queuedNotifications,
  };
}
