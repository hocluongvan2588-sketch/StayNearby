import { getConfig } from '@/lib/config';
import type { DbClient } from '@/lib/db';

/**
 * Provider refunds — P9B P1-03.
 *
 * Previous behaviour (audited): `fetch(...).catch(() => null)` and then an
 * unconditional `status = 'refunded'`. A Stripe outage, a declined refund, a
 * wrong payment intent — all looked identical to success. This version:
 *
 *  - sends `Idempotency-Key: refund:<txId>` so a retry cannot double-refund;
 *  - inspects the HTTP status AND the refund object's status;
 *  - only writes `refunded` when the money has actually moved (`succeeded`);
 *  - records the failure on the transaction (`metadata.refundError`,
 *    `metadata.refundAttempts`) so Admin Finance can see and retry it;
 *  - returns a typed outcome so callers can react instead of guessing.
 *
 * Bank-transfer (VietQR) refunds are *manual*: there is no API to pull money
 * back out of a guest's account. For those the outcome is `manual` and the
 * refund request can only be completed by ops with proof (P1-01).
 */

export type RefundOutcome =
  | { status: 'refunded'; transactionId: string; providerRefundId: string | null }
  | { status: 'pending'; transactionId: string; providerRefundId: string | null }
  | { status: 'manual'; transactionId: string; provider: string }
  | { status: 'failed'; transactionId: string; error: string }
  | { status: 'skipped'; reason: 'no_paid_transaction' | 'sandbox' | 'already_refunded' };

interface PaidTransactionRow extends Record<string, unknown> {
  id: string;
  provider: string;
  mode: string;
  status: string;
  external_payment_id: string | null;
  metadata: Record<string, unknown> | string | null;
}

function parseMetadata(raw: PaidTransactionRow['metadata']): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw;
}

async function recordRefundFailure(
  txClient: DbClient,
  transactionId: string,
  message: string,
  attempts: number,
): Promise<void> {
  await txClient.query(
    `UPDATE payment_transactions
     SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
     WHERE id = $1`,
    [
      transactionId,
      JSON.stringify({
        refundError: message.slice(0, 400),
        refundFailedAt: new Date().toISOString(),
        refundAttempts: attempts,
      }),
    ],
  );
}

export async function refundGatewayTransactionIfLive(
  txClient: DbClient,
  params: { bookingId: string; refundAmountVnd: number; reason?: string },
): Promise<RefundOutcome> {
  if (params.refundAmountVnd <= 0) return { status: 'skipped', reason: 'no_paid_transaction' };

  const txRes = await txClient.query<PaidTransactionRow>(
    `SELECT id, provider, mode, status, external_payment_id, metadata
     FROM payment_transactions
     WHERE booking_id = $1 AND status IN ('paid', 'refunded')
     ORDER BY created_at DESC LIMIT 1`,
    [params.bookingId],
  );
  const paidTx = txRes.rows[0];
  if (!paidTx) return { status: 'skipped', reason: 'no_paid_transaction' };
  if (paidTx.status === 'refunded') {
    return { status: 'skipped', reason: 'already_refunded' };
  }

  const metadata = parseMetadata(paidTx.metadata);
  const cfg = getConfig();

  // Sandbox money never existed: local flows mark it refunded so the guest's
  // booking can close, but nothing here is a claim about a real transfer.
  if (paidTx.mode !== 'live') {
    await txClient.query(
      `UPDATE payment_transactions
       SET status = 'refunded', refunded_at = NOW(),
           metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
       WHERE id = $1`,
      [paidTx.id, JSON.stringify({ refund: { sandbox: true, at: new Date().toISOString() } })],
    );
    return { status: 'skipped', reason: 'sandbox' };
  }

  if (paidTx.provider !== 'stripe' || !cfg.stripeSecretKey || !paidTx.external_payment_id?.startsWith('pi_')) {
    // Live bank transfer (VietQR): ops must send the money and attach proof.
    return { status: 'manual', transactionId: paidTx.id, provider: paidTx.provider };
  }

  const attempts = Number(metadata.refundAttempts ?? 0) + 1;
  const form = new URLSearchParams();
  form.set('payment_intent', paidTx.external_payment_id);
  form.set('amount', String(Math.round(params.refundAmountVnd)));
  if (params.reason) form.set('metadata[reason]', params.reason.slice(0, 200));

  let body: Record<string, unknown> | null = null;
  try {
    const res = await fetch('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        // Stripe dedupes on this key for 24 h: a retried call cannot refund twice.
        'Idempotency-Key': `refund:${paidTx.id}`,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      const message =
        (body && typeof body.error === 'object' && body.error
          ? String((body.error as Record<string, unknown>).message ?? '')
          : '') || `Stripe refund failed with HTTP ${res.status}`;
      await recordRefundFailure(txClient, paidTx.id, message, attempts);
      return { status: 'failed', transactionId: paidTx.id, error: message };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordRefundFailure(txClient, paidTx.id, `Stripe refund request errored: ${message}`, attempts);
    return { status: 'failed', transactionId: paidTx.id, error: message };
  }

  const providerRefundId = typeof body?.id === 'string' ? body.id : null;
  const providerStatus = typeof body?.status === 'string' ? body.status : 'unknown';

  if (providerStatus === 'succeeded') {
    await txClient.query(
      `UPDATE payment_transactions
       SET status = 'refunded', refunded_at = NOW(),
           metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
       WHERE id = $1`,
      [
        paidTx.id,
        JSON.stringify({
          refund: {
            providerRefundId,
            providerStatus,
            amountVnd: Math.round(params.refundAmountVnd),
            at: new Date().toISOString(),
          },
          refundAttempts: attempts,
        }),
      ],
    );
    return { status: 'refunded', transactionId: paidTx.id, providerRefundId };
  }

  if (providerStatus === 'pending' || providerStatus === 'requires_action') {
    // Stripe accepted the refund but has not moved the money yet. Keep the
    // transaction paid and let ops (or a later webhook) settle it.
    await txClient.query(
      `UPDATE payment_transactions
       SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
       WHERE id = $1`,
      [
        paidTx.id,
        JSON.stringify({
          refund: { providerRefundId, providerStatus, amountVnd: Math.round(params.refundAmountVnd) },
          refundAttempts: attempts,
        }),
      ],
    );
    return { status: 'pending', transactionId: paidTx.id, providerRefundId };
  }

  const message = `Stripe refund returned status "${providerStatus}"`;
  await recordRefundFailure(txClient, paidTx.id, message, attempts);
  return { status: 'failed', transactionId: paidTx.id, error: message };
}
