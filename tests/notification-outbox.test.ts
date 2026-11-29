import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMock = vi.fn();

vi.mock('@/modules/notifications', () => ({
  maybeSendResendEmail: (...args: unknown[]) => sendMock(...args),
}));

const { closeDb, dbQuery, ensureDbReady } = await import('@/lib/db');
const { dispatchBookingNotification, queueBookingNotificationTx, retryPendingBookingNotifications, MAX_SEND_ATTEMPTS } =
  await import('@/modules/notification-outbox');
const { dbTransaction } = await import('@/lib/db');

let tempDir: string;
let bookingId: string;

async function queue(dedupeKey: string): Promise<string | null> {
  return dbTransaction((tx) =>
    queueBookingNotificationTx(tx, {
      bookingId,
      recipientRole: 'guest',
      contact: 'nomad@vietnomad.demo',
      locale: 'vi',
      kind: 'action_checkin_confirmed',
      dedupeKey,
      subject: 'Test subject',
      html: '<p>Test body</p>',
      payload: { bookingCode: 'VN-TEST' },
    })
  );
}

async function row(id: string) {
  const res = await dbQuery<{ status: string; attempts: number; last_error: string | null }>(
    'SELECT status, attempts, last_error FROM booking_notifications WHERE id = $1',
    [id]
  );
  return res.rows[0]!;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-outbox-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
  const res = await dbQuery<{ id: string }>('SELECT id FROM bookings LIMIT 1');
  bookingId = String(res.rows[0]!.id);
});

beforeEach(() => {
  sendMock.mockReset();
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Notification outbox', () => {
  it('queues without sending inside the business transaction', async () => {
    const id = await queue('test:queue');
    expect(id).toBeTruthy();
    expect(sendMock).not.toHaveBeenCalled();
    const r = await row(String(id));
    expect(r.status).toBe('pending');
    expect(Number(r.attempts)).toBe(0);
  });

  it('dedupes repeated queueing for the same key', async () => {
    const first = await queue('test:dedupe');
    const second = await queue('test:dedupe');
    expect(first).toBeTruthy();
    expect(second).toBeNull();
  });

  it('sends after commit and marks the row as sent', async () => {
    sendMock.mockResolvedValue('sent_via_resend');
    const id = String(await queue('test:sent'));
    const outcome = await dispatchBookingNotification(id);
    expect(outcome).toBe('sent');
    const r = await row(id);
    expect(r.status).toBe('sent_via_resend');
    expect(Number(r.attempts)).toBe(1);
  });

  it('keeps the row pending with last_error when the provider fails, then retries', async () => {
    sendMock.mockResolvedValueOnce('resend_http_500');
    const id = String(await queue('test:retry'));
    expect(await dispatchBookingNotification(id)).toBe('failed');
    let r = await row(id);
    expect(r.status).toBe('pending');
    expect(Number(r.attempts)).toBe(1);
    expect(r.last_error).toContain('500');

    // Backoff pushes the next attempt into the future: the sweep skips this row.
    await retryPendingBookingNotifications();
    expect(Number((await row(id)).attempts)).toBe(1);

    // Force the row due, as the daily cron would find it next run.
    await dbQuery(`UPDATE booking_notifications SET scheduled_for = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    sendMock.mockResolvedValueOnce('sent_via_resend');
    const sweep = await retryPendingBookingNotifications();
    expect(sweep.retried).toBeGreaterThanOrEqual(1);
    expect(sweep.sent).toBeGreaterThanOrEqual(1);
    r = await row(id);
    expect(r.status).toBe('sent_via_resend');
    expect(Number(r.attempts)).toBe(2);
  });

  it('never throws from dispatch, so the committed business transaction survives', async () => {
    sendMock.mockRejectedValue(new Error('network down'));
    const id = String(await queue('test:no-throw'));
    await expect(dispatchBookingNotification(id)).resolves.toBe('failed');
    expect((await row(id)).last_error).toContain('network down');
  });

  it('stops retrying after MAX_SEND_ATTEMPTS', async () => {
    sendMock.mockResolvedValue('resend_http_500');
    const id = String(await queue('test:exhausted'));
    for (let i = 0; i < MAX_SEND_ATTEMPTS; i += 1) {
      await dbQuery(`UPDATE booking_notifications SET scheduled_for = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
      await dispatchBookingNotification(id);
    }
    const r = await row(id);
    expect(r.status).toBe('failed');
    expect(Number(r.attempts)).toBe(MAX_SEND_ATTEMPTS);
    await dbQuery(`UPDATE booking_notifications SET scheduled_for = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    expect(await dispatchBookingNotification(id)).toBe('skipped');
  });
});
