import { NextResponse } from 'next/server';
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
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status }
    );
  }
  logServerError(err);
  return NextResponse.json(
    { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } },
    { status: 500 }
  );
}
