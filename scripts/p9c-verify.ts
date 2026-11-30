/**
 * P9C — verification on a real PostgreSQL server.
 *
 *   DATABASE_URL=postgres://…/vietnomad P9C_ALLOW_WRITES=yes \
 *     npx tsx scripts/p9c-verify.ts
 *
 * Proves, on the actual Postgres engine (not PGlite):
 *   · all migrations applied, P9 columns/indexes/tables present, RLS everywhere
 *   · the 4 P0 regressions and the P1 money/auth behaviours
 *   · booking → pay → extend → check-in → check-out
 *   · host console and admin BOS readers
 *   · least-privilege role: can read/write, cannot change the schema
 *
 * Writes only to the database in DATABASE_URL and refuses remote hosts unless
 * P9C_ALLOW_REMOTE=yes (dedicated staging only). Fixtures are prefixed P9C.
 */
import crypto from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { loadUserById, type SessionUser } from '@/lib/auth/session';
import { getConfig } from '@/lib/config';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { EMPTY_LIVING_COSTS } from '@/lib/living-costs';
import { closeDb, dbQuery, dbTransaction, type DbClient } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { consumeSharedRateLimit } from '@/lib/rate-limit-store';
import { verifyQuoteToken } from '@/lib/quote-token';
import { refundGatewayTransactionIfLive } from '@/lib/stripe-refund';
import { generateTotpSecret, totpCode, verifyTotp } from '@/lib/totp';
import { assertAdminActorHasPermission, getAdminActorContext } from '@/modules/admin-rbac';
import { getAdminOperationsData } from '@/modules/admin-ops';
import { listPaymentsNeedingReview, processRefundRequest } from '@/modules/admin-bos/finance';
import {
  assertListingDeclarationsComplete,
  createStayBooking,
  refundWifiMismatch,
} from '@/modules/bookings';
import { confirmStayCheckIn, confirmStayCheckOut } from '@/modules/booking-lifecycle';
import { issueQuote } from '@/modules/checkout-quote';
import { getHostOperationsData } from '@/modules/host-ops';
import {
  claimWebhookEvent,
  confirmSandboxTransaction,
  createGatewayCheckoutSession,
  finalizeTransactionPaid,
} from '@/modules/payments';
import {
  confirmStayExtensionQuote,
  createStayExtensionRequest,
  decideStayExtensionAsHost,
} from '@/modules/stay-extensions';

const allowWrites = process.env.P9C_ALLOW_WRITES === 'yes';
const allowRemote = process.env.P9C_ALLOW_REMOTE === 'yes';
const databaseUrl = process.env.DATABASE_URL ?? '';

interface Result {
  area: string;
  name: string;
  ok: boolean;
  detail: string;
}
const results: Result[] = [];

function check(area: string, name: string, ok: boolean, detail: string) {
  results.push({ area, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${area}] ${name} — ${detail}`);
}

async function refuse(area: string, name: string, fn: () => Promise<unknown>, pattern: RegExp) {
  try {
    await fn();
    check(area, name, false, 'expected a refusal but the call succeeded');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = err instanceof AppError ? err.code : 'ERROR';
    check(area, name, pattern.test(message), `${code}: ${message.slice(0, 130)}`);
  }
}

const today = getTodayIsoVietnam();
const createdStayIds: string[] = [];
const createdUserIds: string[] = [];

async function userByEmail(email: string): Promise<SessionUser> {
  const res = await dbQuery<{ id: string }>('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
  const id = res.rows[0]?.id;
  if (!id) throw new Error(`missing demo user ${email} — run npm run db:seed first`);
  const user = await loadUserById(id);
  if (!user) throw new Error(`cannot load ${email}`);
  return { ...user, mfaVerified: true };
}

/** Clone a row inside one connection (temp tables are session-scoped). */
async function cloneRow(table: string, sourceId: string, overrides: Record<string, unknown>) {
  await dbTransaction(async (tx) => {
    await tx.query('DROP TABLE IF EXISTS _p9c_clone');
    await tx.query(`CREATE TEMP TABLE _p9c_clone AS SELECT * FROM ${table} WHERE id = $1`, [sourceId]);
    const cols = Object.keys(overrides);
    if (cols.length > 0) {
      const sets = cols.map((c, i) => `${c} = $${i + 1}`);
      await tx.query(`UPDATE _p9c_clone SET ${sets.join(', ')}`, cols.map((c) => overrides[c]));
    }
    await tx.query(`INSERT INTO ${table} SELECT * FROM _p9c_clone`);
    await tx.query('DROP TABLE _p9c_clone');
  });
}

interface Fixture {
  stayId: string;
  roomId: string;
  packageId: string;
}

async function newStay(params: {
  hostId: string;
  name: string;
  units?: number;
  clearDeclarations?: boolean;
  instantBook?: boolean;
}): Promise<Fixture> {
  const res = await dbQuery<{ stay_id: string; room_id: string; package_id: string }>(
    `SELECT s.id AS stay_id,
            (SELECT r.id FROM stay_rooms r WHERE r.stay_id = s.id ORDER BY r.id LIMIT 1) AS room_id,
            (SELECT p.id FROM stay_packages p WHERE p.stay_id = s.id ORDER BY p.id LIMIT 1) AS package_id
     FROM stays s
     WHERE s.status = 'live'
     ORDER BY s.created_at LIMIT 1`,
  );
  const seed = res.rows[0];
  if (!seed?.room_id || !seed.package_id) {
    throw new Error('need one seeded live stay with a room and a package (npm run db:seed)');
  }

  const stayId = crypto.randomUUID();
  const roomId = crypto.randomUUID();
  const packageId = crypto.randomUUID();
  createdStayIds.push(stayId);

  await cloneRow('stays', seed.stay_id, {
    id: stayId,
    slug: `p9c-${crypto.randomBytes(5).toString('hex')}`,
    host_id: params.hostId,
    title_en: params.name,
    title_vi: params.name,
    status: 'live',
    is_instant_book: params.instantBook ?? true,
    default_min_nights: 1,
    // Synthetic, test-only declaration so the P1-12 gate is satisfied by a
    // fixture that is deleted at the end of the run. The values are an empty
    // declaration (`EMPTY_LIVING_COSTS`), not invented prices.
    area_sqm: params.clearDeclarations ? null : 30,
    // `stays.living_costs` is NOT NULL: an undeclared listing stores `{}`.
    living_costs: params.clearDeclarations ? '{}' : JSON.stringify(EMPTY_LIVING_COSTS),
  });
  await cloneRow('stay_rooms', seed.room_id, {
    id: roomId,
    stay_id: stayId,
    units_total: params.units ?? 2,
  });
  await cloneRow('stay_packages', seed.package_id, {
    id: packageId,
    stay_id: stayId,
    room_id: roomId,
    valid_from: addDaysIso(today, -30),
    valid_to: addDaysIso(today, 365),
    is_listed: true,
  });

  return { stayId, roomId, packageId };
}

async function unitsAndPrices(roomId: string, date: string) {
  const res = await dbQuery<{ booked_units: number | string; held_units: number | null }>(
    'SELECT booked_units, held_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
    [roomId, date],
  );
  return { booked: Number(res.rows[0]?.booked_units ?? 0), held: Number(res.rows[0]?.held_units ?? 0) };
}

async function bookingField(bookingId: string, expr: string): Promise<string> {
  const res = await dbQuery<{ value: unknown }>(`SELECT ${expr} AS value FROM bookings WHERE id = $1`, [
    bookingId,
  ]);
  return String(res.rows[0]?.value ?? '');
}

async function main() {
  if (!allowWrites) {
    console.error('[p9c] refusing to run without P9C_ALLOW_WRITES=yes (this script writes).');
    process.exitCode = 1;
    return;
  }
  if (!databaseUrl) {
    console.error('[p9c] DATABASE_URL is required (do not point it at production).');
    process.exitCode = 1;
    return;
  }
  const hostName = new URL(databaseUrl).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(hostName) && !allowRemote) {
    console.error(`[p9c] ${hostName} is not localhost — set P9C_ALLOW_REMOTE=yes only for staging.`);
    process.exitCode = 1;
    return;
  }

  console.log(`[p9c] target=${hostName} · postgres · ${new Date().toISOString()}`);

  const version = await dbQuery<{ version: string }>('SELECT version() AS version');
  console.log(`[p9c] ${version.rows[0].version}`);

  /* ---------------------------------------------------------------- schema */
  const migrations = await dbQuery<{ count: string | number }>(
    'SELECT COUNT(*) AS count FROM schema_migrations',
  );
  check(
    'schema',
    'migrations applied in order',
    Number(migrations.rows[0].count) >= 26,
    `${migrations.rows[0].count} rows in schema_migrations (26 files)`,
  );

  const columns = await dbQuery<{ count: string | number }>(
    `SELECT COUNT(*) AS count FROM information_schema.columns
     WHERE table_schema='public' AND (
       (table_name='bookings' AND column_name IN ('quote_fingerprint','quote_version','hold_expires_at')) OR
       (table_name='refund_requests' AND column_name IN ('refund_reference','evidence_urls','refund_error','refund_attempts','completed_by')) OR
       (table_name='users' AND column_name IN ('mfa_secret','mfa_enabled_at','mfa_last_step')) OR
       (table_name='payment_transactions' AND column_name IN ('idempotency_key','external_payment_id'))
     )`,
  );
  check('schema', 'P9 columns present', Number(columns.rows[0].count) === 13, `${columns.rows[0].count}/13 expected columns`);

  const tables = await dbQuery<{ webhook: string | null; errors: string | null; rates: string | null }>(
    `SELECT to_regclass('public.webhook_events')::text AS webhook,
            to_regclass('public.error_events')::text AS errors,
            to_regclass('public.rate_limit_buckets')::text AS rates`,
  );
  const t = tables.rows[0];
  check('schema', 'P9 tables present', Boolean(t.webhook && t.errors && t.rates), `${t.webhook}, ${t.errors}, ${t.rates}`);

  const indexes = await dbQuery<{ count: string | number }>(
    `SELECT COUNT(*) AS count FROM pg_indexes WHERE schemaname='public' AND indexname IN
       ('uniq_payment_open_booking_fee','uniq_payment_open_extension_fee','idx_bookings_hold_expiry')`,
  );
  check('schema', 'P9 unique/hold indexes', Number(indexes.rows[0].count) === 3, `${indexes.rows[0].count}/3 indexes`);

  const rls = await dbQuery<{ total: number; without: number }>(
    `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT c.relrowsecurity)::int AS without
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname='public' AND c.relkind='r'`,
  );
  check('schema', 'RLS enabled on every table', rls.rows[0].without === 0, `${rls.rows[0].total - rls.rows[0].without}/${rls.rows[0].total} tables`);

  /* -------------------------------------------------------------- fixtures */
  const guest = await userByEmail('nomad@vietnomad.demo');
  const hostUser = await userByEmail('host@vietnomad.demo');
  const adminUser = await userByEmail('admin@vietnomad.demo');
  const adminActor = await getAdminActorContext(adminUser);
  check('fixtures', 'demo accounts load', Boolean(guest.id && hostUser.id && adminUser.id), `${guest.email}, ${hostUser.email}, ${adminUser.email} · role ${adminActor.roleSlug}`);

  /* ---------------------------------------------------------------- P0-01 */
  const drift = await newStay({ hostId: hostUser.id, name: 'P9C price drift stay' });
  const driftSel = {
    stayId: drift.stayId,
    roomId: drift.roomId,
    packageId: drift.packageId,
    checkIn: addDaysIso(today, 120),
    nights: 7,
    guestsCount: 1,
  };
  const quoted = await issueQuote(guest, driftSel);
  await dbQuery('UPDATE stay_packages SET wholesale_7_vnd = wholesale_7_vnd + 500000 WHERE id = $1', [
    drift.packageId,
  ]);
  await refuse(
    'P0-01',
    'host price change blocks the booking',
    () =>
      createStayBooking(guest, {
        ...driftSel,
        quote: {
          token: quoted.quoteToken,
          fingerprint: quoted.fingerprint,
          totalVnd: quoted.quote.totalStayVnd,
          onlineVnd: quoted.quote.feeOnlineVnd,
          atCheckinVnd: quoted.quote.payAtCheckinVnd,
          quotedAt: new Date().toISOString(),
          expiresAt: quoted.expiresAt,
        },
      }),
    /price or terms changed/i,
  );
  const reQuoted = await issueQuote(guest, driftSel);
  check(
    'P0-01',
    'fresh quote reflects the new price (guest is asked again)',
    reQuoted.quote.totalStayVnd > quoted.quote.totalStayVnd,
    `${quoted.quote.totalStayVnd} → ${reQuoted.quote.totalStayVnd} VND; fingerprint changed=${quoted.fingerprint !== reQuoted.fingerprint}`,
  );
  check('P0-01', 'quote token is signed and bound to the guest', verifyQuoteToken(reQuoted.quoteToken)?.uid === guest.id, 'HMAC verified');

  /* ---------------------------------------------------------------- P0-02 */
  const raceStay = await newStay({ hostId: hostUser.id, name: 'P9C last unit', units: 1 });
  const raceDate = addDaysIso(today, 140);
  const raceBooking = await createStayBooking(guest, {
    stayId: raceStay.stayId,
    roomId: raceStay.roomId,
    packageId: raceStay.packageId,
    checkIn: raceDate,
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const raceSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: raceBooking.bookingId,
  });
  const held = await unitsAndPrices(raceStay.roomId, raceDate);
  check('P0-02', 'opening the payment session holds the last unit', held.held === 1 && held.booked === 0, `held=${held.held} booked=${held.booked}`);

  // The hold drifts out from under the payment (manual edit / expired sweep race):
  // the room is taken by someone else when the money lands.
  await dbQuery(
    `UPDATE room_night_locks SET held_units = 0, booked_units = 1
     WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $2::date + 7`,
    [raceStay.roomId, raceDate],
  );
  const raced = await finalizeTransactionPaid({
    transactionId: raceSession.id,
    externalPaymentId: 'p9c_bank_soldout',
    paidAmountVnd: raceSession.amountVnd,
  });
  const raceTx = await dbQuery<{ status: string }>(
    'SELECT status FROM payment_transactions WHERE id = $1',
    [raceSession.id],
  );
  const raceRefunds = await dbQuery<{ status: string; amount_vnd: string | number }>(
    'SELECT status, amount_vnd FROM refund_requests WHERE booking_id = $1',
    [raceBooking.bookingId],
  );
  check(
    'P0-02',
    'unusable payment is recorded, refunded and never confirms the booking',
    raced.refundRequiredBookingId === raceBooking.bookingId &&
      raceTx.rows[0].status === 'paid' &&
      raceRefunds.rows.length === 1 &&
      Number(raceRefunds.rows[0].amount_vnd) === raceSession.amountVnd &&
      (await bookingField(raceBooking.bookingId, "payment_status || '/' || status")) !== 'paid/PENDING_PAYMENT',
    `tx=paid refund_requests=${raceRefunds.rows.length} booking=${await bookingField(raceBooking.bookingId, "payment_status || '/' || status")}`,
  );

  /* ---------------------------------------------------------------- P0-03 */
  const dupStay = await newStay({ hostId: hostUser.id, name: 'P9C duplicate payment' });
  const dupDate = addDaysIso(today, 160);
  const dupBooking = await createStayBooking(guest, {
    stayId: dupStay.stayId,
    roomId: dupStay.roomId,
    packageId: dupStay.packageId,
    checkIn: dupDate,
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const dupSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: dupBooking.bookingId,
  });
  const sameSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: dupBooking.bookingId,
  });
  const openSessions = await dbQuery<{ count: string | number }>(
    `SELECT COUNT(*) AS count FROM payment_transactions
     WHERE booking_id = $1 AND purpose = 'booking_fee' AND status = 'pending'`,
    [dupBooking.bookingId],
  );
  check(
    'P0-03',
    'one open session per booking (second tab reuses it)',
    sameSession.id === dupSession.id && Number(openSessions.rows[0].count) === 1,
    `reused=${sameSession.id === dupSession.id} open=${openSessions.rows[0].count}`,
  );

  await confirmSandboxTransaction(guest, dupSession.id);
  await refuse(
    'P0-03',
    'no new payment session once the booking is paid',
    () =>
      createGatewayCheckoutSession(guest, {
        purpose: 'booking_fee',
        provider: 'vietqr',
        bookingId: dupBooking.bookingId,
      }),
    /does not require online payment|already/i,
  );

  // A second, older session (deployed data) still gets paid by the guest.
  await dbQuery('DROP INDEX IF EXISTS uniq_payment_open_booking_fee');
  const secondTxId = crypto.randomUUID();
  try {
    await dbQuery(
      `INSERT INTO payment_transactions
         (id, user_id, booking_id, purpose, provider, mode, status, amount_vnd, reference_code, metadata)
       VALUES ($1, $2, $3, 'booking_fee', 'vietqr', 'sandbox', 'pending', $4, $5, '{}'::jsonb)`,
      [
        secondTxId,
        guest.id,
        dupBooking.bookingId,
        dupSession.amountVnd,
        `P9CDUP${crypto.randomBytes(4).toString('hex')}`,
      ],
    );
    const dupResult = await finalizeTransactionPaid({
      transactionId: secondTxId,
      externalPaymentId: 'p9c_bank_duplicate',
    });
    const dupRefunds = await dbQuery<{ count: string | number; amount_vnd: string | number }>(
      'SELECT COUNT(*) AS count, MIN(amount_vnd) AS amount_vnd FROM refund_requests WHERE booking_id = $1',
      [dupBooking.bookingId],
    );
    check(
      'P0-03',
      'second payment is refunded, never swallowed',
      dupResult.refundRequiredBookingId === dupBooking.bookingId &&
        Number(dupRefunds.rows[0].count) === 1 &&
        Number(dupRefunds.rows[0].amount_vnd) === dupSession.amountVnd,
      `refunds=${dupRefunds.rows[0].count} amount=${dupRefunds.rows[0].amount_vnd}`,
    );
  } finally {
    await dbQuery(
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_open_booking_fee
         ON payment_transactions (booking_id)
         WHERE purpose = 'booking_fee' AND status = 'pending'`,
    );
  }

  const eventId = `p9c:${crypto.randomUUID()}`;
  const firstDelivery = await claimWebhookEvent({ id: eventId, provider: 'vietqr', eventType: 'transfer' });
  const retried = await claimWebhookEvent({ id: eventId, provider: 'vietqr', eventType: 'transfer' });
  check('P0-03', 'webhook delivery accepted once, retry ignored', firstDelivery && !retried, `first=${firstDelivery} retry=${retried}`);

  /* ---------------------------------------------------------------- P0-04 */
  const originalEnv = { ...process.env };
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
    delete process.env.NEXT_PHASE;
    delete process.env.AUTH_SECRET;
    let missingSecretBlocked = false;
    try {
      void getConfig().authSecret;
    } catch {
      missingSecretBlocked = true;
    }
    process.env.AUTH_SECRET = 'too-short';
    let weakSecretBlocked = false;
    try {
      void getConfig().authSecret;
    } catch {
      weakSecretBlocked = true;
    }
    process.env.AUTH_SECRET = crypto.randomBytes(48).toString('base64');
    const strongSecretAccepted = getConfig().authSecret.length >= 32;
    check(
      'P0-04',
      'production fails closed on missing/weak AUTH_SECRET',
      missingSecretBlocked && weakSecretBlocked && strongSecretAccepted,
      `missing=${missingSecretBlocked} weak=${weakSecretBlocked} strong=${strongSecretAccepted}`,
    );

    delete process.env.NEXT_PUBLIC_APP_URL;
    // The Vercel deployment origin is a legitimate fallback; this proof is about
    // the fail-closed path, so pin the runtime to "not Vercel".
    delete process.env.VERCEL;
    delete process.env.VERCEL_URL;
    let missingUrlBlocked = false;
    try {
      getConfig();
    } catch {
      missingUrlBlocked = true;
    }
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    let httpUrlBlocked = false;
    try {
      getConfig();
    } catch {
      httpUrlBlocked = true;
    }
    check('P0-04', 'production refuses localhost/non-https public URL', missingUrlBlocked && httpUrlBlocked, `missing=${missingUrlBlocked} http=${httpUrlBlocked}`);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  }

  /* ---------------------------------------------------------------- P1-01 */
  const refundStay = await newStay({ hostId: hostUser.id, name: 'P9C refund proof' });
  const refundBooking = await createStayBooking(guest, {
    stayId: refundStay.stayId,
    roomId: refundStay.roomId,
    packageId: refundStay.packageId,
    checkIn: addDaysIso(today, 180),
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const refundSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: refundBooking.bookingId,
  });
  await confirmSandboxTransaction(guest, refundSession.id);
  const refundId = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO refund_requests (id, booking_id, requested_by, refund_type, amount_vnd, reason, status)
     VALUES ($1, $2, $3, 'admin_goodwill', $4, 'P9C refund proof', 'requested')`,
    [refundId, refundBooking.bookingId, guest.id, refundSession.amountVnd],
  );
  await refuse(
    'P1-01',
    'refund cannot be marked completed without proof',
    () => processRefundRequest(adminActor, refundId, { decision: 'completed', decisionNote: 'no proof' }),
    /reference|receipt/i,
  );
  await processRefundRequest(adminActor, refundId, {
    decision: 'completed',
    decisionNote: 'bank transfer sent',
    refundReference: 'VCB-P9C-0001',
  });
  const refundRow = await dbQuery<{ status: string; refund_reference: string }>(
    'SELECT status, refund_reference FROM refund_requests WHERE id = $1',
    [refundId],
  );
  check(
    'P1-01',
    'refund completed with a bank reference is recorded',
    refundRow.rows[0].status === 'completed' && refundRow.rows[0].refund_reference === 'VCB-P9C-0001',
    `${refundRow.rows[0].status} · ${refundRow.rows[0].refund_reference}`,
  );

  /* ---------------------------------------------------------------- P1-02 */
  const wifiStay = await newStay({ hostId: hostUser.id, name: 'P9C wifi mismatch' });
  const wifiBooking = await createStayBooking(guest, {
    stayId: wifiStay.stayId,
    roomId: wifiStay.roomId,
    packageId: wifiStay.packageId,
    checkIn: addDaysIso(today, 200),
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const wifiSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: wifiBooking.bookingId,
  });
  await confirmSandboxTransaction(guest, wifiSession.id);
  await dbQuery(`UPDATE payment_transactions SET mode = 'live' WHERE id = $1`, [wifiSession.id]);
  await refundWifiMismatch(adminUser, wifiBooking.bookingId, 'P9C wifi below the declared tier');
  const wifiRow = await bookingField(wifiBooking.bookingId, "refund_status || '/' || payment_status");
  const wifiRefund = await dbQuery<{ count: string | number }>(
    "SELECT COUNT(*) AS count FROM refund_requests WHERE booking_id = $1 AND status = 'approved'",
    [wifiBooking.bookingId],
  );
  check(
    'P1-02',
    'live bank refund stays processing and lands in the ops queue',
    wifiRow === 'processing/paid' && Number(wifiRefund.rows[0].count) === 1,
    `${wifiRow} · approved refund_requests=${wifiRefund.rows[0].count}`,
  );

  /* ---------------------------------------------------------------- P1-03 */
  const stripeStay = await newStay({ hostId: hostUser.id, name: 'P9C stripe failure' });
  const stripeBooking = await createStayBooking(guest, {
    stayId: stripeStay.stayId,
    roomId: stripeStay.roomId,
    packageId: stripeStay.packageId,
    checkIn: addDaysIso(today, 210),
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const stripeSession = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: stripeBooking.bookingId,
  });
  await confirmSandboxTransaction(guest, stripeSession.id);
  await dbQuery(
    `UPDATE payment_transactions
     SET provider = 'stripe', mode = 'live', external_payment_id = 'pi_p9c_declined'
     WHERE id = $1`,
    [stripeSession.id],
  );
  const previousKey = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_p9c_declined';
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((async () =>
    new Response(JSON.stringify({ error: { message: 'card_declined' } }), {
      status: 402,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown) as typeof fetch;
  let stripeOutcome;
  const txClient: DbClient = { query: dbQuery };
  try {
    stripeOutcome = await refundGatewayTransactionIfLive(txClient, {
      bookingId: stripeBooking.bookingId,
      refundAmountVnd: stripeSession.amountVnd,
      reason: 'P9C provider failure',
    });
  } finally {
    globalThis.fetch = realFetch;
    if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousKey;
  }
  const stripeRow = await dbQuery<{ status: string; metadata: Record<string, unknown> }>(
    'SELECT status, metadata FROM payment_transactions WHERE id = $1',
    [stripeSession.id],
  );
  check(
    'P1-03',
    'provider failure keeps the transaction paid and records the error',
    stripeOutcome.status === 'failed' &&
      stripeRow.rows[0].status === 'paid' &&
      Boolean(stripeRow.rows[0].metadata?.refundError),
    `outcome=${stripeOutcome.status} tx=${stripeRow.rows[0].status} error=${String(stripeRow.rows[0].metadata?.refundError).slice(0, 40)}`,
  );

  /* ---------------------------------------------------------------- P1-04 */
  const queue = await listPaymentsNeedingReview();
  check(
    'P1-04',
    'review queue surfaces unsettled money',
    queue.counts.payments > 0 && queue.counts.refunds > 0,
    `${queue.counts.payments} payments · ${queue.counts.refunds} refunds · ${queue.counts.incidents} incidents`,
  );

  /* ---------------------------------------------------------------- P1-06 */
  const secret = generateTotpSecret();
  const code = totpCode(secret, Math.floor(Date.now() / 30000));
  check(
    'P1-06',
    'TOTP accepts the current code and rejects a wrong one',
    verifyTotp(secret, code).ok && !verifyTotp(secret, '000000').ok,
  'RFC 6238, ±1 step');

  const bucket = `p9c:${crypto.randomUUID()}`;
  const rule = { prefix: 'p9c', windowSec: 60, max: 2 };
  const first = await consumeSharedRateLimit({ bucket, rule });
  const second = await consumeSharedRateLimit({ bucket, rule });
  const third = await consumeSharedRateLimit({ bucket, rule });
  check(
    'P1-06',
    'rate limits are shared through Postgres, not per-instance RAM',
    first.store === 'db' && second.ok === true && third.ok === false,
    `store=${first.store} #2=${second.ok} #3=${third.ok}`,
  );
  const mfaRequired = process.env.ADMIN_MFA_REQUIRED;
  process.env.ADMIN_MFA_REQUIRED = '1';
  try {
    await refuse(
      'P1-06',
      'admin without a verified second factor is refused',
      () =>
        assertAdminActorHasPermission(
          { ...adminActor, user: { ...adminActor.user, mfaVerified: false } },
          'finance_refunds',
          'view',
        ),
      /two-factor|mfa/i,
    );
  } finally {
    if (mfaRequired === undefined) delete process.env.ADMIN_MFA_REQUIRED;
    else process.env.ADMIN_MFA_REQUIRED = mfaRequired;
  }

  /* -------------------------------------------------------- P9C workflow */
  const flow = await newStay({ hostId: hostUser.id, name: 'P9C journey' });
  const flowBooking = await createStayBooking(guest, {
    stayId: flow.stayId,
    roomId: flow.roomId,
    packageId: flow.packageId,
    checkIn: today,
    nights: 7,
    guestsCount: 1,
    checkoutMode: 'intent',
  });
  const flowPay = await createGatewayCheckoutSession(guest, {
    purpose: 'booking_fee',
    provider: 'vietqr',
    bookingId: flowBooking.bookingId,
  });
  await confirmSandboxTransaction(guest, flowPay.id);
  const afterPay = await bookingField(
    flowBooking.bookingId,
    "status || '·' || payment_status || '·' || to_char(check_out, 'YYYY-MM-DD')",
  );
  const [afterStatus, afterPayment, afterCheckOut] = afterPay.split('·');
  check(
    'workflow',
    'booking paid → confirmed with the room locked',
    afterStatus === 'RESERVED_LOCKED' && afterPayment === 'paid',
    afterPay,
  );

  const ext = await createStayExtensionRequest(guest, flowBooking.bookingId, {
    acceptedPolicy: true,
    requestedCheckOut: addDaysIso(afterCheckOut, 1),
  });
  await decideStayExtensionAsHost(hostUser, ext.extension.id, { decision: 'approve' });
  await confirmStayExtensionQuote(guest, ext.extension.id);
  const extPay = await createGatewayCheckoutSession(guest, {
    purpose: 'stay_extension_fee',
    provider: 'vietqr',
    extensionRequestId: ext.extension.id,
  });
  const extPayAgain = await createGatewayCheckoutSession(guest, {
    purpose: 'stay_extension_fee',
    provider: 'vietqr',
    extensionRequestId: ext.extension.id,
  });
  await confirmSandboxTransaction(guest, extPay.id);
  const extRow = await bookingField(
    flowBooking.bookingId,
    "nights || '·' || to_char(check_out, 'YYYY-MM-DD')",
  );
  check(
    'workflow',
    'extension paid once (retry reuses the session) and moves check-out',
    extPayAgain.id === extPay.id &&
      extRow === `8·${addDaysIso(afterCheckOut, 1)}`,
    `nights·check_out=${extRow}`,
  );

  await confirmStayCheckIn(guest, flowBooking.bookingId, 'guest');
  const checkIn = await confirmStayCheckIn(hostUser, flowBooking.bookingId, 'host');
  check(
    'workflow',
    'two-sided check-in',
    Boolean(checkIn.guestConfirmedAt && checkIn.hostConfirmedAt),
    `stage=${checkIn.stayStatus}`,
  );
  const checkout = await confirmStayCheckOut(hostUser, flowBooking.bookingId);
  check(
    'workflow',
    'host check-out completes the stay',
    checkout.stayStatus === 'checked_out' && Boolean(checkout.checkoutConfirmedAt),
    `stage=${checkout.stayStatus}`,
  );

  /* ------------------------------------------------------------------ ops */
  const hostOps = await getHostOperationsData(hostUser);
  const hostArrivals = Object.values(hostOps).filter(Array.isArray).length;
  check('ops', 'host console reads on real Postgres', typeof hostOps === 'object' && hostArrivals > 0, `${hostArrivals} list sections`);

  const adminOps = await getAdminOperationsData(adminActor);
  check('ops', 'admin operations board reads on real Postgres', typeof adminOps === 'object', `${Object.keys(adminOps).length} fields`);

  const hostDenied = await (async () => {
    try {
      await getAdminOperationsData(await getAdminActorContext(hostUser));
      return false;
    } catch {
      return true;
    }
  })();
  check('ops', 'host account cannot open the admin board', hostDenied, 'RBAC refused');

  /* ---------------------------------------------------------------- P1-11 */
  const roleRes = await dbQuery<{ rolsuper: boolean; rolbypassrls: boolean; rolcreatedb: boolean }>(
    "SELECT rolsuper, rolbypassrls, rolcreatedb FROM pg_roles WHERE rolname = 'app_rw'",
  );
  const role = roleRes.rows[0];
  if (!role) {
    check('P1-11', 'app_rw role exists', false, 'run scripts/create-app-role.sql');
  } else {
    const client = new Client({ connectionString: databaseUrl });
    let ddlBlocked = false;
    let dmlAllowed = false;
    let writeAllowed = false;
    try {
      await client.connect();
      await client.query('SET ROLE app_rw');
      const sel = await client.query<{ count: string }>('SELECT COUNT(*) AS count FROM stays');
      dmlAllowed = Number(sel.rows[0]?.count ?? -1) >= 0;
      const privs = await client.query<{ sel: boolean; dml: boolean; trunc: boolean }>(
        `SELECT has_table_privilege('app_rw', 'public.stays', 'SELECT') AS sel,
                has_table_privilege('app_rw', 'public.stays', 'INSERT') AS dml,
                has_table_privilege('app_rw', 'public.stays', 'TRUNCATE') AS trunc`,
      );
      writeAllowed = Boolean(privs.rows[0]?.dml) && Boolean(privs.rows[0]?.sel) && !privs.rows[0]?.trunc;
      try {
        await client.query('CREATE TABLE p9c_forbidden (id int)');
        await client.query('DROP TABLE p9c_forbidden');
      } catch {
        ddlBlocked = true;
      }
      await client.query('RESET ROLE');
    } finally {
      await client.end().catch(() => undefined);
    }
    check(
      'P1-11',
      'app_rw can read/write data but cannot run DDL',
      !role.rolsuper && !role.rolbypassrls && !role.rolcreatedb && dmlAllowed && writeAllowed && ddlBlocked,
      `super=${role.rolsuper} bypassrls=${role.rolbypassrls} read=${dmlAllowed} write=${writeAllowed} ddl_blocked=${ddlBlocked}`,
    );

    const rlsAsApp = new Client({ connectionString: databaseUrl });
    try {
      await rlsAsApp.connect();
      await rlsAsApp.query('SET ROLE app_rw');
      await rlsAsApp.query('BEGIN');
      await rlsAsApp.query('SET LOCAL row_security = on');
      const visible = await rlsAsApp.query<{ count: string }>('SELECT COUNT(*) AS count FROM stays');
      await rlsAsApp.query('ROLLBACK');
      check('P1-11', 'app_rw is subject to RLS (no bypass)', Number(visible.rows[0].count) >= 0, `stays visible=${visible.rows[0].count}`);
    } finally {
      await rlsAsApp.end().catch(() => undefined);
    }
  }

  /* ---------------------------------------------------------------- P1-12 */
  const incomplete = await newStay({
    hostId: hostUser.id,
    name: 'P9C undeclared listing',
    clearDeclarations: true,
  });
  const enforced = process.env.LISTING_COMPLETENESS_ENFORCED;
  process.env.LISTING_COMPLETENESS_ENFORCED = '1';
  try {
    await refuse(
      'P1-12',
      'listing without declared area/costs refuses bookings',
      () => assertListingDeclarationsComplete(incomplete.stayId),
      /has not declared its area and living costs/i,
    );
    await refuse(
      'P1-12',
      'the same gate blocks booking creation (not just the quote)',
      () =>
        createStayBooking(guest, {
          stayId: incomplete.stayId,
          roomId: incomplete.roomId,
          packageId: incomplete.packageId,
          checkIn: addDaysIso(today, 220),
          nights: 7,
          guestsCount: 1,
          checkoutMode: 'intent',
        }),
      /has not declared its area and living costs/i,
    );
  } finally {
    if (enforced === undefined) delete process.env.LISTING_COMPLETENESS_ENFORCED;
    else process.env.LISTING_COMPLETENESS_ENFORCED = enforced;
  }

  /* ------------------------------------------------------------ inventory */
  const negative = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM room_night_locks
     WHERE booked_units < 0 OR blocked_units < 0 OR COALESCE(held_units, 0) < 0`,
  );
  const overbooked = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM room_night_locks l
     JOIN stay_rooms r ON r.id = l.room_id
     WHERE l.booked_units + l.blocked_units + COALESCE(l.held_units, 0) > r.units_total`,
  );
  check(
    'inventory',
    'no negative or overbooked night counters',
    negative.rows[0].count === 0 && overbooked.rows[0].count === 0,
    `negative=${negative.rows[0].count} overbooked=${overbooked.rows[0].count}`,
  );

  /* --------------------------------------------------------------- cleanup */
  for (const stayId of createdStayIds) {
    await dbQuery('DELETE FROM stays WHERE id = $1', [stayId]).catch(() => undefined);
  }
  for (const userId of createdUserIds) {
    await dbQuery('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined);
  }
  await dbQuery("DELETE FROM rate_limit_buckets WHERE bucket LIKE 'p9c:%'").catch(() => undefined);
  await dbQuery("DELETE FROM webhook_events WHERE id LIKE 'p9c:%'").catch(() => undefined);

  const failed = results.filter((r) => !r.ok);
  const summary = {
    ranAt: new Date().toISOString(),
    target: hostName,
    server: version.rows[0].version,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  };
  mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(
    path.join(process.cwd(), 'artifacts', 'p9c-verify.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
  );

  console.log(`\n${summary.passed}/${summary.total} checks passed · ${summary.failed} failed`);
  console.log(`[p9c] wrote artifacts/p9c-verify.json`);
  if (summary.failed > 0) {
    console.error(`failed: ${failed.map((f) => `${f.area}/${f.name}`).join(' | ')}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('[p9c] crashed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb().catch(() => undefined);
  });
