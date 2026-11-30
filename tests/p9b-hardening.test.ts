/**
 * P9B — hardening (regression tests for the P1 findings).
 *
 * P1-01 refund completed only with proof; P1-02 wifi-mismatch refunds through
 * the provider; P1-03 provider refund failures are not swallowed; P1-04 the
 * "payments needing review" queue; P1-06 TOTP + shared rate limiting; P1-09 no
 * invented WhatsApp number; P1-10 no localhost URLs in production.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { assertAuthSecretReady, getConfig } from '@/lib/config';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { consumeSharedRateLimit } from '@/lib/rate-limit-store';
import { refundGatewayTransactionIfLive } from '@/lib/stripe-refund';
import { generateTotpSecret, totpCode, totpProvisioningUri, verifyTotp } from '@/lib/totp';
import { getAdminActorContext } from '@/modules/admin-rbac';
import { createStayBooking, refundWifiMismatch } from '@/modules/bookings';
import { listPaymentsNeedingReview, processRefundRequest } from '@/modules/admin-bos';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import { buildConciergeWhatsappUrl } from '@/modules/notifications';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let adminUser: SessionUser;
let stayId: string;
const originalEnv = { ...process.env };

const today = getTodayIsoVietnam();

async function newRoom(nights = 7) {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features, area_sqm)
     VALUES ($1,$2,'P9B Studio','Studio P9B','P9B studio.','Studio P9B.',2,1,2,'/images/rooms/p9b.jpg','["wifi"]'::jsonb, 30)`,
    [room, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P9B package','Gói P9B','P9B package.','Gói P9B.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg, nights };
}

async function paidBooking(checkInOffset: number) {
  const room = await newRoom();
  const booking = await createStayBooking(guest, {
    stayId,
    roomId: room.roomId,
    packageId: room.packageId,
    checkIn: addDaysIso(today, checkInOffset),
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const session = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: booking.bookingId,
  });
  await confirmSandboxTransaction(guest, session.id);
  return { bookingId: booking.bookingId, transactionId: session.id, amountVnd: session.amountVnd };
}

async function newRefund(bookingId: string, amountVnd: number, type = 'admin_goodwill') {
  const id = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO refund_requests (id, booking_id, requested_by, refund_type, amount_vnd, reason, status)
     VALUES ($1,$2,$3,$4,$5,'P9B test refund','requested')`,
    [id, bookingId, guest.id, type, amountVnd],
  );
  return id;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p9b-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  delete process.env.VIETQR_WEBHOOK_TOKEN;
  delete process.env.RESEND_API_KEY;
  delete process.env.CRON_SECRET;
  delete process.env.NEXT_PUBLIC_CONCIERGE_WHATSAPP;
  delete process.env.NEXT_PUBLIC_APP_URL;
  delete process.env.ADMIN_MFA_REQUIRED;
  delete process.env.LISTING_COMPLETENESS_ENFORCED;
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');
  adminUser = await fetchSessionUserByEmail('admin@vietnomad.demo');
  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0].id);
  await newRoom();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P9B P1-01 — a refund is only completed with proof', () => {
  it('refuses to complete a refund with neither reference nor receipt', async () => {
    const paid = await paidBooking(20);
    const refundId = await newRefund(paid.bookingId, paid.amountVnd);
    const actor = await getAdminActorContext(adminUser);

    await expect(
      processRefundRequest(actor, refundId, {
        decision: 'completed',
        decisionNote: 'Refunded to guest',
      }),
    ).rejects.toThrow(/reference \(min 6 characters\)|receipt/i);

    const row = await dbQuery<{ status: string }>('SELECT status FROM refund_requests WHERE id = $1', [
      refundId,
    ]);
    expect(row.rows[0].status).toBe('requested');
  });

  it('completes a sandbox refund and stores the proof on the request', async () => {
    const paid = await paidBooking(30);
    const refundId = await newRefund(paid.bookingId, paid.amountVnd);
    const actor = await getAdminActorContext(adminUser);

    const result = await processRefundRequest(actor, refundId, {
      decision: 'completed',
      decisionNote: 'Goodwill after wifi complaint',
      refundReference: 'VCB-20261201-9931',
      evidenceUrls: ['https://receipts.example.com/vcb-9931.pdf'],
    });

    expect(result.status).toBe('completed');

    const row = await dbQuery<{
      status: string;
      refund_reference: string;
      refund_evidence_urls: string[];
      completed_by: string | null;
    }>(
      'SELECT status, refund_reference, refund_evidence_urls, completed_by FROM refund_requests WHERE id = $1',
      [refundId],
    );
    expect(row.rows[0].status).toBe('completed');
    expect(row.rows[0].refund_reference).toBe('VCB-20261201-9931');
    expect(row.rows[0].refund_evidence_urls.length).toBe(1);
    expect(row.rows[0].completed_by).toBe(adminUser.id);

    const booking = await dbQuery<{ refund_status: string; payment_status: string }>(
      'SELECT refund_status, payment_status FROM bookings WHERE id = $1',
      [paid.bookingId],
    );
    expect(booking.rows[0].refund_status).toBe('completed');
    expect(booking.rows[0].payment_status).toBe('refunded');

    const ledger = await dbQuery<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ledger_entries
       WHERE booking_id = $1 AND entry_type = 'refund'`,
      [paid.bookingId],
    );
    expect(ledger.rows[0].count).toBe(1);
  });
});

describe('P9B P1-03 — provider refund failures are recorded, not swallowed', () => {
  it('keeps the transaction paid and stores refundError when Stripe rejects the refund', async () => {
    const paid = await paidBooking(40);
    // Turn the sandbox transaction into a live Stripe one for this test.
    await dbQuery(
      `UPDATE payment_transactions
       SET provider = 'stripe', mode = 'live', external_payment_id = 'pi_p9b_fail'
       WHERE id = $1`,
      [paid.transactionId],
    );
    process.env.STRIPE_SECRET_KEY = 'sk_test_p9b';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: 'charge already refunded' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const outcome = await refundGatewayTransactionIfLive({ query: dbQuery } as never, {
      bookingId: paid.bookingId,
      refundAmountVnd: paid.amountVnd,
    });
    expect(outcome.status).toBe('failed');

    const tx = await dbQuery<{ status: string; metadata: Record<string, unknown> }>(
      'SELECT status, metadata FROM payment_transactions WHERE id = $1',
      [paid.transactionId],
    );
    expect(tx.rows[0].status).toBe('paid'); // never claim a refund that did not happen
    expect(String(tx.rows[0].metadata.refundError)).toMatch(/already refunded/i);
  });

  it('marks the transaction refunded only when Stripe reports succeeded', async () => {
    const paid = await paidBooking(45);
    await dbQuery(
      `UPDATE payment_transactions
       SET provider = 'stripe', mode = 'live', external_payment_id = 'pi_p9b_ok'
       WHERE id = $1`,
      [paid.transactionId],
    );
    process.env.STRIPE_SECRET_KEY = 'sk_test_p9b';

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: 're_p9b_1', status: 'succeeded' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await refundGatewayTransactionIfLive({ query: dbQuery } as never, {
      bookingId: paid.bookingId,
      refundAmountVnd: paid.amountVnd,
    });
    expect(outcome.status).toBe('refunded');

    // Idempotency key is what stops a retry from refunding twice.
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers['Idempotency-Key']).toBe(`refund:${paid.transactionId}`);

    const tx = await dbQuery<{ status: string }>(
      'SELECT status FROM payment_transactions WHERE id = $1',
      [paid.transactionId],
    );
    expect(tx.rows[0].status).toBe('refunded');
  });
});

describe('P9B P1-02 — wifi mismatch refunds through the provider', () => {
  it('leaves a live bank refund in processing with a request for ops', async () => {
    const paid = await paidBooking(50);
    await dbQuery(
      `UPDATE payment_transactions SET mode = 'live' WHERE id = $1`,
      [paid.transactionId],
    );

    await refundWifiMismatch(adminUser, paid.bookingId, 'Wifi speed below declared tier');

    const booking = await dbQuery<{ refund_status: string; payment_status: string }>(
      'SELECT refund_status, payment_status FROM bookings WHERE id = $1',
      [paid.bookingId],
    );
    // No provider API for a bank transfer: money has NOT moved, so it is not
    // "completed" and the booking is not marked refunded.
    expect(booking.rows[0].refund_status).toBe('processing');
    expect(booking.rows[0].payment_status).toBe('paid');

    const queue = await listPaymentsNeedingReview();
    expect(queue.refunds.some((r) => r.bookingId === paid.bookingId)).toBe(true);
  });
});

describe('P9B P1-04 — payments needing review', () => {
  it('surfaces a paid transaction whose booking is not settled', async () => {
    const paid = await paidBooking(55);
    await dbQuery(
      `UPDATE bookings SET payment_status = 'pending' WHERE id = $1`,
      [paid.bookingId],
    );
    const queue = await listPaymentsNeedingReview();
    const row = queue.payments.find((p) => p.transactionId === paid.transactionId);
    expect(row).toBeTruthy();
    expect(row!.issue).toBe('booking_not_confirmed');
    expect(row!.amountVnd).toBeGreaterThan(0);
  });
});

describe('P9B P1-06 — admin second factor and shared rate limiting', () => {
  it('verifies TOTP codes, rejects wrong ones and refuses replay', () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const step = Math.floor(now / 1000 / 30);
    const code = totpCode(secret, step);

    expect(verifyTotp(secret, code, now)).toEqual({ ok: true, step });
    expect(verifyTotp(secret, '000000', now).ok).toBe(false);
    // Previous step still accepted (clock skew), next step too.
    expect(verifyTotp(secret, totpCode(secret, step - 1), now).ok).toBe(true);
    expect(verifyTotp(secret, totpCode(secret, step + 1), now).ok).toBe(true);
    // Two steps away is not.
    expect(verifyTotp(secret, totpCode(secret, step + 2), now).ok).toBe(false);

    const uri = totpProvisioningUri({ secret, account: 'admin@vietnomad.demo' });
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
    expect(uri).toContain(`secret=${secret}`);
  });

  it('counts login attempts in a shared store', async () => {
    const bucket = `login:test-${crypto.randomUUID()}`;
    const rule = { prefix: 'login', windowSec: 60, max: 3 };
    const results = [];
    for (let i = 0; i < 4; i += 1) {
      results.push(await consumeSharedRateLimit({ bucket, rule }));
    }
    expect(results.slice(0, 3).every((r) => r.ok)).toBe(true);
    expect(results[3].ok).toBe(false);
    expect(results[3].store).toBe('db');
  });

  it('refuses an admin session that has not passed MFA when it is required', async () => {
    process.env.ADMIN_MFA_REQUIRED = '1';
    const { assertAdminActorHasPermission } = await import('@/modules/admin-rbac');
    const actor = await getAdminActorContext(adminUser);
    await expect(
      assertAdminActorHasPermission({ ...actor, user: { ...actor.user, mfaVerified: false } }, 'finance_refunds', 'view'),
    ).rejects.toThrow(/two-factor/i);
    await expect(
      assertAdminActorHasPermission({ ...actor, user: { ...actor.user, mfaVerified: true } }, 'finance_refunds', 'view'),
    ).resolves.toBeTruthy();
  });
});

describe('P9B P1-09 / P1-10 — no invented contacts, no localhost in production', () => {
  it('returns no WhatsApp URL when no number is configured', () => {
    delete process.env.NEXT_PUBLIC_CONCIERGE_WHATSAPP;
    expect(buildConciergeWhatsappUrl({ stayTitle: 'Test stay' })).toBe('');
    process.env.NEXT_PUBLIC_CONCIERGE_WHATSAPP = '+84905112233';
    expect(buildConciergeWhatsappUrl({ stayTitle: 'Test stay' })).toContain('https://wa.me/84905112233');
  });

  it('fails closed when production has no public URL', () => {
    const previous = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.NEXT_PHASE;
    // On Vercel the deployment origin is used instead of throwing; this test is
    // about the fail-closed path, so make sure we are not on Vercel.
    delete process.env.VERCEL;
    delete process.env.VERCEL_URL;
    process.env.AUTH_SECRET = 'G'.repeat(48);
    try {
      expect(assertAuthSecretReady).toBeTypeOf('function');
      expect(() => getConfig()).toThrow(/NEXT_PUBLIC_APP_URL is required in production/i);

      process.env.NEXT_PUBLIC_APP_URL = 'http://vietnomad.com';
      expect(() => getConfig()).toThrow(/must be an https URL in production/i);

      process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
      expect(getConfig().appBaseUrl).toBe('https://vietnomad.com');
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = previous;
    }
  });

  it('explains a listing that has not declared area/costs once enforcement is on', async () => {
    const room = await newRoom();
    await dbQuery('UPDATE stays SET area_sqm = NULL WHERE id = $1', [stayId]);
    process.env.LISTING_COMPLETENESS_ENFORCED = '1';
    try {
      await expect(
        createStayBooking(guest, {
          stayId,
          roomId: room.roomId,
          packageId: room.packageId,
          checkIn: addDaysIso(today, 70),
          nights: 7,
          guestsCount: 1,
          checkoutMode: 'intent',
        }),
      ).rejects.toThrow(/has not declared its area and living costs/i);
    } finally {
      await dbQuery('UPDATE stays SET area_sqm = 42 WHERE id = $1', [stayId]);
      delete process.env.LISTING_COMPLETENESS_ENFORCED;
    }
  });
});

describe('P9C F-01 — the BOS actor context is admin-only', () => {
  it('refuses to build a Super Admin context for a host or guest', async () => {
    // The legacy fallback (no staff profile → super_admin) used to be reachable
    // for any session user; the module now asserts the role itself, so a future
    // caller cannot hand a host the whole BOS.
    await expect(getAdminActorContext(host)).rejects.toThrow(/admin role required/i);
    await expect(getAdminActorContext(guest)).rejects.toThrow(/admin role required/i);

    const actor = await getAdminActorContext(adminUser);
    expect(actor.roleSlug).toBe('super_admin');
    expect(actor.hasPiiAccess).toBe(true);
  });
});
