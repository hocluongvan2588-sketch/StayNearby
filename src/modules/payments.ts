import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { getConfig } from '@/lib/config';
import { dbQuery, dbTransaction, toNum, type DbClient } from '@/lib/db';
import { isValidUuid } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { markBookingPaidInTx, releaseBookingPromotionTx } from '@/modules/bookings';
import { dispatchBookingNotifications, queueBookingNotificationTx } from '@/modules/notification-outbox';
import { settleExtensionPaymentTx } from '@/modules/stay-extension-settlement';
import { runJourneyNotifications } from '@/modules/journey-notifications';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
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

  let amountVnd = 0;
  let referenceCode = '';
  let bookingId: string | null = null;
  let extensionRequestId: string | null = null;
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
    // Use clean alphanumeric transfer memo friendly to VN banking apps (e.g. VN839201)
    const compactCode = b.booking_code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    referenceCode = `${compactCode}${crypto.randomInt(10, 99)}`;
    itemTitle = `VietNomad Service Fee (${b.booking_code})`;
    itemDesc = `Online service fee for ${b.title_en} (${b.nights} ${b.nights === 1 ? 'night' : 'nights'})`;
    metadata.bookingCode = b.booking_code;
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
    itemTitle = `VietNomad Extension Fee (${ext.booking_code})`;
    itemDesc = `Platform fee for ${ext.extension_nights} extra ${
      ext.extension_nights === 1 ? 'night' : 'nights'
    } at ${ext.title_en}. Rent is paid directly to the host.`;
    metadata.bookingCode = ext.booking_code;
    metadata.extensionRequestId = ext.id;
    metadata.extensionNights = ext.extension_nights;
  } else {
    const feeConfig = await getPlatformFeeConfig();
    const rewardPct = Math.round(feeConfig.premiumRewardRate * 100);
    amountVnd = NOMAD_PASS_PRICE_VND;
    referenceCode = `VNM${crypto.randomInt(100000, 999999)}`;
    itemTitle = 'VietNomad Nomad Pass (1 Year)';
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

  if (input.provider === 'stripe') {
    if (cfg.stripeSecretKey) {
      const successUrl =
        input.purpose === 'membership_pass'
          ? `${origin}/membership?payment=success&tx=${txId}`
          : `${origin}/dashboard?payment=success&tx=${txId}`;
      const cancelUrl =
        input.purpose === 'membership_pass'
          ? `${origin}/membership?payment=cancelled&tx=${txId}`
          : `${origin}/dashboard?payment=cancelled&tx=${txId}`;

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

  await dbTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO payment_transactions (
        id, purpose, booking_id, user_id, provider, mode, status,
        amount_vnd, currency, reference_code, external_session_id,
        checkout_url, qr_image_url, metadata, extension_request_id
      ) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,'VND',$8,$9,$10,$11,$12,$13)`,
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
      // A booking fee can arrive after the booking was cancelled or lapsed
      // (slow bank transfer, retried webhook, connection lost then resumed).
      // The money must never be swallowed: queue a refund instead of failing
      // the webhook forever (P6 §4).
      const stateRes = await tx.query<{
        status: string;
        booking_status: string;
        guest_id: string;
        booking_code: string;
        guest_email: string;
        guest_locale: string | null;
        title_en: string;
        title_vi: string;
      }>(
        `SELECT b.status, b.booking_status, b.guest_id, b.booking_code,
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

      if (bookingDead && state) {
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
            toNum(record.amount_vnd),
            'Booking fee received after the booking was cancelled or lapsed; automatic refund required.',
          ],
        );
        const vi = state.guest_locale === 'vi';
        queuedNotifications.push(
          await queueBookingNotificationTx(tx, {
            bookingId: record.booking_id,
            recipientRole: 'guest',
            contact: state.guest_email,
            locale: vi ? 'vi' : 'en',
            kind: 'booking_fee_refund_required',
            dedupeKey: `action:late_booking_refund:${record.id}`,
            subject: vi
              ? `Hoàn phí đặt phòng ${state.booking_code}`
              : `Refund for booking fee ${state.booking_code}`,
            html: vi
              ? `<p>Chúng tôi đã nhận được phí nền tảng cho booking ${state.booking_code}, nhưng booking này đã đóng. Bộ phận vận hành đang hoàn lại tiền cho bạn.</p>`
              : `<p>We received the platform fee for booking ${state.booking_code}, but that booking is already closed. Our operations team is refunding you now.</p>`,
            payload: { reason: 'late_payment_refund', refundRequestId: refundId },
          }),
        );
        refundRequiredBookingId = record.booking_id;
      } else {
        await markBookingPaidInTx(tx, record.booking_id, {
          provider: record.provider,
          referenceCode: record.reference_code,
          externalPaymentId: finalExternalId,
        });
      }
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

    await tx.query(
      `UPDATE payment_transactions SET status = $2 WHERE id = $1`,
      [row.id, params.nextStatus]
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
        await releaseBookingPromotionTx(tx, row.booking_id);
      }
    }

    return { ok: true, transactionId: row.id, status: params.nextStatus };
  });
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

export async function refundGatewayTransactionIfLive(
  txClient: DbClient,
  params: { bookingId: string; refundAmountVnd: number }
) {
  if (params.refundAmountVnd <= 0) return;

  const txRes = await txClient.query<{
    id: string;
    provider: string;
    mode: string;
    external_payment_id: string | null;
  }>(
    `SELECT id, provider, mode, external_payment_id
     FROM payment_transactions
     WHERE booking_id = $1 AND status = 'paid'
     ORDER BY created_at DESC LIMIT 1`,
    [params.bookingId]
  );
  const paidTx = txRes.rows[0];
  if (!paidTx) return;

  const cfg = getConfig();
  if (
    paidTx.provider === 'stripe' &&
    paidTx.mode === 'live' &&
    cfg.stripeSecretKey &&
    paidTx.external_payment_id?.startsWith('pi_')
  ) {
    const form = new URLSearchParams();
    form.set('payment_intent', paidTx.external_payment_id);
    form.set('amount', String(Math.round(params.refundAmountVnd)));
    await fetch('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    }).catch(() => null);
  }

  await txClient.query(
    `UPDATE payment_transactions
     SET status = 'refunded', refunded_at = NOW()
     WHERE id = $1`,
    [paidTx.id]
  );
}
