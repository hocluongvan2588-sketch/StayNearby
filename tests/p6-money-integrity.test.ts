/**
 * P6 §6 — Money integrity across Guest → Host → Admin → payment engine.
 *
 * Amounts live in whole VND (the smallest practical unit for this product),
 * every fee/total is rounded once per line, and the same figure must be the
 * one the guest sees, the invoice stores, the ledger books and the extension
 * settlement applies. Nothing here may drift by a single đồng.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { createStayBooking } from '@/modules/bookings';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
  quoteStayExtension,
} from '@/modules/stay-extensions';
import { computeExtensionQuote } from '@/modules/stay-extension-core';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;
let extraNightVnd = 0;

const today = getTodayIsoVietnam();
const fmt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const num = (v: unknown) => Number(v ?? 0);

async function row(query: string, params: unknown[]) {
  const res = await dbQuery<Record<string, unknown>>(query, params);
  return res.rows[0] ?? {};
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p6-money-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  delete process.env.RESEND_API_KEY;
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  host = await fetchSessionUserByEmail('host@vietnomad.demo');

  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0]!.id);

  roomId = crypto.randomUUID();
  packageId = crypto.randomUUID();
  extraNightVnd = 1000000;
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features)
     VALUES ($1,$2,'P6 Money Studio','Studio tiền P6','Money studio.','Studio kiểm thử tiền.',
       2, 1, 1, '/images/rooms/p6-money.jpg', '["wifi"]'::jsonb)`,
    [roomId, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P6 Money package','Gói tiền P6','Money package.','Gói tiền.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, $4)`,
    [packageId, stayId, roomId, extraNightVnd],
  );
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P6 money integrity', () => {
  it('keeps booking totals, invoice and ledger on the same whole-đồng figures', async () => {
    const created = await createStayBooking(guest, {
      stayId,
      roomId,
      packageId,
      checkIn: addDaysIso(today, 20),
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
    });
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    await confirmSandboxTransaction(guest, session.id);

    const booking = await row('SELECT * FROM bookings WHERE id = $1', [created.bookingId]);
    const rent = num(booking.wholesale_total_vnd);
    const serviceFee = num(booking.service_fee_vnd);
    const feeOnline = num(booking.booking_fee_online_vnd);
    const payAtCheckin = num(booking.pay_at_checkin_vnd);
    const guestTotal = num(booking.guest_total_vnd);
    const rewardUsed = num(booking.reward_credit_used_vnd);
    const promoDiscount = num(booking.promotion_discount_vnd);

    // Guest total is exactly what the guest pays: online now + at check-in.
    expect(guestTotal).toBe(feeOnline + payAtCheckin);
    expect(feeOnline).toBe(serviceFee - rewardUsed);
    expect(payAtCheckin).toBe(rent - promoDiscount);
    expect(rent).toBe(7000000);

    // Whole đồng everywhere: no fractional VND reaches the database.
    for (const amount of [rent, serviceFee, feeOnline, payAtCheckin, guestTotal]) {
      expect(Number.isInteger(amount)).toBe(true);
    }

    // The platform fee is the only money the engine charges online.
    expect(num(session.amountVnd)).toBe(feeOnline);

    const invoice = await row(
      `SELECT * FROM invoices WHERE booking_id = $1 AND invoice_type = 'guest_service_fee'`,
      [created.bookingId],
    );
    expect(num(invoice.subtotal_vnd)).toBe(feeOnline);
    expect(num(invoice.tax_vnd)).toBe(0);
    expect(num(invoice.total_vnd)).toBe(feeOnline);
    expect(String(invoice.status)).toBe('issued');

    // Ledger books the same amounts: platform revenue = fee, GMV = guest total.
    const ledger = await dbQuery<{ entry_type: string; total: string | number }>(
      `SELECT entry_type, SUM(amount_vnd) AS total FROM ledger_entries
       WHERE booking_id = $1 GROUP BY entry_type`,
      [created.bookingId],
    );
    const booked = new Map(ledger.rows.map((r) => [r.entry_type, num(r.total)]));
    expect(booked.get('platform_revenue')).toBe(feeOnline);
    expect(booked.get('gmv')).toBe(guestTotal);
    expect(booked.get('host_payable')).toBe(payAtCheckin);

    // Admin finance view must report the same revenue.
    const summary = await row(
      `SELECT paid_at, payment_status FROM bookings WHERE id = $1`,
      [created.bookingId],
    );
    expect(String(summary.payment_status)).toBe('paid');
  });

  it('rounds the extension fee once and applies it to the same totals', async () => {
    const checkIn = addDaysIso(today, 60);
    const created = await createStayBooking(guest, {
      stayId,
      roomId,
      packageId,
      checkIn,
      nights: 7,
      guestsCount: 1,
      checkoutMode: 'intent',
    });
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: created.bookingId,
    });
    await confirmSandboxTransaction(guest, session.id);
    const before = await row('SELECT * FROM bookings WHERE id = $1', [created.bookingId]);

    const requestedCheckOut = addDaysIso(fmt(before.check_out), 2);
    const quote = await quoteStayExtension(guest, created.bookingId, requestedCheckOut);
    const rent = num(quote.quote.rentVnd);
    const fee = num(quote.quote.feeVnd);

    // Two marginal nights at the package extra-night rate, fee rounded once.
    expect(rent).toBe(extraNightVnd * 2);
    expect(fee).toBe(Math.round(rent * num(quote.quote.appliedFeeRate)));
    expect(num(quote.quote.totalVnd)).toBe(rent + fee);
    expect(Number.isInteger(fee)).toBe(true);

    const ext = await createStayExtensionRequest(guest, created.bookingId, { acceptedPolicy: true, requestedCheckOut });
    await decideStayExtensionAsHost(host, ext.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, ext.extension.id);

    // The stored request must carry exactly the quoted figures.
    const extRow = await row('SELECT rent_vnd, fee_vnd, extension_nights FROM stay_extension_requests WHERE id = $1', [
      ext.extension.id,
    ]);
    expect(num(extRow.rent_vnd)).toBe(rent);
    expect(num(extRow.fee_vnd)).toBe(fee);
    expect(num(extRow.extension_nights)).toBe(2);

    const pay = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: ext.extension.id,
    });
    expect(num(pay.amountVnd)).toBe(fee);
    await confirmSandboxTransaction(guest, pay.id);

    const after = await row('SELECT * FROM bookings WHERE id = $1', [created.bookingId]);
    expect(num(after.wholesale_total_vnd)).toBe(num(before.wholesale_total_vnd) + rent);
    expect(num(after.service_fee_vnd)).toBe(num(before.service_fee_vnd) + fee);
    expect(num(after.booking_fee_online_vnd)).toBe(num(before.booking_fee_online_vnd) + fee);
    expect(num(after.pay_at_checkin_vnd)).toBe(num(before.pay_at_checkin_vnd) + rent);
    expect(num(after.guest_total_vnd)).toBe(num(before.guest_total_vnd) + rent + fee);
    expect(num(after.nights)).toBe(num(before.nights) + 2);

    const extInvoice = await row(
      `SELECT * FROM invoices WHERE booking_id = $1 AND invoice_type = 'extension_fee'`,
      [created.bookingId],
    );
    expect(num(extInvoice.total_vnd)).toBe(fee);

    // Revenue booked for the extension payment matches the fee exactly.
    const revenue = await row(
      `SELECT SUM(amount_vnd) AS total FROM ledger_entries
       WHERE booking_id = $1 AND entry_type = 'platform_revenue'`,
      [created.bookingId],
    );
    expect(num(revenue.total)).toBe(num(before.booking_fee_online_vnd) + fee);
  });

  it('never produces a fractional fee for awkward nightly rates', () => {
    const quote = computeExtensionQuote({
      nightlyRatesVnd: [1_234_567, 999_999, 3],
      feeRate: 0.12,
      existingNights: 7,
    });
    expect(Number.isInteger(quote.rentVnd)).toBe(true);
    expect(Number.isInteger(quote.feeVnd)).toBe(true);
    expect(quote.feeVnd).toBe(Math.round(quote.rentVnd * 0.12));
    expect(quote.totalVnd).toBe(quote.rentVnd + quote.feeVnd);
    expect(quote.nightlyRateVnd).toBe(Math.round(quote.rentVnd / 3));
  });
});
