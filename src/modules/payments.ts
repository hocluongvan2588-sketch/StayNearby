import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { getConfig } from '@/lib/config';
import { dbQuery, dbTransaction, toNum, type DbClient } from '@/lib/db';
import { enumerateStayNights, isValidUuid } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import {
  expireAbandonedBookingHolds,
  holdRoomNightsTx,
  markBookingPaidInTx,
  releaseBookingHoldsTx,
  releaseBookingPromotionTx,
} from '@/modules/bookings';
import { dispatchBookingNotifications, queueBookingNotificationTx } from '@/modules/notification-outbox';
import { settleExtensionPaymentTx } from '@/modules/stay-extension-settlement';
import { runJourneyNotifications } from '@/modules/journey-notifications';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import { PLACEMENTS, activateSponsorship } from '@/modules/sponsorships';
import {
  NOMAD_PASS_PRICE_VND,
  type GatewayTransactionDTO,
  type PaymentGatewayStatus,
  type PaymentProvider,
  type PaymentPurpose,
} from '@/lib/payment-types';

export {
  NOMAD_PASS_PRICE_VND,
  type GatewayTransactionDTO,
  type PaymentGatewayStatus,
  type PaymentProvider,
  type PaymentPurpose,
};

export function getPaymentGatewayStatus(): PaymentGatewayStatus {
  const cfg = getConfig();
  const stripeLive = Boolean(cfg.stripeSecretKey);
  const vietqrLive = Boolean(cfg.vietqrBankBin && cfg.vietqrAccountNo);

  return {
    stripeLive,
    vietqrLive,
    nomadPassPriceVnd: NOMAD_PASS_PRICE_VND,
    vietqrBankPreview: vietqrLive
      ? {
          bankBin: cfg.vietqrBankBin,
          accountNoMasked:
            cfg.vietqrAccountNo.length > 4
              ? `****${cfg.vietqrAccountNo.slice(-4)}`
              : cfg.vietqrAccountNo,
          accountName: cfg.vietqrAccountName || 'VIETNOMAD STAYS',
        }
      : null,
  };
}

function normalizeOrigin(rawOrigin?: string): string {
  const cfg = getConfig();
  const fallback = cfg.appBaseUrl.replace(/\/+$/, '');
  if (!rawOrigin) return fallback;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // ignore malformed origin
  }
  return fallback;
}

function buildVietQrImageUrl(params: {
  bankBin: string;
  accountNo: string;
  accountName: string;
  amountVnd: number;
  referenceCode: string;
}): string {
  const qs = new URLSearchParams({
    amount: String(Math.round(params.amountVnd)),
    addInfo: params.referenceCode,
    accountName: params.accountName,
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(params.bankBin)}-${encodeURIComponent(params.accountNo)}-compact2.png?${qs.toString()}`;
}

/** How long a guest may keep the room while paying the platform fee. */
export const BOOKING_HOLD_MINUTES = 20;

function toIsoDay(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function vietQrBankDetails(cfg: ReturnType<typeof getConfig>): {
  bankBin: string;
  accountNo: string;
  accountName: string;
} | null {
  if (cfg.vietqrBankBin && cfg.vietqrAccountNo) {
    return {
      bankBin: cfg.vietqrBankBin,
      accountNo: cfg.vietqrAccountNo,
      accountName: cfg.vietqrAccountName || 'VIETNOMAD STAYS',
    };
  }
  return {
    bankBin: '970422',
    accountNo: '0000000000 (Sandbox)',
    accountName: 'VIETNOMAD STAYS SANDBOX',
  };
}

async function createStripeCheckoutSessionApi(params: {
  secretKey: string;
  amountVnd: number;
  title: string;
  description: string;
  referenceCode: string;
  transactionId: string;
  purpose: PaymentPurpose;
  bookingId?: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ sessionId: string; checkoutUrl: string }> {
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('payment_method_types[]', 'card');
  form.set('customer_email', params.customerEmail);
  form.set('client_reference_id', params.transactionId);
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'vnd');
  // VND is a zero-decimal currency in Stripe
  form.set('line_items[0][price_data][unit_amount]', String(Math.round(params.amountVnd)));
  form.set('line_items[0][price_data][product_data][name]', params.title);
  form.set('line_items[0][price_data][product_data][description]', params.description);
  form.set('metadata[transactionId]', params.transactionId);
  form.set('metadata[referenceCode]', params.referenceCode);
  form.set('metadata[purpose]', params.purpose);
  if (params.bookingId) {
    form.set('metadata[bookingId]', params.bookingId);
  }

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const data = (await res.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id || !data.url) {
    throw new AppError(
      'PAYMENT_GATEWAY_ERROR',
      data.error?.message || 'Could not initialize Stripe Checkout session.',
      502
    );
  }

  return { sessionId: data.id, checkoutUrl: data.url };
}

export interface CreateCheckoutInput {
  purpose: PaymentPurpose;
  provider: PaymentProvider;
  bookingId?: string;
  /** Extension request whose platform fee is being paid (purpose stay_extension_fee). */
  extensionRequestId?: string;
  /** Sponsorship order being paid (purpose stay_sponsorship). */
  sponsorshipId?: string;
  vatTaxId?: string;
  origin?: string;
}

export async function createGatewayCheckoutSession(
  user: SessionUser,
  input: CreateCheckoutInput
): Promise<GatewayTransactionDTO> {
  const cfg = getConfig();
  const origin = normalizeOrigin(input.origin);
  const txId = crypto.randomUUID();

  // A sandbox session is a demo obligation the guest confirms themselves, and
  // it is only honest while the platform really has no way to take money. The
  // moment one gateway is live, a provider without credentials must be refused
  // instead of quietly falling back to sandbox: choosing the unconfigured
  // gateway would otherwise be a way to book a stay, or buy a membership, for
  // nothing while real money is being taken elsewhere.
  const gateway = getPaymentGatewayStatus();
  const anyGatewayLive = gateway.stripeLive || gateway.vietqrLive;
  const chosenIsLive = input.provider === 'stripe' ? gateway.stripeLive : gateway.vietqrLive;
  if (anyGatewayLive && !chosenIsLive) {
    const available = gateway.stripeLive ? 'Stripe' : 'VietQR';
    throw new AppError(
      'CONFLICT',
      `${input.provider === 'stripe' ? 'Stripe' : 'VietQR'} is not available on this platform. Pay with ${available} instead.`
    );
  }

  let amountVnd = 0;
  let referenceCode = '';
  let bookingId: string | null = null;
  let extensionRequestId: string | null = null;
  let sponsorshipId: string | null = null;
  let sponsorshipStayId: string | null = null;
  let itemTitle = '';
  let itemDesc = '';
  const metadata: Record<string, unknown> = {};

  if (input.purpose === 'booking_fee') {
    if (!input.bookingId || !isValidUuid(input.bookingId)) {
      throw new AppError('VALIDATION_ERROR', 'Valid bookingId is required.');
    }
    const bRes = await dbQuery<{
      id: string;
      booking_code: string;
      guest_id: string;
      status: string;
      booking_fee_online_vnd: string | number;
      applied_service_fee_rate: string | number | null;
      nights: number;
      title_en: string;
    }>(
      `SELECT b.id, b.booking_code, b.guest_id, b.status, b.booking_fee_online_vnd,
              b.applied_service_fee_rate, b.nights, s.title_en
       FROM bookings b
       JOIN stays s ON s.id = b.stay_id
       WHERE b.id = $1`,
      [input.bookingId]
    );
    const b = bRes.rows[0];
    if (!b) throw new AppError('NOT_FOUND', 'Booking not found.');
    if (b.guest_id !== user.id && user.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'You cannot pay for another member’s booking.');
    }
    if (b.status !== 'PENDING_PAYMENT') {
      throw new AppError('CONFLICT', 'This booking does not require online payment.');
    }

    bookingId = b.id;
    amountVnd = toNum(b.booking_fee_online_vnd);
    // Defence in depth: no bank transfer and no card charge exists for zero.
    // A booking with nothing due is confirmed on the spot by createStayBooking,
    // so refuse here rather than hand back an unpayable QR code.
    if (amountVnd <= 0) {
      throw new AppError('CONFLICT', 'This booking has nothing to pay online.');
    }
    // Use clean alphanumeric transfer memo friendly to VN banking apps (e.g. VN839201)
    const compactCode = b.booking_code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    referenceCode = `${compactCode}${crypto.randomInt(10, 99)}`;
    itemTitle = `Stayora Service Fee (${b.booking_code})`;
    itemDesc = `Online service fee for ${b.title_en} (${b.nights} ${b.nights === 1 ? 'night' : 'nights'})`;
    metadata.bookingCode = b.booking_code;

    // P9A — reserve the obligation before any money can move:
    //   · release windows that already lapsed,
    //   · reuse the session the guest already has (never a second one),
    //   · hold the room nights so nobody else can take them mid-payment,
    //   · refuse when a fee was already paid for this booking.
    const initialMode: 'live' | 'sandbox' =
      input.provider === 'stripe'
        ? cfg.stripeSecretKey
          ? 'live'
          : 'sandbox'
        : cfg.vietqrBankBin && cfg.vietqrAccountNo
          ? 'live'
          : 'sandbox';

    await expireAbandonedBookingHolds();
    const reservation = await dbTransaction(async (tx) => {
      const lockRes = await tx.query<{
        id: string;
        status: string;
        payment_status: string;
        room_id: string;
        check_in: string | Date;
        check_out: string | Date;
        units_total: number;
      }>(
        `SELECT b.id, b.status, b.payment_status, b.room_id, b.check_in, b.check_out, r.units_total
         FROM bookings b
         JOIN stay_rooms r ON r.id = b.room_id
         WHERE b.id = $1
         FOR UPDATE`,
        [b.id]
      );
      const booking = lockRes.rows[0];
      if (!booking) throw new AppError('NOT_FOUND', 'Booking not found.');
      if (booking.status !== 'PENDING_PAYMENT') {
        throw new AppError('CONFLICT', 'This booking does not require online payment.');
      }

      const paidRes = await tx.query<{ id: string }>(
        `SELECT id FROM payment_transactions
         WHERE booking_id = $1 AND purpose = 'booking_fee' AND status = 'paid'
         LIMIT 1`,
        [b.id]
      );
      if (paidRes.rows[0]) {
        throw new AppError(
          'CONFLICT',
          'This booking is already paid. Open My Trips to see the confirmation.',
          409
        );
      }

      const openRes = await tx.query<{
        id: string;
        provider: string;
        mode: 'live' | 'sandbox';
        amount_vnd: string | number;
        reference_code: string;
        checkout_url: string | null;
        qr_image_url: string | null;
        external_session_id: string | null;
      }>(
        `SELECT id, provider, mode, amount_vnd, reference_code, checkout_url, qr_image_url,
                external_session_id
         FROM payment_transactions
         WHERE booking_id = $1 AND purpose = 'booking_fee' AND status = 'pending'
         ORDER BY created_at DESC
         LIMIT 1`,
        [b.id]
      );
      const open = openRes.rows[0];
      if (open) {
        // Same obligation, same session: the second tab shows the same QR/URL.
        return { reuse: open };
      }

      const nightDates = enumerateStayNights(
        toIsoDay(booking.check_in),
        toIsoDay(booking.check_out)
      );
      await holdRoomNightsTx(tx, booking.room_id, toNum(booking.units_total, 1), nightDates);
      await tx.query(
        `UPDATE bookings
         SET hold_expires_at = NOW() + ($2 || ' minutes')::interval
         WHERE id = $1`,
        [b.id, BOOKING_HOLD_MINUTES]
      );

      await tx.query(
        `INSERT INTO payment_transactions (
          id, purpose, booking_id, user_id, provider, mode, status,
          amount_vnd, currency, reference_code, metadata
        ) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,'VND',$8,$9)`,
        [
          txId,
          'booking_fee',
          b.id,
          user.id,
          input.provider,
          initialMode,
          amountVnd,
          referenceCode,
          JSON.stringify(metadata),
        ]
      );
      return { reuse: null };
    });

    if (reservation.reuse) {
      const reused = reservation.reuse;
      return {
        id: reused.id,
        purpose: 'booking_fee',
        bookingId: b.id,
        provider: reused.provider as PaymentProvider,
        mode: reused.mode,
        status: 'pending',
        amountVnd: toNum(reused.amount_vnd),
        currency: 'VND',
        referenceCode: reused.reference_code,
        checkoutUrl: reused.checkout_url,
        qrImageUrl: reused.qr_image_url,
        bankDetails: reused.provider === 'vietqr' ? vietQrBankDetails(cfg) : null,
        reused: true,
      };
    }
  } else if (input.purpose === 'stay_extension_fee') {
    if (!input.extensionRequestId || !isValidUuid(input.extensionRequestId)) {
      throw new AppError('VALIDATION_ERROR', 'Valid extensionRequestId is required.');
    }
    const extRes = await dbQuery<{
      id: string;
      booking_id: string;
      guest_id: string;
      status: string;
      fee_vnd: string | number;
      guest_confirmed_at: string | null;
      hold_expires_at: string | null;
      booking_code: string;
      title_en: string;
      extension_nights: number;
    }>(
      `SELECT e.id, e.booking_id, e.status, e.fee_vnd, e.guest_confirmed_at, e.hold_expires_at,
              e.extension_nights, b.guest_id, b.booking_code, s.title_en
       FROM stay_extension_requests e
       JOIN bookings b ON b.id = e.booking_id
       JOIN stays s ON s.id = b.stay_id
       WHERE e.id = $1`,
      [input.extensionRequestId],
    );
    const ext = extRes.rows[0];
    if (!ext) throw new AppError('NOT_FOUND', 'Extension request not found.');
    if (ext.guest_id !== user.id && user.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'You cannot pay for another member’s extension.');
    }
    if (ext.status !== 'awaiting_payment') {
      throw new AppError('CONFLICT', 'This extension is not waiting for payment.');
    }
    if (!ext.guest_confirmed_at) {
      throw new AppError('VALIDATION_ERROR', 'Confirm the final extension price before paying.');
    }
    if (ext.hold_expires_at && new Date(ext.hold_expires_at).getTime() <= Date.now()) {
      throw new AppError('CONFLICT', 'The room hold expired. Please send a new extension request.');
    }

    extensionRequestId = ext.id;
    bookingId = ext.booking_id;
    amountVnd = toNum(ext.fee_vnd);
    if (amountVnd <= 0) {
      throw new AppError('CONFLICT', 'This extension has no platform fee to pay.');
    }
    // Bank-transfer friendly memo that the VietQR webhook can match (VN + digits).
    referenceCode = `VN${crypto.randomInt(10_000_000, 99_999_999)}`;
    itemTitle = `Stayora Extension Fee (${ext.booking_code})`;
    itemDesc = `Platform fee for ${ext.extension_nights} extra ${
      ext.extension_nights === 1 ? 'night' : 'nights'
    } at ${ext.title_en}. Rent is paid directly to the host.`;
    metadata.bookingCode = ext.booking_code;
    metadata.extensionRequestId = ext.id;
    metadata.extensionNights = ext.extension_nights;

    // P9A — one open session per extension fee. A retry (back button, second
    // tab, slow network) shows the QR the guest already has instead of minting
    // a second obligation that could also be paid.
    const openExt = await dbQuery<{
      id: string;
      provider: PaymentProvider;
      mode: 'live' | 'sandbox';
      status: string;
      amount_vnd: string | number;
      reference_code: string;
      checkout_url: string | null;
      qr_image_url: string | null;
      metadata: Record<string, unknown> | string;
    }>(
      `SELECT id, provider, mode, status, amount_vnd, reference_code, checkout_url,
              qr_image_url, metadata
       FROM payment_transactions
       WHERE extension_request_id = $1 AND purpose = 'stay_extension_fee' AND status = 'pending'
       ORDER BY created_at DESC
       LIMIT 1`,
      [ext.id],
    );
    const reuseRow = openExt.rows[0];
    if (reuseRow) {
      const reuseMeta =
        typeof reuseRow.metadata === 'string'
          ? (JSON.parse(reuseRow.metadata) as Record<string, unknown>)
          : reuseRow.metadata || {};
      return {
        id: reuseRow.id,
        purpose: 'stay_extension_fee',
        bookingId: ext.booking_id,
        provider: reuseRow.provider,
        mode: reuseRow.mode,
        status: 'pending',
        amountVnd: toNum(reuseRow.amount_vnd),
        currency: 'VND',
        referenceCode: reuseRow.reference_code,
        checkoutUrl: reuseRow.checkout_url,
        qrImageUrl: reuseRow.qr_image_url,
        bankDetails:
          (reuseMeta.bankDetails as GatewayTransactionDTO['bankDetails'] | undefined) ?? null,
        reused: true,
      };
    }
  } else if (input.purpose === 'stay_sponsorship') {
    if (!input.sponsorshipId || !isValidUuid(input.sponsorshipId)) {
      throw new AppError('VALIDATION_ERROR', 'Valid sponsorshipId is required.');
    }
    const spRes = await dbQuery<{
      id: string;
      stay_id: string;
      status: string;
      days: number | string;
      price_vnd: string | number;
      purchased_by: string;
      placement: string;
      title_en: string;
    }>(
      `SELECT sp.id, sp.stay_id, sp.status, sp.days, sp.price_vnd, sp.purchased_by,
              sp.placement, s.title_en
       FROM stay_sponsorships sp JOIN stays s ON s.id = sp.stay_id
       WHERE sp.id = $1`,
      [input.sponsorshipId],
    );
    const sp = spRes.rows[0];
    if (!sp) throw new AppError('NOT_FOUND', 'Sponsorship order not found.');
    if (String(sp.purchased_by) !== user.id && user.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'You cannot pay for another host’s placement.');
    }
    if (sp.status !== 'pending_payment') {
      throw new AppError('CONFLICT', 'This placement order is not waiting for payment.');
    }
    sponsorshipId = String(sp.id);
    sponsorshipStayId = String(sp.stay_id);
    amountVnd = Number(sp.price_vnd);
    referenceCode = `VNM${crypto.randomInt(100000, 999999)}`;
    const placementLabel =
      PLACEMENTS.find((p) => p.key === String(sp.placement))?.labelEn ?? 'Stayora';
    itemTitle = `Property promotion on ${placementLabel}, ${Number(sp.days)} days: ${sp.title_en}`;
    itemDesc = 'Priority in the promoted positions on Stayora for the period paid. Labeled "Sponsored" to guests.';
  } else {
    const feeConfig = await getPlatformFeeConfig();
    const rewardPct = Math.round(feeConfig.premiumRewardRate * 100);
    amountVnd = NOMAD_PASS_PRICE_VND;
    referenceCode = `VNM${crypto.randomInt(100000, 999999)}`;
    itemTitle = 'Stayora Nomad Pass (1 Year)';
    itemDesc = `${rewardPct}% stay reward credit and VAT-free business invoicing for 12 months`;
    if (input.vatTaxId?.trim()) {
      metadata.vatTaxId = input.vatTaxId.trim();
    }
  }

  let mode: 'live' | 'sandbox' = 'sandbox';
  let externalSessionId: string | null = null;
  let checkoutUrl: string | null = null;
  let qrImageUrl: string | null = null;
  let bankDetails: GatewayTransactionDTO['bankDetails'] = null;

  try {
  if (input.provider === 'stripe') {
    if (cfg.stripeSecretKey) {
      const returnBase =
        input.purpose === 'membership_pass'
          ? `${origin}/membership`
          : input.purpose === 'stay_sponsorship' && sponsorshipStayId
            ? `${origin}/host/promotion/campaigns`
            : `${origin}/dashboard`;
      const successUrl = `${returnBase}?payment=success&tx=${txId}`;
      const cancelUrl = `${returnBase}?payment=cancelled&tx=${txId}`;

      const stripeRes = await createStripeCheckoutSessionApi({
        secretKey: cfg.stripeSecretKey,
        amountVnd,
        title: itemTitle,
        description: itemDesc,
        referenceCode,
        transactionId: txId,
        purpose: input.purpose,
        bookingId: bookingId ?? undefined,
        customerEmail: user.email,
        successUrl,
        cancelUrl,
      });
      mode = 'live';
      externalSessionId = stripeRes.sessionId;
      checkoutUrl = stripeRes.checkoutUrl;
    } else {
      mode = 'sandbox';
      externalSessionId = `cs_sandbox_${crypto.randomBytes(6).toString('hex')}`;
    }
  } else {
    // VietQR
    if (cfg.vietqrBankBin && cfg.vietqrAccountNo) {
      mode = 'live';
      const accountName = cfg.vietqrAccountName || 'VIETNOMAD STAYS';
      qrImageUrl = buildVietQrImageUrl({
        bankBin: cfg.vietqrBankBin,
        accountNo: cfg.vietqrAccountNo,
        accountName,
        amountVnd,
        referenceCode,
      });
      bankDetails = {
        bankBin: cfg.vietqrBankBin,
        accountNo: cfg.vietqrAccountNo,
        accountName,
      };
    } else {
      mode = 'sandbox';
      qrImageUrl = `/api/payments/sandbox-qr?ref=${encodeURIComponent(referenceCode)}&amount=${amountVnd}`;
      bankDetails = {
        bankBin: '970422',
        accountNo: '0000000000 (Sandbox)',
        accountName: 'VIETNOMAD STAYS SANDBOX',
      };
    }
  }

  } catch (err) {
    // The provider refused/failed before the guest could pay: drop the
    // reservation so the room is not held for a session that does not exist.
    if (bookingId && input.purpose === 'booking_fee') {
      await dbTransaction(async (tx) => {
        await tx.query(
          `UPDATE payment_transactions SET status = 'failed' WHERE id = $1 AND status = 'pending'`,
          [txId]
        );
        await tx.query('UPDATE bookings SET hold_expires_at = NULL WHERE id = $1', [bookingId]);
      }).catch(() => undefined);
      await expireAbandonedBookingHolds().catch(() => undefined);
    }
    throw err;
  }

  await dbTransaction(async (tx) => {
    if (bookingId && input.purpose === 'booking_fee') {
      // P9A — the row was reserved before the provider call; attach the
      // session/QR the guest will actually pay with.
      await tx.query(
        `UPDATE payment_transactions
         SET external_session_id = $2,
             checkout_url = $3,
             qr_image_url = $4,
             mode = $5,
             metadata = COALESCE(metadata, '{}'::jsonb) || $6::jsonb
         WHERE id = $1`,
        [
          txId,
          externalSessionId,
          checkoutUrl,
          qrImageUrl,
          mode,
          JSON.stringify({ bankDetails, referenceCode }),
        ]
      );
      return;
    }

    await tx.query(
      `INSERT INTO payment_transactions (
        id, purpose, booking_id, user_id, provider, mode, status,
        amount_vnd, currency, reference_code, external_session_id,
        checkout_url, qr_image_url, metadata, extension_request_id, sponsorship_id
      ) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,'VND',$8,$9,$10,$11,$12,$13,$14)`,
      [
        txId,
        input.purpose,
        bookingId,
        user.id,
        input.provider,
        mode,
        amountVnd,
        referenceCode,
        externalSessionId,
        checkoutUrl,
        qrImageUrl,
        JSON.stringify(metadata),
        extensionRequestId,
        sponsorshipId,
      ]
    );

    if (bookingId) {
      await tx.query(
        `UPDATE bookings
         SET payment_provider = $2,
             payment_reference = $3
         WHERE id = $1 AND status = 'PENDING_PAYMENT'`,
        [bookingId, input.provider, referenceCode]
      );
    }
  });

  return {
    id: txId,
    purpose: input.purpose,
    bookingId,
    provider: input.provider,
    mode,
    status: 'pending',
    amountVnd,
    currency: 'VND',
    referenceCode,
    checkoutUrl,
    qrImageUrl,
    bankDetails,
  };
}

type BookingFeeRefundReason = 'late_payment' | 'duplicate_payment' | 'inventory_conflict';

/**
 * P9A — one place that turns "money we cannot keep" into a refund request plus
 * a guest notification. Idempotent per (reason, transaction) through the
 * notification dedupe key, so a retried webhook cannot queue twice.
 */
async function queueBookingFeeRefundTx(
  tx: DbClient,
  opts: {
    bookingId: string;
    transactionId: string;
    guestId: string;
    bookingCode: string;
    email: string;
    locale: 'en' | 'vi';
    amountVnd: number;
    reason: BookingFeeRefundReason;
  },
): Promise<{ refundId: string; notificationId: string | null }> {
  const refundId = crypto.randomUUID();
  const copy: Record<BookingFeeRefundReason, { reason: string; subject: string; html: string }> = {
    late_payment: {
      reason:
        'Booking fee received after the booking was cancelled or its payment window lapsed; automatic refund required.',
      subject:
        opts.locale === 'vi'
          ? `Hoàn phí đặt phòng ${opts.bookingCode}`
          : `Refund for booking fee ${opts.bookingCode}`,
      html:
        opts.locale === 'vi'
          ? `<p>Chúng tôi đã nhận được phí nền tảng cho booking ${opts.bookingCode}, nhưng booking này đã đóng. Bộ phận vận hành đang hoàn lại ${opts.amountVnd.toLocaleString('vi-VN')} ₫ cho bạn.</p>`
          : `<p>We received the platform fee for booking ${opts.bookingCode}, but that booking is already closed. Our operations team is refunding ${opts.amountVnd.toLocaleString('en-US')} VND to you.</p>`,
    },
    duplicate_payment: {
      reason:
        'Duplicate booking fee: the booking was already paid by another transaction; the surplus must be refunded.',
      subject:
        opts.locale === 'vi'
          ? `Hoàn khoản thanh toán trùng cho ${opts.bookingCode}`
          : `Duplicate payment refund for ${opts.bookingCode}`,
      html:
        opts.locale === 'vi'
          ? `<p>Booking ${opts.bookingCode} đã được thanh toán trước đó. Lần thanh toán thêm ${opts.amountVnd.toLocaleString('vi-VN')} ₫ sẽ được hoàn lại đầy đủ; booking của bạn không thay đổi.</p>`
          : `<p>Booking ${opts.bookingCode} was already paid earlier. The extra ${opts.amountVnd.toLocaleString('en-US')} VND you sent will be refunded in full; your booking is unchanged.</p>`,
    },
    inventory_conflict: {
      reason:
        'Booking fee received after the room sold out; the booking could not be confirmed and the payment must be refunded.',
      subject:
        opts.locale === 'vi'
          ? `Hoàn phí đặt phòng ${opts.bookingCode} — hết phòng`
          : `Refund for booking fee ${opts.bookingCode} — dates no longer available`,
      html:
        opts.locale === 'vi'
          ? `<p>Chúng tôi đã nhận ${opts.amountVnd.toLocaleString('vi-VN')} ₫ cho booking ${opts.bookingCode}, nhưng những ngày bạn chọn vừa được người khác đặt. Booking chưa được xác nhận và bộ phận vận hành đang hoàn lại toàn bộ số tiền.</p>`
          : `<p>We received ${opts.amountVnd.toLocaleString('en-US')} VND for booking ${opts.bookingCode}, but someone else took those dates first. The booking was not confirmed and our operations team is refunding the full amount.</p>`,
    },
  };
  const c = copy[opts.reason];

  await tx.query(
    `INSERT INTO refund_requests (id, booking_id, payment_transaction_id, requested_by,
       refund_type, amount_vnd, reason, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,'admin_goodwill',$5,$6,'requested',NOW(),NOW())`,
    [refundId, opts.bookingId, opts.transactionId, opts.guestId, opts.amountVnd, c.reason],
  );

  const notificationId = await queueBookingNotificationTx(tx, {
    bookingId: opts.bookingId,
    recipientRole: 'guest',
    contact: opts.email,
    locale: opts.locale,
    kind: 'booking_fee_refund_required',
    dedupeKey: `action:${opts.reason}:${opts.transactionId}`,
    subject: c.subject,
    html: c.html,
    payload: { reason: opts.reason, refundRequestId: refundId, amountVnd: opts.amountVnd },
  });

  return { refundId, notificationId };
}

export async function finalizeTransactionPaid(params: {
  transactionId?: string;
  referenceCode?: string;
  externalPaymentId?: string;
  paidAmountVnd?: number;
}) {
  const result = await dbTransaction(async (tx): Promise<{
    alreadyPaid: boolean;
    transactionId: string;
    purpose: PaymentPurpose;
    bookingId: string | null;
    referenceCode?: string;
    extension?: { outcome: string; checkOut?: string; nights?: number; refundRequestId?: string };
    refundRequiredBookingId?: string;
    underpaid?: { expectedVnd: number; receivedVnd: number; shortfallVnd: number };
    queuedNotifications: Array<string | null>;
  }> => {
    const query = params.transactionId
      ? 'SELECT * FROM payment_transactions WHERE id = $1 FOR UPDATE'
      : 'SELECT * FROM payment_transactions WHERE reference_code = $1 FOR UPDATE';
    const lookupVal = params.transactionId || params.referenceCode;
    if (!lookupVal) {
      throw new AppError('VALIDATION_ERROR', 'Missing transaction reference.');
    }

    const res = await tx.query<{
      id: string;
      purpose: PaymentPurpose;
      booking_id: string | null;
      user_id: string;
      provider: string;
      mode: 'live' | 'sandbox';
      status: string;
      amount_vnd: string | number;
      reference_code: string;
      external_payment_id: string | null;
      metadata: Record<string, unknown> | string;
      extension_request_id: string | null;
      sponsorship_id: string | null;
    }>(query, [lookupVal]);

    const record = res.rows[0];
    if (!record) {
      throw new AppError('NOT_FOUND', 'Payment transaction not found.');
    }

    const metadata =
      typeof record.metadata === 'string'
        ? (JSON.parse(record.metadata) as Record<string, unknown>)
        : record.metadata || {};

    if (record.status === 'paid') {
      // Duplicate webhook / double sandbox confirm: fully idempotent.
      return {
        alreadyPaid: true,
        transactionId: record.id,
        purpose: record.purpose,
        bookingId: record.booking_id,
        queuedNotifications: [],
      };
    }

    const priorUnderpayment = metadata.underpayment as
      | { expectedVnd: number; receivedVnd: number; shortfallVnd: number }
      | undefined;
    if ((record.status === 'failed' || record.status === 'refunded') && priorUnderpayment) {
      // The shortfall was already recorded and the refund already queued:
      // a retried provider webhook must not create a second refund row.
      return {
        alreadyPaid: true,
        transactionId: record.id,
        purpose: record.purpose,
        bookingId: record.booking_id,
        refundRequiredBookingId: record.booking_id ?? undefined,
        underpaid: priorUnderpayment,
        queuedNotifications: [],
      };
    }

    const expectedVnd = toNum(record.amount_vnd);
    const receivedVnd = typeof params.paidAmountVnd === 'number' ? params.paidAmountVnd : null;
    if (receivedVnd !== null && receivedVnd > 0 && receivedVnd < expectedVnd) {
      // Partial transfer: the money is real, but it can never confirm the
      // booking. Record the shortfall, answer the webhook 200 (so the provider
      // stops retrying), and push the received amount into the refund queue so
      // no money is swallowed (P6 §4 money integrity).
      const underpaid = {
        expectedVnd,
        receivedVnd,
        shortfallVnd: expectedVnd - receivedVnd,
      };
      await tx.query(
        `UPDATE payment_transactions
         SET status = 'failed',
             external_payment_id = COALESCE($2, external_payment_id),
             metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
         WHERE id = $1`,
        [record.id, params.externalPaymentId ?? null, JSON.stringify({ underpayment: { ...underpaid, detectedAt: new Date().toISOString() } })],
      );
      const queued: Array<string | null> = [];
      let refundBookingId: string | undefined;

      if (record.purpose === 'stay_extension_fee' && record.extension_request_id) {
        // The settlement path releases the hold, expires the request and queues
        // the refund of what actually arrived.
        const settled = await settleExtensionPaymentTx(tx, {
          extensionId: record.extension_request_id,
          transactionId: record.id,
          paidAmountVnd: receivedVnd,
        });
        queued.push(...settled.queuedNotifications);
        if (settled.outcome.startsWith('refund')) {
          await tx.query(`UPDATE payment_transactions SET status = 'refunded', refunded_at = NOW() WHERE id = $1`, [
            record.id,
          ]);
          refundBookingId = settled.bookingId;
        }
        return {
          alreadyPaid: false,
          transactionId: record.id,
          purpose: record.purpose,
          bookingId: record.booking_id,
          referenceCode: record.reference_code,
          extension: {
            outcome: settled.outcome,
            checkOut: settled.checkOut,
            nights: settled.nights,
            refundRequestId: settled.refundRequestId,
          },
          refundRequiredBookingId: refundBookingId,
          underpaid,
          queuedNotifications: queued,
        };
      }

      if (record.purpose === 'booking_fee' && record.booking_id) {
        const stateRes = await tx.query<{
          guest_id: string;
          booking_code: string;
          guest_email: string;
          guest_locale: string | null;
        }>(
          `SELECT b.guest_id, b.booking_code, g.email AS guest_email, g.preferred_locale AS guest_locale
           FROM bookings b JOIN users g ON g.id = b.guest_id
           WHERE b.id = $1`,
          [record.booking_id],
        );
        const state = stateRes.rows[0];
        if (state) {
          const refundId = crypto.randomUUID();
          await tx.query(
            `INSERT INTO refund_requests (id, booking_id, payment_transaction_id, requested_by,
               refund_type, amount_vnd, reason, status, created_at, updated_at)
             VALUES ($1,$2,$3,$4,'admin_goodwill',$5,$6,'requested',NOW(),NOW())`,
            [
              refundId,
              record.booking_id,
              record.id,
              state.guest_id,
              receivedVnd,
              `Partial payment received (${receivedVnd} of ${expectedVnd} VND); the booking fee was not settled and the transfer must be refunded.`,
            ],
          );
          const vi = state.guest_locale === 'vi';
          queued.push(
            await queueBookingNotificationTx(tx, {
              bookingId: record.booking_id,
              recipientRole: 'guest',
              contact: state.guest_email,
              locale: vi ? 'vi' : 'en',
              kind: 'booking_fee_refund_required',
              dedupeKey: `action:underpaid_booking_refund:${record.id}`,
              subject: vi
                ? `Chuyển khoản chưa đủ cho booking ${state.booking_code}`
                : `Incomplete transfer for booking ${state.booking_code}`,
              html: vi
                ? `<p>Chúng tôi đã nhận ${receivedVnd.toLocaleString('vi-VN')} ₫ cho booking ${state.booking_code}, thấp hơn phí nền tảng ${expectedVnd.toLocaleString('vi-VN')} ₫. Booking chưa được xác nhận và bộ phận vận hành sẽ hoàn lại số tiền đã nhận.</p>`
                : `<p>We received ${receivedVnd.toLocaleString('en-US')} VND for booking ${state.booking_code}, below the ${expectedVnd.toLocaleString('en-US')} VND platform fee. The booking was not confirmed and our operations team will refund the amount received.</p>`,
              payload: { reason: 'underpaid_booking_fee', refundRequestId: refundId, ...underpaid },
            }),
          );
          refundBookingId = record.booking_id;
        }
      }

      return {
        alreadyPaid: false,
        transactionId: record.id,
        purpose: record.purpose,
        bookingId: record.booking_id,
        referenceCode: record.reference_code,
        refundRequiredBookingId: refundBookingId,
        underpaid,
        queuedNotifications: queued,
      };
    }

    const finalExternalId =
      params.externalPaymentId ||
      record.external_payment_id ||
      `pay_${record.provider}_${crypto.randomBytes(6).toString('hex')}`;

    await tx.query(
      `UPDATE payment_transactions
       SET status = 'paid',
           external_payment_id = $2,
           paid_at = NOW()
       WHERE id = $1`,
      [record.id, finalExternalId]
    );

    let extension:
      | { outcome: string; checkOut?: string; nights?: number; refundRequestId?: string }
      | undefined;
    let refundRequiredBookingId: string | undefined;
    const queuedNotifications: Array<string | null> = [];

    if (record.purpose === 'stay_extension_fee' && record.extension_request_id) {
      // Extension settlement runs in THIS transaction: the payment row, the
      // booking and the inventory commit together or not at all.
      const settled = await settleExtensionPaymentTx(tx, {
        extensionId: record.extension_request_id,
        transactionId: record.id,
        paidAmountVnd: params.paidAmountVnd,
      });
      extension = {
        outcome: settled.outcome,
        checkOut: settled.checkOut,
        nights: settled.nights,
        refundRequestId: settled.refundRequestId,
      };
      queuedNotifications.push(...settled.queuedNotifications);
    } else if (record.purpose === 'booking_fee' && record.booking_id) {
      // Money can arrive in three awkward states; none of them may be lost:
      //   1. the booking was cancelled / its payment window lapsed,
      //   2. the booking is already paid by a *different* transaction
      //      (second tab, retried redirect) — duplicate payment,
      //   3. the booking is still open but the nights went to someone else.
      // Every branch below records the received amount and queues a refund.
      const stateRes = await tx.query<{
        status: string;
        booking_status: string;
        payment_status: string;
        guest_id: string;
        booking_code: string;
        guest_email: string;
        guest_locale: string | null;
        title_en: string;
        title_vi: string;
      }>(
        `SELECT b.status, b.booking_status, b.payment_status, b.guest_id, b.booking_code,
                g.email AS guest_email, g.preferred_locale AS guest_locale,
                s.title_en, s.title_vi
         FROM bookings b
         JOIN users g ON g.id = b.guest_id
         JOIN stays s ON s.id = b.stay_id
         WHERE b.id = $1 FOR UPDATE OF b`,
        [record.booking_id],
      );
      const state = stateRes.rows[0];
      const bookingDead =
        !state ||
        state.status === 'CANCELLED' ||
        state.booking_status === 'cancelled' ||
        state.booking_status === 'expired';
      const settledStatuses = new Set([
        'RESERVED_LOCKED',
        'CHECKED_IN_COMPLETED',
        'confirmed',
        'completed',
      ]);
      const alreadySettled =
        Boolean(state) &&
        (state.payment_status === 'paid' || settledStatuses.has(state.status));

      if (bookingDead && state) {
        const refund = await queueBookingFeeRefundTx(tx, {
          bookingId: record.booking_id,
          transactionId: record.id,
          guestId: state.guest_id,
          bookingCode: state.booking_code,
          email: state.guest_email,
          locale: state.guest_locale === 'vi' ? 'vi' : 'en',
          amountVnd: toNum(record.amount_vnd),
          reason: 'late_payment',
        });
        queuedNotifications.push(refund.notificationId);
        refundRequiredBookingId = record.booking_id;
        await tx.query(
          `UPDATE payment_transactions
           SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
           WHERE id = $1`,
          [record.id, JSON.stringify({ refundRequired: 'late_payment', refundRequestId: refund.refundId })],
        );
      } else if (alreadySettled && state) {
        // P9A — the obligation was already paid by another transaction. The
        // second payment is real money: keep the transaction, never touch the
        // booking, and push the surplus into the refund queue.
        const refund = await queueBookingFeeRefundTx(tx, {
          bookingId: record.booking_id,
          transactionId: record.id,
          guestId: state.guest_id,
          bookingCode: state.booking_code,
          email: state.guest_email,
          locale: state.guest_locale === 'vi' ? 'vi' : 'en',
          amountVnd: toNum(record.amount_vnd),
          reason: 'duplicate_payment',
        });
        queuedNotifications.push(refund.notificationId);
        refundRequiredBookingId = record.booking_id;
        await tx.query(
          `UPDATE payment_transactions
           SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
           WHERE id = $1`,
          [
            record.id,
            JSON.stringify({ duplicatePayment: true, refundRequired: 'duplicate_payment', refundRequestId: refund.refundId }),
          ],
        );
      } else {
        try {
          await markBookingPaidInTx(tx, record.booking_id, {
            provider: record.provider,
            referenceCode: record.reference_code,
            externalPaymentId: finalExternalId,
          });
        } catch (err) {
          const recoverable =
            err instanceof AppError &&
            (err.code === 'CONFLICT' || err.code === 'SOLD_OUT' || err.code === 'UNAVAILABLE');
          if (!recoverable) throw err;

          // The money is real but the room went away first. Commit the paid
          // record, queue the refund and tell the guest — instead of rolling
          // the transaction back into `pending` where nobody can see it.
          await tx.query(
            `UPDATE payment_transactions
             SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
             WHERE id = $1`,
            [
              record.id,
              JSON.stringify({ inventoryConflict: String((err as AppError).message).slice(0, 200) }),
            ],
          );
          if (state) {
            const refund = await queueBookingFeeRefundTx(tx, {
              bookingId: record.booking_id,
              transactionId: record.id,
              guestId: state.guest_id,
              bookingCode: state.booking_code,
              email: state.guest_email,
              locale: state.guest_locale === 'vi' ? 'vi' : 'en',
              amountVnd: toNum(record.amount_vnd),
              reason: 'inventory_conflict',
            });
            queuedNotifications.push(refund.notificationId);
            await tx.query(
              `UPDATE payment_transactions
               SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
               WHERE id = $1`,
              [record.id, JSON.stringify({ refundRequired: 'inventory_conflict', refundRequestId: refund.refundId })],
            );
            await tx.query('UPDATE bookings SET hold_expires_at = NULL WHERE id = $1', [record.booking_id]);
          }
          refundRequiredBookingId = record.booking_id;
        }
      }
    } else if (record.purpose === 'stay_sponsorship' && record.sponsorship_id) {
      await activateSponsorship(String(record.sponsorship_id), String(record.id), tx);
    } else if (record.purpose === 'membership_pass') {
      const vatTaxId = typeof metadata.vatTaxId === 'string' ? metadata.vatTaxId : null;
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 365).toISOString();

      await tx.query(
        `UPDATE users
         SET membership_tier = 'premium',
             membership_expires_at = $1,
             vat_tax_id = COALESCE($2, vat_tax_id)
         WHERE id = $3`,
        [expiresAt, vatTaxId, record.user_id]
      );
    }

    return {
      alreadyPaid: false,
      transactionId: record.id,
      purpose: record.purpose,
      bookingId: record.booking_id,
      referenceCode: record.reference_code,
      extension,
      refundRequiredBookingId,
      queuedNotifications,
    };
  });

  // Emails go out after the commit, never inside the transaction.
  if (result.queuedNotifications.length > 0) {
    await dispatchBookingNotifications(result.queuedNotifications);
  }
  if (result.extension?.outcome === 'confirmed' && result.bookingId) {
    // The check-out moved: re-derive journey milestones so reminders, the
    // check-out nudge and the review request follow the new date (P5B §5).
    try {
      await runJourneyNotifications({ bookingId: result.bookingId });
    } catch {
      // Never fail a paid webhook because a notification sweep hiccuped; the
      // daily cron reconciles the same booking again.
    }
  }
  return result;
}

export async function markTransactionFailedOrExpired(params: {
  transactionId?: string;
  referenceCode?: string;
  nextStatus: 'failed' | 'expired';
  reason?: string;
}) {
  return dbTransaction(async (tx) => {
    const query = params.transactionId
      ? 'SELECT id, status, booking_id FROM payment_transactions WHERE id = $1 FOR UPDATE'
      : 'SELECT id, status, booking_id FROM payment_transactions WHERE reference_code = $1 FOR UPDATE';
    const lookupVal = params.transactionId || params.referenceCode;
    if (!lookupVal) return { ok: false };

    const res = await tx.query<{
      id: string;
      status: string;
      booking_id: string | null;
    }>(query, [lookupVal]);
    const row = res.rows[0];
    if (!row || row.status === 'paid' || row.status === 'refunded') {
      return { ok: true, skipped: true };
    }

    // The column only allows pending/paid/failed/refunded: a provider-side
    // expiry is recorded as `failed` (the callback keeps the reason).
    await tx.query(
      `UPDATE payment_transactions SET status = $2 WHERE id = $1`,
      [row.id, params.nextStatus === 'expired' ? 'failed' : params.nextStatus]
    );

    if (row.booking_id) {
      const bRes = await tx.query<{ status: string }>(
        `SELECT status FROM bookings WHERE id = $1 FOR UPDATE`,
        [row.booking_id]
      );
      if (bRes.rows[0]?.status === 'PENDING_PAYMENT') {
        await tx.query(
          `UPDATE bookings SET payment_status = 'failed' WHERE id = $1`,
          [row.booking_id]
        );
        // P9A — the session is dead, so the nights go back on sale now rather
        // than sitting on hold until the sweep notices. The booking itself stays
        // payable: if the dates are still free the guest can start a new session
        // (which re-holds them), otherwise they get SOLD_OUT before paying.
        await releaseBookingHoldsTx(tx, row.booking_id);
        await tx.query('UPDATE bookings SET hold_expires_at = NULL WHERE id = $1', [row.booking_id]);
        await releaseBookingPromotionTx(tx, row.booking_id);
      }
    }

    return { ok: true, transactionId: row.id, status: params.nextStatus, bookingId: row.booking_id };
  });
}

/**
 * P9A — provider webhook idempotency.
 *
 * Returns false when this provider event id was already accepted, so a retried
 * delivery is acknowledged without re-running settlement side effects.
 */
export async function claimWebhookEvent(params: {
  id: string;
  provider: string;
  eventType?: string | null;
}): Promise<boolean> {
  const eventId = params.id.trim();
  if (!eventId) return true;
  const res = await dbQuery<{ id: string }>(
    `INSERT INTO webhook_events (id, provider, event_type)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [eventId.slice(0, 200), params.provider, params.eventType?.slice(0, 120) ?? null],
  );
  if (res.rows[0]?.id) {
    await dbQuery('UPDATE webhook_events SET processed_at = NOW() WHERE id = $1', [
      res.rows[0].id,
    ]);
    return true;
  }
  return false;
}

export async function confirmSandboxTransaction(user: SessionUser, transactionId: string) {
  if (!isValidUuid(transactionId)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid transaction id.');
  }

  const checkRes = await dbQuery<{
    id: string;
    user_id: string;
    mode: 'live' | 'sandbox';
  }>('SELECT id, user_id, mode FROM payment_transactions WHERE id = $1', [transactionId]);

  const txRow = checkRes.rows[0];
  if (!txRow) {
    throw new AppError('NOT_FOUND', 'Payment transaction not found.');
  }
  if (txRow.user_id !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'You cannot confirm another user’s payment.');
  }
  if (txRow.mode === 'live') {
    throw new AppError(
      'FORBIDDEN',
      'Live payment transactions must be confirmed automatically by payment gateway webhook.'
    );
  }
  // The mirror of the guard at creation time: a sandbox obligation may only be
  // confirmed by the guest while the platform has no live gateway at all. Once
  // real money can be taken, "I confirm I paid" stops being a way to settle an
  // obligation — including one created before the gateway was switched on.
  const gatewayNow = getPaymentGatewayStatus();
  if (gatewayNow.stripeLive || gatewayNow.vietqrLive) {
    throw new AppError(
      'FORBIDDEN',
      'Sandbox payments are disabled now that a live payment gateway is configured. Please pay with the live provider.'
    );
  }

  return finalizeTransactionPaid({ transactionId: txRow.id });
}

export async function getTransactionStatusForUser(user: SessionUser, transactionId: string) {
  if (!isValidUuid(transactionId)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid transaction id.');
  }
  const res = await dbQuery<{
    id: string;
    user_id: string;
    purpose: PaymentPurpose;
    booking_id: string | null;
    provider: string;
    mode: string;
    status: string;
    amount_vnd: string | number;
    reference_code: string;
    paid_at: string | null;
  }>('SELECT * FROM payment_transactions WHERE id = $1', [transactionId]);

  const row = res.rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'Transaction not found.');
  if (row.user_id !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'Forbidden');
  }
  return {
    id: row.id,
    purpose: row.purpose,
    bookingId: row.booking_id,
    provider: row.provider,
    mode: row.mode,
    status: row.status,
    amountVnd: toNum(row.amount_vnd),
    referenceCode: row.reference_code,
    paidAt: row.paid_at,
  };
}

export function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(',').map((s) => s.trim());
  const timestamp = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1Signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));

  if (!timestamp || v1Signatures.length === 0) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false;

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  return v1Signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    if (sigBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}
