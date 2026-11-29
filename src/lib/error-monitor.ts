import crypto from 'node:crypto';
import { dbQuery } from '@/lib/db';
import { getConfig } from '@/lib/config';

/**
 * In-house error capture + alerting (P9B P1-07).
 *
 * Why not Sentry: the user constraint is "free first, ask before adding cost".
 * Postgres is already there, the admin BOS already has a system screen, and an
 * outbound webhook (ADMIN_ALERT_WEBHOOK_URL) can point at Slack/Discord/Zalo
 * without a new vendor. If a paid APM is approved later, this module is the one
 * place to swap.
 *
 * Guarantees:
 *  - never throws (a failing monitor must not break the response);
 *  - redacts emails/phone/long digit strings before storing;
 *  - de-duplicates alerts by fingerprint for 15 minutes, so an outage produces
 *    one alert, not thousands;
 *  - stores a bounded message (1 KB) so the table cannot be filled by a single
 *    pathological error.
 */

const ALERT_WINDOW_MINUTES = 15;

export interface ErrorEventInput {
  source: string;
  message: string;
  code?: string | null;
  route?: string | null;
  method?: string | null;
  level?: 'error' | 'warn' | 'fatal';
  context?: Record<string, unknown>;
}

function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .replace(/\b\d{9,}\b/g, '[number]')
    .slice(0, 1000);
}

function fingerprintOf(input: ErrorEventInput): string {
  const basis = `${input.source}|${input.code ?? ''}|${input.route ?? ''}|${input.message}`
    .replace(/\d+/g, '#')
    .slice(0, 300);
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 32);
}

async function postAlert(payload: Record<string, unknown>): Promise<void> {
  const url = getConfig().adminAlertWebhookUrl;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Alert transport must never break the request path.
  }
}

/**
 * Records a server-side failure and, at most once per fingerprint per window,
 * pushes it to the admin alert webhook.
 */
export async function recordErrorEvent(input: ErrorEventInput): Promise<void> {
  try {
    const fingerprint = fingerprintOf(input);
    const message = redact(input.message);
    const id = crypto.randomUUID();

    await dbQuery(
      `INSERT INTO error_events
         (id, level, source, route, method, code, message, fingerprint, context)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [
        id,
        input.level ?? 'error',
        input.source.slice(0, 80),
        input.route?.slice(0, 300) ?? null,
        input.method?.slice(0, 12) ?? null,
        input.code?.slice(0, 60) ?? null,
        message,
        fingerprint,
        JSON.stringify(input.context ?? {}).slice(0, 4000),
      ],
    );

    const recent = await dbQuery<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM error_events
       WHERE fingerprint = $1 AND occurred_at > NOW() - ($2 || ' minutes')::interval`,
      [fingerprint, ALERT_WINDOW_MINUTES],
    );
    const firstInWindow = Number(recent.rows[0]?.count ?? 0) === 1;

    if (firstInWindow) {
      await postAlert({
        text: `[VietNomad ${input.level ?? 'error'}] ${input.source}: ${message}`,
        route: input.route ?? null,
        code: input.code ?? null,
        fingerprint,
        at: new Date().toISOString(),
      }).catch(() => undefined);
      await dbQuery('UPDATE error_events SET alerted_at = NOW() WHERE id = $1', [id]).catch(
        () => undefined,
      );
    }
  } catch {
    // Never let monitoring break the caller.
  }
}

/**
 * Errors that always need a human: money moved but the booking/refund did not
 * settle. Called from the payment paths (P9B P1-04).
 */
export async function alertPaymentIncident(
  kind:
    | 'refund_failed'
    | 'refund_unproven'
    | 'payment_without_booking'
    | 'duplicate_payment'
    | 'late_payment',
  detail: Record<string, unknown>,
): Promise<void> {
  await recordErrorEvent({
    source: `payment.${kind}`,
    level: 'fatal',
    message: `${kind}: ${JSON.stringify(detail).slice(0, 400)}`,
    code: kind,
    context: detail,
  });
}
