import { assertAuthSecretReady, getConfig } from '@/lib/config';
import { dbQuery } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';

/**
 * Deployment health probe (P6 §5).
 *
 * Returns 200 only when the process can reach the database AND the schema is
 * migrated. A half-migrated deploy must fail loudly here instead of serving
 * 500s to guests. No PII, no secrets: modes and counts only.
 */
export async function GET() {
  try {
    const cfg = getConfig();
    assertAuthSecretReady();
    const schema = await dbQuery<{ bookings: string | null; room_night_locks: string | null }>(
      "SELECT to_regclass('public.bookings')::text AS bookings, to_regclass('public.room_night_locks')::text AS room_night_locks",
    );
    const row = schema.rows[0];
    if (!row?.bookings || !row.room_night_locks) {
      throw new AppError('UNCONFIGURED', 'Database is reachable but not migrated.', 503);
    }

    const stays = await dbQuery<{ count: string | number }>('SELECT COUNT(*) AS count FROM stays');
    return okJson({
      status: 'ok',
      brandName: cfg.brandName,
      // Which origin the app believes it is served from, and whether it was
      // configured (`env`) or guessed from the hosting runtime (`hosting-fallback`).
      appBaseUrl: cfg.appBaseUrl,
      appBaseUrlSource: cfg.appBaseUrlSource,
      dbMode: cfg.databaseUrl ? 'postgres' : 'pglite',
      schema: 'migrated',
      // Which face this deployment shows: `preview` = noindex, temporary URL;
      // `live` = the real domain. Payments stay sandbox until provider keys land.
      siteEnv: cfg.siteEnv,
      indexable: cfg.siteIndexable,
      // Is the one-click demo login switched on for this deployment? Reported
      // so a production deploy can be checked without opening the site.
      demoLogin: cfg.demoLoginEnabled ? (cfg.demoAdminLoginEnabled ? 'on+admin' : 'on') : 'off',
      paymentGateway: cfg.stripeSecretKey || cfg.vietqrAccountNo ? 'configured' : 'sandbox',
      liveStays: Number(stays.rows[0]?.count ?? 0),
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return errJson(err);
  }
}
