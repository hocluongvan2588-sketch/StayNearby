/**
 * Production preflight (P6 §5) — read-only health/readiness check.
 *
 *   npx tsx scripts/preflight-check.ts                # local: demo data allowed
 *   NODE_ENV=production npx tsx scripts/preflight-check.ts --target=production
 *
 * Exit code 1 when any FAIL is printed, so it can gate a deploy.
 * It never writes to the database and never prints PII (only counts/samples of
 * demo markers, which are seed values, not real users).
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { getConfig } from '@/lib/config';
import { dbQuery, closeDb, parseDatabaseUrl } from '@/lib/db';

type Level = 'PASS' | 'WARN' | 'FAIL';
interface Check {
  name: string;
  level: Level;
  detail: string;
}

const results: Check[] = [];
const flag = (name: string) => process.argv.includes(name);
const target = (process.argv.find((a) => a.startsWith('--target=')) ?? '--target=local').split('=')[1];
const isProdTarget = target !== 'local' || process.env.NODE_ENV === 'production';

function add(name: string, level: Level, detail: string) {
  results.push({ name, level, detail });
}

function checkEnv() {
  const cfg = getConfig();
  const missing: string[] = [];
  if (!cfg.databaseUrl) missing.push('DATABASE_URL');
  if (!process.env.AUTH_SECRET || cfg.authSecret.includes('dev-secret')) missing.push('AUTH_SECRET');
  else if (cfg.authSecret.length < 32) missing.push('AUTH_SECRET (min 32 chars)');
  if (!cfg.cronSecret) missing.push('CRON_SECRET');
  if (!cfg.appBaseUrl.startsWith('https://') && isProdTarget) missing.push('NEXT_PUBLIC_APP_URL (https)');

  if (missing.length === 0) {
    add('secrets: required variables', 'PASS', 'DATABASE_URL, AUTH_SECRET, CRON_SECRET, APP_URL present');
  } else {
    add(
      'secrets: required variables',
      isProdTarget ? 'FAIL' : 'WARN',
      `missing/insecure: ${missing.join(', ')}`,
    );
  }

  if (cfg.databaseUrl) {
    try {
      parseDatabaseUrl(cfg.databaseUrl);
    } catch (err) {
      add(
        'db: connection string',
        'FAIL',
        err instanceof Error ? err.message : 'DATABASE_URL could not be parsed',
      );
    }
  }

  const optional: string[] = [];
  if (!cfg.resendApiKey) optional.push('RESEND_API_KEY (emails log to DB only)');
  if (!cfg.stripeSecretKey) optional.push('STRIPE_SECRET_KEY (card payments stay in sandbox)');
  if (!cfg.stripeWebhookSecret) optional.push('STRIPE_WEBHOOK_SECRET (card webhook disabled)');
  if (!cfg.vietqrWebhookToken) optional.push('VIETQR_WEBHOOK_TOKEN (bank webhook disabled)');
  if (!cfg.vietqrAccountNo) optional.push('VIETQR_ACCOUNT_NO (no bank QR)');
  add(
    'secrets: provider keys',
    optional.length === 0 ? 'PASS' : 'WARN',
    optional.length === 0 ? 'all provider keys configured' : optional.join(' · '),
  );

  const gateway = cfg.stripeSecretKey || cfg.vietqrWebhookToken;
  add(
    'payments: gateway mode',
    gateway ? 'PASS' : 'WARN',
    gateway ? 'live-capable gateway configured' : 'sandbox mode only — production payments not live',
  );

  // A hosting-fallback origin keeps the site up but is never the canonical URL
  // we want in sitemaps, Stripe returns or OAuth callbacks — FAIL in production
  // so a forgotten variable cannot hide behind a working-looking deploy.
  add(
    'secrets: public app URL',
    cfg.appBaseUrlSource === 'env' ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN',
    cfg.appBaseUrlSource === 'env'
      ? `NEXT_PUBLIC_APP_URL=${cfg.appBaseUrl}`
      : `NEXT_PUBLIC_APP_URL is not set — running on the ${
          cfg.appBaseUrlSource === 'hosting-fallback'
            ? `deployment origin "${cfg.appBaseUrl}"`
            : 'localhost default'
        }; canonical links, sitemap, payment returns and OAuth callbacks all use it`,
  );

  // Pre-launch a hosting URL is the expected origin; the only thing that must
  // never happen is indexing it. WARN (not FAIL) so the gate still passes.
  add(
    'seo: indexing',
    cfg.siteIndexable ? 'PASS' : 'WARN',
    cfg.siteIndexable
      ? `indexable at ${cfg.appBaseUrl}`
      : `noindex — preview mode at ${cfg.appBaseUrl} (set NEXT_PUBLIC_SITE_ENV=live after launch)`,
  );
}

async function checkMigrations() {
  const files = readdirSync(path.join(process.cwd(), 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const applied = await dbQuery<{ filename: string }>('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(applied.rows.map((r) => r.filename));
  const pending = files.filter((f) => !appliedSet.has(f));
  add(
    'db: migrations applied',
    pending.length === 0 ? 'PASS' : 'FAIL',
    pending.length === 0 ? `${files.length} migrations applied` : `pending: ${pending.join(', ')}`,
  );
}

async function checkRls() {
  const res = await dbQuery<{ total: number; without: number }>(
    `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT c.relrowsecurity)::int AS without
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'`,
  );
  const { total, without } = res.rows[0] ?? { total: 0, without: 0 };
  add(
    'db: row level security',
    without === 0 ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN',
    `${total - without}/${total} tables protected (RLS enabled)`,
  );

  const role = await dbQuery<{
    current_user: string;
    superuser: boolean;
    bypassrls: boolean;
    createdb: boolean;
    createrole: boolean;
  }>(
    `SELECT current_user, r.rolsuper AS superuser, r.rolbypassrls AS bypassrls,
            r.rolcreatedb AS createdb, r.rolcreaterole AS createrole
     FROM pg_roles r WHERE r.rolname = current_user`,
  );
  const row = role.rows[0];
  // BYPASSRLS is *expected* for the backend role: the app is the only DB client
  // and enforces authorization itself, while the zero-policy RLS blocks
  // Supabase's anon/authenticated API. Superuser / CREATEDB / CREATEROLE are not.
  const tooPowerful = Boolean(row && (row.superuser || row.createdb || row.createrole));
  add(
    'db: application role',
    tooPowerful ? (isProdTarget ? 'FAIL' : 'WARN') : 'PASS',
    row
      ? `${row.current_user} (superuser=${row.superuser}, createdb=${row.createdb}, ` +
        `createrole=${row.createrole}, bypassrls=${row.bypassrls})` +
        (tooPowerful ? ' · use the least-privilege app_rw role, not postgres' : '')
      : 'role unknown — verify the DATABASE_URL user',
  );

  // A role that neither owns the table nor bypasses RLS, on a table whose RLS
  // has no policy for it, reads zero rows and gets rejected on writes — the app
  // looks empty instead of failing loudly.
  const blind = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
       AND pg_get_userbyid(c.relowner) <> current_user
       AND NOT EXISTS (
         SELECT 1 FROM pg_policies p
         WHERE p.schemaname = 'public' AND p.tablename = c.relname
           AND (current_user = ANY(p.roles) OR 'public' = ANY(p.roles))
       )`,
  );
  const blindCount = blind.rows[0]?.count ?? 0;
  add(
    'db: rls readable by app role',
    blindCount === 0 ? 'PASS' : 'FAIL',
    blindCount === 0
      ? 'every RLS table is readable by the connected role'
      : `${blindCount} table(s) have RLS without a policy for this role — queries return 0 rows. ` +
        'Connect as the owner, or `ALTER ROLE app_rw BYPASSRLS` (see docs/staging/02-app-role.sql).',
  );
}

async function checkDemoData() {
  const demoUsers = await dbQuery<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM users WHERE email LIKE '%@vietnomad.demo'",
  );
  const demoBookings = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM bookings b
     WHERE b.booking_code LIKE 'P4-%' OR b.booking_code LIKE 'P5-%' OR b.booking_code LIKE 'P5B-%'
        OR EXISTS (SELECT 1 FROM users u WHERE u.id = b.guest_id AND u.email LIKE '%@vietnomad.demo')`,
  );
  const seededDestinations = await dbQuery<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM destinations WHERE slug IN ('da-nang','hoi-an','ha-noi')",
  );
  const demo = demoUsers.rows[0]?.count ?? 0;
  const bookings = demoBookings.rows[0]?.count ?? 0;
  const level: Level = demo === 0 && bookings === 0 ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN';
  add(
    'db: no demo fixtures',
    level,
    `${demo} demo users · ${bookings} demo-code bookings · ${seededDestinations.rows[0]?.count ?? 0} seed destinations`,
  );
}

async function checkInventoryIntegrity() {
  const negative = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM room_night_locks
     WHERE booked_units < 0 OR blocked_units < 0 OR COALESCE(held_units,0) < 0`,
  );
  const overbooked = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM room_night_locks l
     JOIN stay_rooms r ON r.id = l.room_id
     WHERE l.booked_units + l.blocked_units + COALESCE(l.held_units,0) > r.units_total`,
  );
  const ok = (negative.rows[0]?.count ?? 0) === 0 && (overbooked.rows[0]?.count ?? 0) === 0;
  add(
    'inventory: counters',
    ok ? 'PASS' : 'FAIL',
    `negative=${negative.rows[0]?.count ?? 0} · overbooked=${overbooked.rows[0]?.count ?? 0}`,
  );

  const staleHolds = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM stay_extension_requests e
     JOIN bookings b ON b.id = e.booking_id
     JOIN room_night_locks l ON l.room_id = b.room_id
       AND l.stay_date >= COALESCE(e.old_check_out, b.check_out)
       AND l.stay_date < e.requested_check_out
     WHERE e.status = 'awaiting_payment' AND e.hold_expires_at <= NOW() AND COALESCE(l.held_units,0) > 0`,
  );
  add(
    'inventory: expired holds still counted',
    (staleHolds.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'WARN',
    `${staleHolds.rows[0]?.count ?? 0} room-nights held past the window (released by cron/lazy sweep)`,
  );
}

async function checkMoneyIntegrity() {
  const bookingTotals = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM bookings
     WHERE guest_total_vnd <> wholesale_total_vnd + service_fee_vnd
       AND booking_status <> 'cancelled'`,
  );
  add(
    'money: booking totals',
    (bookingTotals.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'FAIL',
    `${bookingTotals.rows[0]?.count ?? 0} bookings where guest_total <> rent + fee`,
  );

  const extTotals = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM stay_extension_requests
     WHERE status IN ('pending_host','awaiting_payment','confirmed')
       AND quoted_total_vnd <> rent_vnd + fee_vnd`,
  );
  add(
    'money: extension totals',
    (extTotals.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'FAIL',
    `${extTotals.rows[0]?.count ?? 0} extension rows where total <> rent + fee`,
  );

  const invoiceGap = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM stay_extension_requests e
     WHERE e.status = 'confirmed'
       AND NOT EXISTS (
         SELECT 1 FROM invoices i
         WHERE i.booking_id = e.booking_id
           AND i.invoice_type = 'extension_fee'
           AND i.total_vnd = e.fee_vnd
       )`,
  );
  add(
    'money: extension invoices',
    (invoiceGap.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'FAIL',
    `${invoiceGap.rows[0]?.count ?? 0} confirmed extensions without a matching fee invoice`,
  );

  const unpaidConfirmed = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM stay_extension_requests e
     WHERE e.status = 'confirmed'
       AND NOT EXISTS (
         SELECT 1 FROM payment_transactions p
         WHERE p.extension_request_id = e.id AND p.status = 'paid'
       )`,
  );
  add(
    'money: paid-before-confirmed',
    (unpaidConfirmed.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'FAIL',
    `${unpaidConfirmed.rows[0]?.count ?? 0} confirmed extensions without a paid transaction`,
  );
}

async function checkNotifications() {
  const failed = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM booking_notifications
     WHERE status NOT IN ('pending','sent_via_resend','logged_in_db','cancelled','skipped')`,
  );
  const stuck = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM booking_notifications
     WHERE status = 'pending' AND attempts >= 3 AND scheduled_for < NOW() - INTERVAL '1 day'`,
  );
  add(
    'notifications: failures',
    (failed.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'WARN',
    `${failed.rows[0]?.count ?? 0} rows in a failed state`,
  );
  add(
    'notifications: stuck retries',
    (stuck.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'WARN',
    `${stuck.rows[0]?.count ?? 0} pending rows past the retry budget (Admin Operations shows them)`,
  );
}

/**
 * P9B — the four checks the audit said were missing: payment incidents, refunds
 * without proof, admin accounts without a second factor, and the age of the
 * last verified backup.
 */
async function checkP9bHardening() {
  const incidents = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM error_events
     WHERE source LIKE 'payment.%' AND occurred_at > NOW() - INTERVAL '24 hours'`,
  );
  add(
    'monitoring: payment incidents (24h)',
    (incidents.rows[0]?.count ?? 0) === 0 ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN',
    `${incidents.rows[0]?.count ?? 0} payment errors captured in the last 24h (Admin → Payments needing review)`,
  );

  const stuck = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM payment_transactions pt
     LEFT JOIN bookings b ON b.id = pt.booking_id
     WHERE pt.status = 'paid'
       AND (b.id IS NULL OR b.payment_status IS DISTINCT FROM 'paid'
            OR (pt.metadata ? 'refundRequired') OR (pt.metadata ? 'duplicatePayment'))`,
  );
  add(
    'money: payments needing review',
    (stuck.rows[0]?.count ?? 0) === 0 ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN',
    `${stuck.rows[0]?.count ?? 0} received payments without a settled booking`,
  );

  const unproven = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM refund_requests
     WHERE status = 'completed'
       AND COALESCE(refund_reference, '') = ''
       AND COALESCE(jsonb_array_length(refund_evidence_urls), 0) = 0
       AND provider_refund_id IS NULL`,
  );
  add(
    'money: refunds without proof',
    (unproven.rows[0]?.count ?? 0) === 0 ? 'PASS' : 'FAIL',
    `${unproven.rows[0]?.count ?? 0} refunds marked completed with no reference or receipt`,
  );

  const adminsNoMfa = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM users
     WHERE role = 'admin' AND mfa_enabled_at IS NULL`,
  );
  const mfaRequired = getConfig().adminMfaRequired;
  add(
    'security: admin MFA',
    (adminsNoMfa.rows[0]?.count ?? 0) === 0 ? 'PASS' : mfaRequired && isProdTarget ? 'FAIL' : 'WARN',
    `${adminsNoMfa.rows[0]?.count ?? 0} admin account(s) without an authenticator app`,
  );

  // Backup manifest is written by scripts/backup-db.sh; missing means "never run".
  const manifest = path.join(process.cwd(), 'backups', 'manifest.json');
  if (!existsSync(manifest)) {
    add(
      'ops: last database backup',
      isProdTarget ? 'FAIL' : 'WARN',
      'no backups/manifest.json — run npm run db:backup and verify the restore drill',
    );
  } else {
    const ageHours = (Date.now() - statSync(manifest).mtimeMs) / 3_600_000;
    add(
      'ops: last database backup',
      ageHours <= 26 ? 'PASS' : isProdTarget ? 'FAIL' : 'WARN',
      `manifest is ${ageHours.toFixed(1)}h old (target: < 26h)`,
    );
  }

  const incomplete = await dbQuery<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM stays
     WHERE status = 'live' AND (area_sqm IS NULL OR living_costs IS NULL)`,
  );
  const required = getConfig().listingCompletenessRequired;
  const missingCount = incomplete.rows[0]?.count ?? 0;
  add(
    'listings: declared costs & area',
    missingCount === 0 ? 'PASS' : isProdTarget && required ? 'FAIL' : 'WARN',
    `${missingCount} live listings missing area/living costs` +
      (required
        ? ' · these listings refuse new bookings until the host declares them'
        : ' · enforcement OFF (demo mode)'),
  );
}

async function main() {
  console.log(`Preflight · target=${target} · ${new Date().toISOString()}`);
  checkEnv();
  try {
    await checkMigrations();
    await checkRls();
    await checkDemoData();
    await checkInventoryIntegrity();
    await checkMoneyIntegrity();
    await checkNotifications();
    await checkP9bHardening();
  } catch (err) {
    add('db: connection', 'FAIL', err instanceof Error ? err.message.slice(0, 160) : 'unknown error');
  } finally {
    await closeDb().catch(() => {});
  }

  for (const r of results) {
    console.log(`${r.level.padEnd(4)} ${r.name.padEnd(38)} ${r.detail}`);
  }
  const fails = results.filter((r) => r.level === 'FAIL').length;
  const warns = results.filter((r) => r.level === 'WARN').length;
  console.log(`\n${results.length - fails - warns} pass · ${warns} warn · ${fails} fail`);
  if (fails > 0 && !flag('--no-fail')) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[preflight] crashed:', err);
  process.exitCode = 1;
});
