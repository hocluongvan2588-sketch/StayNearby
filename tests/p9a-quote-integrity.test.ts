/**
 * P9A — checkout price integrity (regression tests for P9 P0-01).
 *
 * The bug these cover: the guest reviewed a quote, the host edited the listing,
 * and the booking was silently created (and charged) at the new numbers.
 *
 * Every case here failed before the fix because `POST /api/bookings` had no
 * server-side quote at all; the module-level guard is what the route relies on.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { verifyQuoteToken } from '@/lib/quote-token';
import { createStayBooking } from '@/modules/bookings';
import { assertQuoteUsable, issueQuote } from '@/modules/checkout-quote';
import { fetchSessionUserByEmail } from './helpers/session-user';

let tempDir: string;
let guest: SessionUser;
let otherGuest: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;

const today = getTodayIsoVietnam();
const checkIn = addDaysIso(today, 90);

async function createRoom(): Promise<{ roomId: string; packageId: string }> {
  const room = crypto.randomUUID();
  const pkg = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features, area_sqm)
     VALUES ($1,$2,'P9A Studio','Studio P9A','Quote studio.','Studio báo giá.',
       2, 1, 2, '/images/rooms/p9a.jpg', '["wifi"]'::jsonb, 28)`,
    [room, stayId],
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'P9A package','Gói P9A','Quote package.','Gói báo giá.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [pkg, stayId, room],
  );
  return { roomId: room, packageId: pkg };
}

const selection = () => ({
  stayId,
  roomId,
  packageId,
  checkIn,
  nights: 7,
  guestsCount: 1,
});

async function bookingCount(): Promise<number> {
  const res = await dbQuery<{ count: string | number }>('SELECT COUNT(*) AS count FROM bookings');
  return Number(res.rows[0].count);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-p9a-quote-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  delete process.env.RESEND_API_KEY;
  delete process.env.CRON_SECRET;
  await closeDb();
  await ensureDbReady();

  guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
  otherGuest = await fetchSessionUserByEmail('premium@vietnomad.demo');
  const host = await fetchSessionUserByEmail('host@vietnomad.demo');
  const stayRes = await dbQuery<{ id: string }>(
    `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
    [host.id],
  );
  stayId = String(stayRes.rows[0].id);
  const room = await createRoom();
  roomId = room.roomId;
  packageId = room.packageId;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('P9A — checkout quote integrity', () => {
  it('issues a signed, expiring quote whose totals match the booking it creates', async () => {
    const issued = await issueQuote(guest, selection());
    const payload = verifyQuoteToken(issued.quoteToken);
    expect(payload).not.toBeNull();
    expect(payload!.uid).toBe(guest.id);
    expect(payload!.totalVnd).toBe(issued.quote.totalStayVnd);
    expect(new Date(issued.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const booking = await createStayBooking(guest, {
      ...selection(),
      quote: {
        token: issued.quoteToken,
        fingerprint: issued.fingerprint,
        totalVnd: payload!.totalVnd,
        onlineVnd: payload!.onlineVnd,
        atCheckinVnd: payload!.atCheckinVnd,
        quotedAt: new Date(payload!.iat).toISOString(),
        expiresAt: issued.expiresAt,
      },
    });
    expect(booking.quote.totalStayVnd).toBe(issued.quote.totalStayVnd);

    const row = await dbQuery<{ policy_snapshot: Record<string, unknown>; quote_fingerprint: string }>(
      'SELECT policy_snapshot, quote_fingerprint FROM bookings WHERE id = $1',
      [booking.bookingId],
    );
    expect(row.rows[0].quote_fingerprint).toBe(issued.fingerprint);
    const snapshot = row.rows[0].policy_snapshot as {
      quote?: { totalVnd: number; onlineVnd: number; fingerprint: string };
    };
    expect(snapshot.quote?.totalVnd).toBe(issued.quote.totalStayVnd);
    expect(snapshot.quote?.onlineVnd).toBe(issued.quote.feeOnlineVnd);
    expect(snapshot.quote?.fingerprint).toBe(issued.fingerprint);
  });

  it('refuses the booking when the host raises the price after the guest reviewed it', async () => {
    const room = await createRoom();
    const sel = { stayId, roomId: room.roomId, packageId: room.packageId, checkIn: addDaysIso(today, 110), nights: 7, guestsCount: 1 };
    const issued = await issueQuote(guest, sel);

    const before = await bookingCount();
    const pkg = await dbQuery<{ wholesale_7_vnd: string | number }>(
      'SELECT wholesale_7_vnd FROM stay_packages WHERE id = $1',
      [room.packageId],
    );

    // Host edits the nightly rate while the guest is on the review screen.
    await dbQuery('UPDATE stay_packages SET wholesale_7_vnd = $1 WHERE id = $2', [
      Math.round(Number(pkg.rows[0].wholesale_7_vnd) * 1.12),
      room.packageId,
    ]);

    await expect(
      createStayBooking(guest, {
        ...sel,
        quote: {
          token: issued.quoteToken,
          fingerprint: issued.fingerprint,
          totalVnd: issued.quote.totalStayVnd,
          onlineVnd: issued.quote.feeOnlineVnd,
          atCheckinVnd: issued.quote.payAtCheckinVnd,
          quotedAt: new Date().toISOString(),
          expiresAt: issued.expiresAt,
        },
      }),
    ).rejects.toThrow(/price or terms changed/i);

    // No booking, no charge, no silent re-price.
    expect(await bookingCount()).toBe(before);
  });

  it('refuses the booking when the deposit or living costs change after review', async () => {
    const room = await createRoom();
    const sel = { stayId, roomId: room.roomId, packageId: room.packageId, checkIn: addDaysIso(today, 130), nights: 7, guestsCount: 1 };
    const issued = await issueQuote(guest, sel);

    const before = await bookingCount();
    await dbQuery(
      `UPDATE stays
       SET living_costs = jsonb_set(
         living_costs,
         '{deposit}',
         '{"required":true,"amountVnd":8000000,"method":"cash","payWhen":"at_checkin"}'::jsonb,
         true
       )
       WHERE id = $1`,
      [stayId],
    );

    await expect(
      createStayBooking(guest, {
        ...sel,
        quote: {
          token: issued.quoteToken,
          fingerprint: issued.fingerprint,
          totalVnd: issued.quote.totalStayVnd,
          onlineVnd: issued.quote.feeOnlineVnd,
          atCheckinVnd: issued.quote.payAtCheckinVnd,
          quotedAt: new Date().toISOString(),
          expiresAt: issued.expiresAt,
        },
      }),
    ).rejects.toThrow(/price or terms changed/i);
    expect(await bookingCount()).toBe(before);
  });

  it('rejects a quote issued to another account, and a changed selection', async () => {
    const room = await createRoom();
    const sel = {
      stayId,
      roomId: room.roomId,
      packageId: room.packageId,
      checkIn: addDaysIso(today, 150),
      nights: 7,
      guestsCount: 1,
    };
    const premiumQuote = await issueQuote(otherGuest, sel);
    const payload = verifyQuoteToken(premiumQuote.quoteToken)!;
    expect(payload.uid).toBe(otherGuest.id);

    // 1. Someone else's token can never confirm for this account.
    expect(() =>
      assertQuoteUsable({
        payload,
        user: guest,
        input: sel,
        freshFingerprint: premiumQuote.fingerprint,
      }),
    ).toThrow(/review expired/i);

    // 2. Same account, but the selection changed after pricing.
    const own = await issueQuote(guest, sel);
    expect(() =>
      assertQuoteUsable({
        payload: verifyQuoteToken(own.quoteToken),
        user: guest,
        input: { ...sel, guestsCount: 2 },
        freshFingerprint: own.fingerprint,
      }),
    ).toThrow(/selection changed/i);

    // 3. Same selection, but the listing moved since the quote.
    expect(() =>
      assertQuoteUsable({
        payload: verifyQuoteToken(own.quoteToken),
        user: guest,
        input: sel,
        freshFingerprint: 'deadbeef',
      }),
    ).toThrow(/price or terms changed/i);
  });

  it('rejects an expired quote token', async () => {
    const issued = await issueQuote(guest, selection());
    const payload = verifyQuoteToken(issued.quoteToken, Date.now() + 60 * 60 * 1000);
    expect(payload).toBeNull();
  });

  it('rejects a tampered quote token', async () => {
    const issued = await issueQuote(guest, selection());
    const [body, signature] = issued.quoteToken.split('.');
    const tampered = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')), totalVnd: 1 }),
    ).toString('base64url');
    expect(verifyQuoteToken(`${tampered}.${signature}`)).toBeNull();
  });
});
