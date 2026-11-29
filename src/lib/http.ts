import { NextResponse } from 'next/server';
import { recordErrorEvent } from './error-monitor';
import { isAppError } from './errors';

export function okJson(data: Record<string, unknown>, status = 200) {
  return NextResponse.json({ ok: true, ...data }, { status });
}

/**
 * Log sink for unexpected API errors. Postgres constraint errors quote the
 * offending value ("Key (email)=(a@b.c) already exists"), so raw error objects
 * would drip guest PII into the log platform. Redact before logging (P6 §5).
 */
export function redactForLog(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .replace(/\b\d{9,}\b/g, '[number]');
}

function logServerError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? (err.stack ?? '').split('\n').slice(0, 6).join('\n') : '';
  console.error('[api_error]', redactForLog(message), redactForLog(stack));
}

export function errJson(err: unknown) {
  if (isAppError(err)) {
    // P9B P1-07 — money/refund failures always reach the alert webhook.
    if (
      err.code === 'PAYMENT_GATEWAY_ERROR' ||
      err.code === 'QUOTE_CHANGED' ||
      err.code === 'SOLD_OUT'
    ) {
      void recordErrorEvent({
        source: `api.${err.code.toLowerCase()}`,
        level: err.code === 'QUOTE_CHANGED' || err.code === 'SOLD_OUT' ? 'warn' : 'error',
        code: err.code,
        message: err.message,
      });
    }
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status }
    );
  }
  logServerError(err);
  // Unexpected 5xx: store + alert (deduped by fingerprint for 15 minutes).
  void recordErrorEvent({
    source: 'api.500',
    level: 'error',
    code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : String(err),
  });
  return NextResponse.json(
    { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } },
    { status: 500 }
  );
}
