import crypto from 'node:crypto';
import { dbQuery, toNum, type DbClient } from '@/lib/db';
import { maybeSendResendEmail } from '@/modules/notifications';

/**
 * Notification outbox (P2).
 *
 * Business rules:
 * - The action that triggers a notification (check-in, check-out, no-show) only
 *   writes a row inside its own transaction. Email is sent AFTER the commit, so
 *   a slow or failing provider can never roll back a stay transition.
 * - Failed sends stay `pending` with `attempts`/`last_error` and a backoff, and
 *   are retried by the existing daily cron (see /api/cron/extras-reminders).
 * - `dedupe_key` keeps a single row per event, so user retries never spam.
 */

export const MAX_SEND_ATTEMPTS = 3;

/** Backoff in minutes after each failed attempt. */
const RETRY_BACKOFF_MINUTES = [5, 30];

export interface BookingNotificationInput {
  bookingId: string;
  recipientRole: 'guest' | 'host';
  contact: string;
  locale: 'vi' | 'en';
  kind: string;
  dedupeKey: string;
  subject: string;
  html: string;
  payload: Record<string, unknown>;
}

/**
 * Insert into the outbox. Must be called with the business transaction's client.
 * Returns the new row id, or null when the dedupe key already exists.
 */
export async function queueBookingNotificationTx(
  tx: DbClient,
  input: BookingNotificationInput,
): Promise<string | null> {
  const id = crypto.randomUUID();
  const res = await tx.query<{ id: string }>(
    `INSERT INTO booking_notifications (
       id, booking_id, recipient_role, channel, recipient_contact, subject,
       payload_json, status, kind, dedupe_key, attempts, locale, scheduled_for
     ) VALUES ($1,$2,$3,'email',$4,$5,$6,'pending',$7,$8,0,$9, NOW())
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      id,
      input.bookingId,
      input.recipientRole,
      input.contact,
      input.subject,
      JSON.stringify(input.payload),
      input.kind,
      input.dedupeKey,
      input.locale,
    ],
  );
  return res.rows[0]?.id ? String(res.rows[0].id) : null;
}

interface OutboxRow extends Record<string, unknown> {
  id: string;
  recipient_contact: string;
  subject: string;
  payload_json: unknown;
  attempts: number;
}

function htmlFromPayload(row: OutboxRow): string {
  const payload =
    typeof row.payload_json === 'string'
      ? (JSON.parse(row.payload_json) as Record<string, unknown>)
      : ((row.payload_json ?? {}) as Record<string, unknown>);
  const html = payload.html;
  return typeof html === 'string' ? html : `<p>${row.subject}</p>`;
}

/**
 * Attempt one queued notification. Never throws: any provider error is stored
 * on the row so the business transaction that enqueued it stays committed.
 */
export async function dispatchBookingNotification(
  id: string,
): Promise<'sent' | 'failed' | 'skipped'> {
  const claim = await dbQuery<OutboxRow>(
    `UPDATE booking_notifications
     SET status = 'sending', attempts = attempts + 1, updated_at = NOW()
     WHERE id = $1 AND status = 'pending' AND attempts < $2
     RETURNING id, recipient_contact, subject, payload_json, attempts`,
    [id, MAX_SEND_ATTEMPTS],
  );
  const row = claim.rows[0];
  if (!row) return 'skipped';

  try {
    const status = await maybeSendResendEmail(
      String(row.recipient_contact),
      String(row.subject),
      htmlFromPayload(row),
    );
    const ok = status === 'sent_via_resend' || status === 'logged_in_db';
    if (ok) {
      await dbQuery(
        `UPDATE booking_notifications
         SET status = $2, last_error = NULL, sent_at = COALESCE(sent_at, NOW()), updated_at = NOW()
         WHERE id = $1`,
        [id, status],
      );
      return 'sent';
    }
    await markFailure(id, toNum(row.attempts), status);
    return 'failed';
  } catch (err) {
    await markFailure(id, toNum(row.attempts), err instanceof Error ? err.message : 'send failed');
    return 'failed';
  }
}

async function markFailure(id: string, attempts: number, error: string) {
  const exhausted = attempts >= MAX_SEND_ATTEMPTS;
  const backoff = RETRY_BACKOFF_MINUTES[Math.min(attempts - 1, RETRY_BACKOFF_MINUTES.length - 1)];
  await dbQuery(
    `UPDATE booking_notifications
     SET status = $2,
         last_error = $3,
         scheduled_for = CASE
           WHEN $2 = 'pending' THEN NOW() + ($4::text || ' minutes')::interval
           ELSE scheduled_for
         END,
         updated_at = NOW()
     WHERE id = $1`,
    [id, exhausted ? 'failed' : 'pending', error.slice(0, 500), String(backoff)],
  );
}

/** Post-commit dispatch for action-driven notifications (best effort). */
export async function dispatchBookingNotifications(ids: Array<string | null>): Promise<void> {
  for (const id of ids) {
    if (!id) continue;
    try {
      await dispatchBookingNotification(id);
    } catch {
      // Swallow: notifications must never break the caller's response.
    }
  }
}

/**
 * Retry sweep for the daily cron. Returns counters for the cron summary.
 * Uses no new scheduler: it rides on the existing Hobby-friendly daily job.
 */
export async function retryPendingBookingNotifications(
  limit = 25,
): Promise<{ retried: number; sent: number; failed: number }> {
  const due = await dbQuery<{ id: string }>(
    `SELECT id FROM booking_notifications
     WHERE status = 'pending'
       AND scheduled_for <= NOW()
       AND attempts < $1
     ORDER BY scheduled_for ASC
     LIMIT $2`,
    [MAX_SEND_ATTEMPTS, limit],
  );

  let sent = 0;
  let failed = 0;
  for (const row of due.rows) {
    const outcome = await dispatchBookingNotification(String(row.id));
    if (outcome === 'sent') sent += 1;
    if (outcome === 'failed') failed += 1;
  }
  return { retried: due.rows.length, sent, failed };
}
