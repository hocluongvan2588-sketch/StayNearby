import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { SEED_IDS } from '@/lib/db/seed-data';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import { confirmSandboxTransaction, createGatewayCheckoutSession, finalizeTransactionPaid } from '@/modules/payments';
import { buildCandidates, getMilestoneRules, runJourneyNotifications } from '@/modules/journey-notifications';
import {
  EXTENSION_HOLD_HOURS,
  EXTENSION_HOST_RESPONSE_HOURS,
  computeExtensionQuote,
} from '@/modules/stay-extension-core';
import {
  cancelStayExtension,
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
  expireStaleStayExtensions,
  quoteStayExtension,
} from '@/modules/stay-extensions';
import { getHostOperationsData } from '@/modules/host-ops';
import { cancelAdminOpsExtension, getAdminOperationsData } from '@/modules/admin-ops';
import { canPerform, getAdminActorContext } from '@/modules/admin-rbac';

let tempDir: string;
let seedBookingId: string;
let seedRoomId: string;
let seedPackageId: string;
let seedStayId: string;
let guest: SessionUser;
let otherGuest: SessionUser;
let host: SessionUser;
let adminActor: Awaited<ReturnType<typeof getAdminActorContext>>;

let feeRate = 0.12;

const createdBookingCodes: string[] = [];
const createdRoomIds: string[] = [];
const createdPackageIds: string[] = [];

/** A fresh room (1 unit) + package so every test owns its inventory. */
async function packageForRoomPermissive(roomId: string): Promise<string> {
  const existing = await dbQuery<{ id: string }>(
    'SELECT id FROM stay_packages WHERE room_id = $1 LIMIT 1',
    [roomId],
  );
  return String(existing.rows[0]!.id);
}

async function makeRoomAndPackage(): Promise<{ roomId: string; packageId: string }> {
  const roomId = crypto.randomUUID();
  createdRoomIds.push(roomId);
  await dbQuery(
    `INSERT INTO stay_rooms (
       id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features
     )
     SELECT $1, stay_id, 'Extension test room', 'Phòng test gia hạn', description_en, description_vi,
            2, 1, 1, room_image, room_features
     FROM stay_rooms WHERE id = $2`,
    [roomId, seedRoomId],
  );

  const packageId = crypto.randomUUID();
  createdPackageIds.push(packageId);
  await dbQuery(
    `INSERT INTO stay_packages (
       id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd,
       wholesale_21_vnd, wholesale_30_vnd, extra_night_vnd
     )
     SELECT $1, stay_id, $2, name_en, name_vi, description_en, description_vi,
            valid_from, valid_to, is_listed, $3, $4, $5, $6, $7
     FROM stay_packages WHERE id = $8`,
    [
      packageId,
      roomId,
      RENT_PER_NIGHT * 7,
      RENT_PER_NIGHT * 14,
      RENT_PER_NIGHT * 21,
      RENT_PER_NIGHT * 30,
      RENT_PER_NIGHT,
      seedPackageId,
    ],
  );
  return { roomId, packageId };
}

const RENT_PER_NIGHT = 1_000_000;

async function fetchSessionUser(userId: string): Promise<SessionUser> {
  const res = await dbQuery(
    `SELECT id, email, full_name, role, nationality, membership_tier, membership_expires_at,
            reward_credit_vnd, vat_tax_id, preferred_locale, preferred_currency, phone
     FROM users WHERE id = $1`,
    [userId],
  );
  const u = res.rows[0]!;
  return {
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.full_name),
    role: u.role as SessionUser['role'],
    nationality: String(u.nationality),
    membershipTier: u.membership_tier as SessionUser['membershipTier'],
    membershipExpiresAt: u.membership_expires_at ? String(u.membership_expires_at) : null,
    rewardCreditVnd: Number(u.credit_vnd ?? u.reward_credit_vnd),
    vatTaxId: u.vat_tax_id ? String(u.vat_tax_id) : null,
    preferredLocale: u.preferred_locale === 'vi' ? 'vi' : 'en',
    preferredCurrency: 'USD',
    phone: u.phone ? String(u.phone) : null,
  };
}

interface BookingFixture {
  id: string;
  code: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestId: string;
  roomId: string;
  packageId: string;
}

async function makeBooking(input?: {
  checkIn?: string;
  checkOut?: string;
  stayStatus?: string;
  bookingStatus?: string;
  guestId?: string;
  nights?: number;
  /** Reuse an existing room so two bookings compete for the same inventory. */
  roomId?: string;
  packageId?: string;
}): Promise<BookingFixture> {
  const today = getTodayIsoVietnam();
  const checkIn = input?.checkIn ?? addDaysIso(today, -3);
  const checkOut = input?.checkOut ?? addDaysIso(today, 4);
  const nights =
    input?.nights ??
    Math.round(
      (new Date(`${checkOut}T00:00:00Z`).getTime() - new Date(`${checkIn}T00:00:00Z`).getTime()) / 86_400_000,
    );

  const id = crypto.randomUUID();
  const code = `EXT-T${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  createdBookingCodes.push(code);
  let roomId = input?.roomId;
  let packageId = input?.packageId;
  if (!roomId) {
    const created = await makeRoomAndPackage();
    roomId = created.roomId;
    packageId = created.packageId;
  }
  if (!packageId) packageId = await packageForRoomPermissive(roomId);

  await dbQuery('DROP TABLE IF EXISTS _ext_fixture');
  await dbQuery('CREATE TEMP TABLE _ext_fixture AS SELECT * FROM bookings WHERE id = $1', [seedBookingId]);
  await dbQuery(
    `UPDATE _ext_fixture
     SET id = $1, booking_code = $2, room_id = $3, package_id = $4, guest_id = $5,
         check_in = $6::date, check_out = $7::date, nights = $8,
         status = 'RESERVED_LOCKED', booking_status = $9, stay_status = $10,
         wholesale_total_vnd = $11::bigint, service_fee_vnd = $12::bigint,
         booking_fee_online_vnd = $12::bigint, pay_at_checkin_vnd = $11::bigint,
         guest_total_vnd = $11::bigint + $12::bigint,
         checkout_confirmed_at = NULL, no_show_reported_at = NULL,
         created_at = NOW() - INTERVAL '20 days'`,
    [
      id,
      code,
      roomId,
      packageId,
      input?.guestId ?? guest.id,
      checkIn,
      checkOut,
      nights,
      input?.bookingStatus ?? 'confirmed',
      input?.stayStatus ?? 'in_house',
      RENT_PER_NIGHT * nights,
      Math.round(RENT_PER_NIGHT * nights * feeRate),
    ],
  );
  await dbQuery('INSERT INTO bookings SELECT * FROM _ext_fixture');
  await dbQuery('DROP TABLE _ext_fixture');
  return { id, code, checkIn, checkOut, nights, guestId: input?.guestId ?? guest.id, roomId, packageId };
}

/** PGlite returns DATE columns as Date objects — normalise before comparing. */
function d(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

async function extensionRow(id: string) {
  const res = await dbQuery('SELECT * FROM stay_extension_requests WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function bookingRow(id: string) {
  const res = await dbQuery('SELECT * FROM bookings WHERE id = $1', [id]);
  return res.rows[0]!;
}

async function lockRow(roomId: string, dateIso: string) {
  const res = await dbQuery<{ booked_units: number; blocked_units: number; held_units: number }>(
    'SELECT booked_units, blocked_units, COALESCE(held_units, 0) AS held_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
    [roomId, dateIso],
  );
  return res.rows[0] ?? null;
}

/** Guest requests, host approves, guest confirms and pays — the happy path. */
async function extendAndPay(
  booking: BookingFixture,
  nights: number,
  options?: { approve?: boolean; confirm?: boolean },
): Promise<{ extensionId: string; newCheckOut: string; feeVnd: number; rentVnd: number }> {
  const newCheckOut = addDaysIso(booking.checkOut, nights);
  const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: newCheckOut });
  const extensionId = created.extension.id;
  if (options?.approve === false) {
    return { extensionId, newCheckOut, feeVnd: created.quote.feeVnd, rentVnd: created.quote.rentVnd };
  }
  await decideStayExtensionAsHost(host, extensionId, { decision: 'approve' });
  if (options?.confirm !== false) {
    await confirmStayExtensionQuote(guest, extensionId);
  }
  const session = await createGatewayCheckoutSession(guest, {
    purpose: 'stay_extension_fee',
    provider: 'vietqr',
    extensionRequestId: extensionId,
  });
  await confirmSandboxTransaction(guest, session.id);
  return {
    extensionId,
    newCheckOut,
    feeVnd: created.quote.feeVnd,
    rentVnd: created.quote.rentVnd,
  };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-extension-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();

  const seed = await dbQuery<{
    id: string;
    room_id: string;
    package_id: string;
    stay_id: string;
  }>(
    `SELECT b.id, b.room_id, b.package_id, b.stay_id
     FROM bookings b JOIN stays s ON s.id = b.stay_id
     WHERE s.host_id = $1
     ORDER BY b.created_at ASC LIMIT 1`,
    [SEED_IDS.users.hostBookingFlow],
  );
  seedBookingId = String(seed.rows[0]!.id);
  seedRoomId = String(seed.rows[0]!.room_id);
  seedPackageId = String(seed.rows[0]!.package_id);
  seedStayId = String(seed.rows[0]!.stay_id);
  void seedStayId;

  guest = await fetchSessionUser(SEED_IDS.users.nomadFree);
  otherGuest = await fetchSessionUser(SEED_IDS.users.nomadPremium);
  host = await fetchSessionUser(SEED_IDS.users.hostBookingFlow);
  adminActor = await getAdminActorContext(await fetchSessionUser(SEED_IDS.users.admin));
  feeRate = (await getPlatformFeeConfig()).serviceFeeRate;

});

afterAll(async () => {
  await dbQuery('DELETE FROM bookings WHERE booking_code = ANY($1::text[])', [createdBookingCodes]);
  await dbQuery('DELETE FROM stay_packages WHERE id = ANY($1::uuid[])', [createdPackageIds]);
  await dbQuery('DELETE FROM stay_rooms WHERE id = ANY($1::uuid[])', [createdRoomIds]);
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('stay extension — quote maths', () => {
  it('charges the 12% platform fee only on the incremental rent', () => {
    const quote = computeExtensionQuote({
      nightlyRatesVnd: [RENT_PER_NIGHT],
      feeRate,
      existingNights: 7,
    });
    expect(quote.nights).toBe(1);
    expect(quote.rentVnd).toBe(1_000_000);
    expect(quote.feeVnd).toBe(Math.round(1_000_000 * feeRate));
    expect(quote.totalVnd).toBe(quote.rentVnd + quote.feeVnd);
    expect(quote.feeDueOnlineVnd).toBe(quote.feeVnd);
    expect(quote.rentDueToHostVnd).toBe(quote.rentVnd);
    expect(quote.totalNightsAfter).toBe(8);
  });

  it('supports 1, 3, 7 and 30 night extensions with per-night overrides', () => {
    for (const nights of [1, 3, 7, 30]) {
      const rates = Array.from({ length: nights }, (_, i) =>
        i === 0 ? RENT_PER_NIGHT * 2 : RENT_PER_NIGHT,
      );
      const quote = computeExtensionQuote({ nightlyRatesVnd: rates, feeRate, existingNights: 7 });
      expect(quote.nights).toBe(nights);
      expect(quote.rentVnd).toBe(RENT_PER_NIGHT * (nights + 1));
      expect(quote.feeVnd).toBe(Math.round(quote.rentVnd * feeRate));
    }
  });
});

describe('stay extension — guest → host → payment', () => {
  it('quotes an extension read-only and leaves the booking untouched', async () => {
    const booking = await makeBooking();
    const before = await bookingRow(booking.id);
    const result = await quoteStayExtension(guest, booking.id, addDaysIso(booking.checkOut, 3));
    expect(result.available).toBe(true);
    expect(result.quote.nights).toBe(3);
    expect(result.quote.rentVnd).toBe(RENT_PER_NIGHT * 3);
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(d(before.check_out));
    expect(Number(after.nights)).toBe(Number(before.nights));
  });

  it('creates a pending_host request and notifies the host', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
      guestNote: 'Two extra nights please',
    });
    expect(created.extension.status).toBe('pending_host');
    expect(created.extension.nights).toBe(2);
    expect(created.extension.rentVnd).toBe(RENT_PER_NIGHT * 2);
    expect(created.extension.feeVnd).toBe(Math.round(RENT_PER_NIGHT * 2 * feeRate));

    const row = await extensionRow(created.extension.id);
    expect(d(row.old_check_out)).toBe(booking.checkOut);
    const dueAt = new Date(String(row.host_response_due_at)).getTime();
    const expectedDue = Date.now() + EXTENSION_HOST_RESPONSE_HOURS * 3_600_000;
    expect(Math.abs(dueAt - expectedDue)).toBeLessThan(60_000);

    const notif = await dbQuery(
      `SELECT kind FROM booking_notifications WHERE dedupe_key = $1`,
      [`extension_requested_host:${created.extension.id}`],
    );
    expect(notif.rows).toHaveLength(1);

    // Booking is still untouched: an extension only applies once it is confirmed.
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(booking.checkOut);
    expect(Number(after.nights)).toBe(booking.nights);
  });

  it('holds the room for 24h on host approval, then extends the booking after payment', async () => {
    const booking = await makeBooking();
    const nights = 3;
    const firstNight = booking.checkOut;

    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, nights),
    });
    const extensionId = created.extension.id;

    await decideStayExtensionAsHost(host, extensionId, { decision: 'approve' });
    let row = await extensionRow(extensionId);
    expect(row.status).toBe('awaiting_payment');
    const holdMs = new Date(String(row.hold_expires_at)).getTime() - Date.now();
    expect(holdMs).toBeGreaterThan((EXTENSION_HOLD_HOURS - 1) * 3_600_000);

    for (let i = 0; i < nights; i += 1) {
      const lock = await lockRow(booking.roomId, addDaysIso(firstNight, i));
      expect(lock?.held_units).toBe(1);
      expect(lock?.booked_units).toBe(0);
    }

    // Nothing is charged automatically: the host approval alone changes no money.
    const beforePay = await bookingRow(booking.id);
    expect(Number(beforePay.booking_fee_online_vnd)).toBe(
      Math.round(RENT_PER_NIGHT * booking.nights * feeRate),
    );

    await confirmStayExtensionQuote(guest, extensionId);
    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: extensionId,
    });
    expect(session.amountVnd).toBe(created.extension.feeVnd);
    const paid = await confirmSandboxTransaction(guest, session.id);
    expect(paid.extension?.outcome).toBe('confirmed');

    row = await extensionRow(extensionId);
    expect(row.status).toBe('confirmed');
    expect(row.settled_at).toBeTruthy();

    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(addDaysIso(booking.checkOut, nights));
    expect(Number(after.nights)).toBe(booking.nights + nights);
    // Rent added, fee added once, original amounts preserved.
    expect(Number(after.wholesale_total_vnd)).toBe(
      RENT_PER_NIGHT * booking.nights + RENT_PER_NIGHT * nights,
    );
    expect(Number(after.service_fee_vnd)).toBe(
      Math.round(RENT_PER_NIGHT * booking.nights * feeRate) + created.extension.feeVnd,
    );
    expect(Number(after.booking_fee_online_vnd)).toBe(Number(after.service_fee_vnd));

    for (let i = 0; i < nights; i += 1) {
      const lock = await lockRow(booking.roomId, addDaysIso(firstNight, i));
      expect(lock?.held_units).toBe(0);
      expect(lock?.booked_units).toBe(1);
    }

    const invoice = await dbQuery(
      `SELECT total_vnd FROM invoices WHERE booking_id = $1 AND invoice_type = 'extension_fee'`,
      [booking.id],
    );
    expect(invoice.rows).toHaveLength(1);
    expect(Number(invoice.rows[0]!.total_vnd)).toBe(created.extension.feeVnd);

    const ledger = await dbQuery(
      `SELECT amount_vnd FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'platform_revenue'`,
      [booking.id],
    );
    expect(ledger.rows.some((l) => Number(l.amount_vnd) === created.extension.feeVnd)).toBe(true);

    const notifs = await dbQuery<{ kind: string }>(
      `SELECT kind FROM booking_notifications WHERE booking_id = $1 AND kind LIKE 'extension_confirmed%'`,
      [booking.id],
    );
    expect(notifs.rows.map((n) => n.kind).sort()).toEqual([
      'extension_confirmed_guest',
      'extension_confirmed_host',
    ]);
  });

  it('is idempotent for duplicate webhooks', async () => {
    const booking = await makeBooking();
    const { extensionId, feeVnd } = await extendAndPay(booking, 1);
    const txRow = await dbQuery<{ id: string }>(
      `SELECT id FROM payment_transactions WHERE extension_request_id = $1`,
      [extensionId],
    );
    const txId = String(txRow.rows[0]!.id);

    const replay = await finalizeTransactionPaid({ transactionId: txId });
    expect(replay.alreadyPaid).toBe(true);

    const after = await bookingRow(booking.id);
    expect(Number(after.nights)).toBe(booking.nights + 1);
    expect(Number(after.booking_fee_online_vnd)).toBe(
      Math.round(RENT_PER_NIGHT * booking.nights * feeRate) + feeVnd,
    );
    const locks = await dbQuery(
      `SELECT booked_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date`,
      [booking.roomId, booking.checkOut],
    );
    expect(Number(locks.rows[0]!.booked_units)).toBe(1);
  });

  it('allows several extensions on the same booking and accumulates the totals', async () => {
    const booking = await makeBooking();
    const first = await extendAndPay(booking, 3);
    const second = await extendAndPay(
      { ...booking, checkOut: first.newCheckOut, nights: booking.nights + 3 },
      7,
    );

    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(second.newCheckOut);
    expect(Number(after.nights)).toBe(booking.nights + 3 + 7);
    expect(Number(after.wholesale_total_vnd)).toBe(
      RENT_PER_NIGHT * booking.nights + RENT_PER_NIGHT * 10,
    );
    expect(Number(after.service_fee_vnd)).toBe(
      Math.round(RENT_PER_NIGHT * booking.nights * feeRate) +
        Math.round(RENT_PER_NIGHT * 3 * feeRate) +
        Math.round(RENT_PER_NIGHT * 7 * feeRate),
    );
  });
});

describe('stay extension — inventory & concurrency', () => {
  it('refuses an extension when the next guest already booked those nights', async () => {
    const booking = await makeBooking();
    const taken = addDaysIso(booking.checkOut, 2);
    await dbQuery(
      `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units, held_units)
       VALUES ($1,$2,$3::date,1,0,0)
       ON CONFLICT (room_id, stay_date) DO UPDATE SET booked_units = 1`,
      [crypto.randomUUID(), booking.roomId, taken],
    );

    const quote = await quoteStayExtension(guest, booking.id, addDaysIso(booking.checkOut, 4));
    expect(quote.available).toBe(false);
    expect(quote.unavailableDates).toContain(taken);

    await expect(
      createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 4) }),
    ).rejects.toThrow(/already taken/i);
  });

  it('rejects the second of two competing requests for the same room', async () => {
    const bookingA = await makeBooking();
    const bookingB = await makeBooking({
      guestId: otherGuest.id,
      roomId: bookingA.roomId,
      packageId: bookingA.packageId,
    });
    const checkOut = addDaysIso(bookingA.checkOut, 2);

    // Both requests are created while the room is still free (no hold yet).
    const a = await createStayExtensionRequest(guest, bookingA.id, { acceptedPolicy: true, requestedCheckOut: checkOut });
    const b = await createStayExtensionRequest(otherGuest, bookingB.id, { acceptedPolicy: true, requestedCheckOut: checkOut });

    await decideStayExtensionAsHost(host, a.extension.id, { decision: 'approve' });
    const second = await decideStayExtensionAsHost(host, b.extension.id, { decision: 'approve' });

    expect(second.extension.status).toBe('rejected');
    expect(second.unavailableDates?.length).toBe(1);
    const rowB = await extensionRow(b.extension.id);
    expect(rowB.cancelled_reason).toBe('no_availability');

    // Only the winner holds inventory.
    const lock = await lockRow(bookingA.roomId, bookingA.checkOut);
    expect(lock?.held_units).toBe(1);

    // And the loser cannot pay for it.
    await expect(
      createGatewayCheckoutSession(otherGuest, {
        purpose: 'stay_extension_fee',
        provider: 'vietqr',
        extensionRequestId: b.extension.id,
      }),
    ).rejects.toThrow(/waiting for payment/i);
  });

  it('releases the hold when the guest cancels, and allows a fresh request', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });
    await decideStayExtensionAsHost(host, created.extension.id, { decision: 'approve' });
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(1);

    await cancelStayExtension(guest, created.extension.id, 'guest_cancelled');
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(0);

    const again = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 3),
    });
    expect(again.extension.status).toBe('pending_host');
  });
});

describe('stay extension — rejections, expiry and unpaid requests', () => {
  it('leaves the booking untouched when the host declines', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });
    const result = await decideStayExtensionAsHost(host, created.extension.id, {
      decision: 'reject',
      hostNote: 'Already booked',
    });
    expect(result.extension.status).toBe('rejected');
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(booking.checkOut);
    expect(Number(after.nights)).toBe(booking.nights);
  });

  it('expires a request the host never answered', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });
    await dbQuery(
      `UPDATE stay_extension_requests SET host_response_due_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [created.extension.id],
    );
    const sweep = await expireStaleStayExtensions();
    expect(sweep.expiredUnanswered).toBeGreaterThanOrEqual(1);
    const row = await extensionRow(created.extension.id);
    expect(row.status).toBe('expired');
    expect(row.cancelled_reason).toBe('host_unresponsive');
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(booking.checkOut);
  });

  it('expires an unpaid request, frees the hold and queues a refund for a late payment', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });
    await decideStayExtensionAsHost(host, created.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, created.extension.id);

    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: created.extension.id,
    });

    // Hold runs out before the money arrives.
    await dbQuery(
      `UPDATE stay_extension_requests SET hold_expires_at = NOW() - INTERVAL '3 hours' WHERE id = $1`,
      [created.extension.id],
    );
    const sweep = await expireStaleStayExtensions();
    expect(sweep.expiredUnpaid).toBeGreaterThanOrEqual(1);
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(0);
    expect((await extensionRow(created.extension.id)).status).toBe('expired');

    const paid = await confirmSandboxTransaction(guest, session.id);
    expect(paid.extension?.outcome).toBe('refund_required');
    expect(paid.extension?.refundRequestId).toBeTruthy();

    const row = await extensionRow(created.extension.id);
    expect(row.refund_required).toBe(true);
    const refund = await dbQuery(
      `SELECT amount_vnd, status FROM refund_requests WHERE id = $1`,
      [paid.extension?.refundRequestId],
    );
    expect(Number(refund.rows[0]!.amount_vnd)).toBe(created.extension.feeVnd);
    expect(refund.rows[0]!.status).toBe('requested');

    // No silent extension: the booking keeps its original dates.
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(booking.checkOut);
    expect(Number(after.nights)).toBe(booking.nights);

    // The exception is visible in Admin Operations.
    const ops = await getAdminOperationsData(adminActor);
    const item = ops.items.find((i) => i.extensionId === created.extension.id);
    expect(item?.kind).toBe('extension_refund_required');
    expect(item?.severity).toBe('urgent');
  });

  it('keeps the request payable when the payment fails, and never charges twice', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 1),
    });
    await decideStayExtensionAsHost(host, created.extension.id, { decision: 'approve' });
    await confirmStayExtensionQuote(guest, created.extension.id);

    const session = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: created.extension.id,
    });
    await dbQuery(`UPDATE payment_transactions SET status = 'failed' WHERE id = $1`, [session.id]);

    const row = await extensionRow(created.extension.id);
    expect(row.status).toBe('awaiting_payment');
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(1);

    // A retry creates a new session and settles exactly once.
    const retry = await createGatewayCheckoutSession(guest, {
      purpose: 'stay_extension_fee',
      provider: 'vietqr',
      extensionRequestId: created.extension.id,
    });
    await confirmSandboxTransaction(guest, retry.id);
    const after = await bookingRow(booking.id);
    expect(Number(after.nights)).toBe(booking.nights + 1);
    const invoices = await dbQuery(
      `SELECT id FROM invoices WHERE booking_id = $1 AND invoice_type = 'extension_fee'`,
      [booking.id],
    );
    expect(invoices.rows).toHaveLength(1);
  });

  it('requires the guest to confirm the price before a payment session exists', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 1),
    });
    await decideStayExtensionAsHost(host, created.extension.id, { decision: 'approve' });
    await expect(
      createGatewayCheckoutSession(guest, {
        purpose: 'stay_extension_fee',
        provider: 'vietqr',
        extensionRequestId: created.extension.id,
      }),
    ).rejects.toThrow(/confirm the final extension price/i);
  });
});

describe('stay extension — permissions & system sync', () => {
  it('only lets the booking owner and its host act', async () => {
    const booking = await makeBooking();
    await expect(
      quoteStayExtension(otherGuest, booking.id, addDaysIso(booking.checkOut, 1)),
    ).rejects.toThrow(/belongs to another member/i);

    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 1),
    });
    await expect(
      cancelStayExtension(otherGuest, created.extension.id, 'nope'),
    ).rejects.toThrow(/cannot cancel/i);
    await expect(
      decideStayExtensionAsHost(guest, created.extension.id, { decision: 'approve' }),
    ).rejects.toThrow(/Only the host/i);
  });

  it('moves check-out milestones to the new date and cancels the stale ones', async () => {
    const booking = await makeBooking();
    const { newCheckOut } = await extendAndPay(booking, 3);

    async function insertMilestone(key: string, kind: string, anchor: string) {
      const id = crypto.randomUUID();
      await dbQuery(
        `INSERT INTO booking_notifications (
           id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
           status, kind, dedupe_key, attempts, locale, scheduled_for, category, anchor_date, milestone_due_at
         ) VALUES ($1,$2,'guest','email',$3,'Check-out soon','{}'::jsonb,'pending',$4,$5,0,'en',
                   NOW() + INTERVAL '1 day','business',$6::date, NOW() + INTERVAL '1 day')`,
        [id, booking.id, guest.email, kind, key, anchor],
      );
      return id;
    }

    const staleId = await insertMilestone(
      `journey:checkout_24h:${booking.id}:${booking.checkOut}`,
      'checkout_24h',
      booking.checkOut,
    );
    await runJourneyNotifications({ bookingId: booking.id });
    const stale = await dbQuery<{ status: string }>(
      'SELECT status FROM booking_notifications WHERE id = $1',
      [staleId],
    );
    // The old check-out date is no longer a live milestone.
    expect(stale.rows[0]!.status).toBe('cancelled');

    // The new check-out date drives the milestone schedule: simulating the
    // reminder window 1 day before the NEW check-out produces the new key, while
    // the same instant against the OLD date would no longer match.
    const rules = await getMilestoneRules();
    const row = await dbQuery<Record<string, unknown>>(
      `SELECT b.id, b.booking_code, b.check_in, b.check_out, b.nights, b.status, b.booking_status,
              b.stay_status, b.guest_id, b.guest_checkin_confirmed_at, b.checkout_confirmed_at,
              b.no_show_reported_at, s.timezone
       FROM bookings b JOIN stays s ON s.id = b.stay_id WHERE b.id = $1`,
      [booking.id],
    );
    const at = new Date(`${addDaysIso(newCheckOut, -1)}T10:00:00Z`);
    const candidates = buildCandidates(
      row.rows[0] as Parameters<typeof buildCandidates>[0],
      rules,
      at,
    );
    const keys = candidates.map((c) => c.dedupeKey);
    expect(keys).toContain(`journey:checkout_24h:${booking.id}:${newCheckOut}`);
    expect(keys).not.toContain(`journey:checkout_24h:${booking.id}:${booking.checkOut}`);
  });

  it('shows the request to the host and to admin operations while it waits', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });

    const hostData = await getHostOperationsData(host);
    const hostItem = hostData.extensionRequests.find((e) => e.id === created.extension.id);
    expect(hostItem?.status).toBe('pending_host');
    expect(hostItem?.bookingCode).toBe(booking.code);
    expect(
      hostData.tasks.some((t) => t.bookingId === booking.id && t.type === 'extension_request'),
    ).toBe(true);

    // Admin only sees it once it is late (24h without a host decision).
    await dbQuery(
      `UPDATE stay_extension_requests SET created_at = NOW() - INTERVAL '30 hours' WHERE id = $1`,
      [created.extension.id],
    );
    const ops = await getAdminOperationsData(adminActor);
    const item = ops.items.find((i) => i.extensionId === created.extension.id);
    expect(item?.category).toBe('extension_issue');
    expect(item?.actions).toContain('cancel_extension');
  });

  it('lets an admin cancel a stuck request, release the hold and audit it', async () => {
    const booking = await makeBooking();
    const created = await createStayExtensionRequest(guest, booking.id, { acceptedPolicy: true, requestedCheckOut: addDaysIso(booking.checkOut, 2),
    });
    await decideStayExtensionAsHost(host, created.extension.id, { decision: 'approve' });
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(1);

    // Make the hold run out so it surfaces in Admin Operations.
    await dbQuery(
      `UPDATE stay_extension_requests SET created_at = NOW() - INTERVAL '30 hours',
              hold_expires_at = NOW() - INTERVAL '3 hours'
       WHERE id = $1`,
      [created.extension.id],
    );
    const ops = await getAdminOperationsData(adminActor);
    const item = ops.items.find((i) => i.extensionId === created.extension.id);
    expect(item?.kind).toBe('extension_pending');
    expect(item?.actions).toContain('cancel_extension');

    // The admin route gates this on 'bookings' + 'edit' — a view-only staffer cannot cancel.
    expect(canPerform(adminActor, 'bookings', 'edit')).toBe(true);
    const viewer = {
      ...adminActor,
      roleSlug: 'support_agent',
      permissions: {
        ...adminActor.permissions,
        bookings: { ...adminActor.permissions.bookings, actions: ['view'] },
      },
    } as typeof adminActor;
    expect(canPerform(viewer, 'bookings', 'edit')).toBe(false);

    const out = await cancelAdminOpsExtension(adminActor, item!.id, 'Host unreachable, guest rebooked.');
    expect(out.status).toBe('cancelled');

    const row = await extensionRow(created.extension.id);
    expect(row.status).toBe('cancelled');
    expect(row.cancelled_reason).toContain('Host unreachable');
    expect((await lockRow(booking.roomId, booking.checkOut))?.held_units).toBe(0);

    // The original booking is untouched and the audit trail records the admin.
    const after = await bookingRow(booking.id);
    expect(d(after.check_out)).toBe(booking.checkOut);
    const audit = await dbQuery(
      `SELECT actor_user_id, action, reason FROM admin_audit_logs
       WHERE entity_type = 'stay_extension_request' AND entity_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [created.extension.id],
    );
    expect(audit.rows[0]?.action).toBe('cancel_extension');
    expect(String(audit.rows[0]?.actor_user_id)).toBe(String(adminActor.user.id));
  });
});
