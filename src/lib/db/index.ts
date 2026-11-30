import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolConfig } from 'pg';
import { mkdirSync } from 'node:fs';
import { getConfig, isInDbBootstrap, runWithDbBootstrap } from '@/lib/config';
import { AppError } from '@/lib/errors';

export type DbRow = Record<string, unknown>;

export interface DbQueryResult<T extends DbRow = DbRow> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T extends DbRow = DbRow>(sql: string, params?: unknown[]): Promise<DbQueryResult<T>>;
}

interface GlobalDbState {
  pool?: Pool;
  pglite?: PGlite;
  readyPromise?: Promise<void>;
}

const g = globalThis as typeof globalThis & { __vietnomadDb?: GlobalDbState };
if (!g.__vietnomadDb) {
  g.__vietnomadDb = {};
}
const dbState = g.__vietnomadDb;

/**
 * Parse `DATABASE_URL` with an actionable error.
 *
 * The most common production mistake is pasting the placeholder from the
 * Supabase docs (`postgresql://postgres.[PROJECT-REF]:[PASSWORD]@aws-0-…`),
 * which `new URL()` rejects with a bare `TypeError: Invalid URL` pointing at a
 * minified chunk. Name the variable, say what to fix, never echo credentials.
 */
export function parseDatabaseUrl(rawUrl: string): URL {
  const fail = (message: string): never => {
    throw new AppError('UNCONFIGURED', `DATABASE_URL is unusable: ${message}`, 503);
  };

  if (!rawUrl) {
    return fail(
      'it is empty. Copy the connection string from Supabase → Connect → Transaction pooler.',
    );
  }
  if (/[[\]]/.test(rawUrl)) {
    return fail(
      'it still contains a documentation placeholder ([PROJECT-REF] / [PASSWORD] / [REGION]). ' +
        'Supabase → Connect → Transaction pooler → copy the real URI and replace [YOUR-PASSWORD].',
    );
  }

  // `#` starts a fragment, so an unencoded one silently truncates the URL (or
  // makes it unparsable) instead of failing on the password.
  if (rawUrl.includes('#')) {
    return fail(
      'the password most likely contains an unencoded "#" — URL-encode it as %23 ' +
        '(same for @ → %40, : → %3A, / → %2F).',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return fail(
      'it is not a valid URL. Expected postgresql://<user>:<password>@<host>:6543/postgres?sslmode=require ' +
        '(URL-encode any special character in the password).',
    );
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return fail(`expected a postgres:// URL, got "${parsed.protocol}//".`);
  }
  return parsed;
}

function buildPgPoolConfig(rawUrl: string): PoolConfig {
  const parsed = parseDatabaseUrl(rawUrl);
  const sslMode = parsed.searchParams.get('sslmode');
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1';

  // Strip sslmode & uselibpqcompat so pg uses explicit ssl config cleanly
  parsed.searchParams.delete('sslmode');
  parsed.searchParams.delete('uselibpqcompat');

  // P9B P1-11 — one lambda with a 10-connection pool multiplies into hundreds of
  // server connections. Supabase's transaction pooler (port 6543) multiplexes
  // those; keep the app-side pool small and configurable.
  const configuredMax = Number(process.env.DB_POOL_MAX ?? '');
  const poolMax = Number.isFinite(configuredMax) && configuredMax > 0
    ? Math.min(Math.round(configuredMax), 20)
    : parsed.port === '6543'
      ? 3
      : 10;

  return {
    connectionString: parsed.toString(),
    max: poolMax,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: isLocal && sslMode !== 'require' ? undefined : { rejectUnauthorized: false },
  };
}

async function getPool(): Promise<Pool> {
  if (!dbState.pool) {
    const { databaseUrl } = getConfig();
    dbState.pool = new Pool(buildPgPoolConfig(databaseUrl));
  }
  return dbState.pool;
}

async function getPglite(): Promise<PGlite> {
  if (!dbState.pglite) {
    const { pgliteDataDir } = getConfig();
    if (pgliteDataDir !== 'memory://') {
      mkdirSync(pgliteDataDir, { recursive: true });
    }
    dbState.pglite = new PGlite(pgliteDataDir);
  }
  return dbState.pglite;
}

async function rawQuery<T extends DbRow = DbRow>(
  sql: string,
  params: unknown[] = []
): Promise<DbQueryResult<T>> {
  const { databaseUrl } = getConfig();
  if (databaseUrl) {
    const pool = await getPool();
    const res = await pool.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
    };
  }

  const pglite = await getPglite();
  const res = await pglite.query<T>(sql, params);
  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
  };
}

/**
 * Production safety (P6 §5): demo fixtures must never land in production.
 *
 * - Migrations run automatically only outside production, or when
 *   `DB_AUTO_MIGRATE=1` is set explicitly (one-off deploys).
 * - The demo seed (hosts, stays, bookings, demo logins) runs only outside
 *   production, or when `DB_SEED_DEMO=1` is set explicitly.
 * Production/staging must run `npm run db:migrate` and bootstrap the first
 * admin themselves; an empty database fails loudly instead of self-seeding.
 */
export function resolveBootstrapFlags(): { autoMigrate: boolean; allowDemoSeed: boolean; isProduction: boolean } {
  const isProduction = process.env.NODE_ENV === 'production';
  const flag = (name: string) => process.env[name]?.trim();
  const autoMigrate =
    flag('DB_AUTO_MIGRATE') === '1' || (flag('DB_AUTO_MIGRATE') !== '0' && !isProduction);
  const allowDemoSeed =
    flag('DB_SEED_DEMO') === '1' || (flag('DB_SEED_DEMO') !== '0' && !isProduction);
  return { autoMigrate, allowDemoSeed, isProduction };
}

async function assertSchemaPresent(): Promise<void> {
  const res = await rawQuery<{ bookings: string | null }>(
    "SELECT to_regclass('public.bookings')::text AS bookings"
  );
  if (!res.rows[0]?.bookings) {
    const err = new Error(
      'Database is not migrated. Run `npm run db:migrate` (and bootstrap the first admin) before starting the app.',
    );
    (err as Error & { code?: string }).code = 'DB_NOT_MIGRATED';
    throw err;
  }
}

export async function ensureDbReady(): Promise<void> {
  if (isInDbBootstrap()) return;
  if (!dbState.readyPromise) {
    dbState.readyPromise = runWithDbBootstrap(async () => {
      const { autoMigrate, allowDemoSeed } = resolveBootstrapFlags();

      if (autoMigrate) {
        const { runMigrations } = await import('./migrate');
        await runMigrations();
      }
      await assertSchemaPresent();

      if (!allowDemoSeed) return;

      const destCount = await rawQuery<{ count: string | number }>(
        'SELECT COUNT(*) AS count FROM destinations'
      );
      if (Number(destCount.rows[0]?.count ?? 0) === 0) {
        const { runSeed } = await import('./seed-data');
        await runSeed();
      } else {
        const placesCount = await rawQuery<{ count: string | number }>(
          'SELECT COUNT(*) AS count FROM places'
        );
        if (Number(placesCount.rows[0]?.count ?? 0) < 25) {
          const { ensureCuratedDiscoverySeeded } = await import('./seed-bos');
          await ensureCuratedDiscoverySeeded();
        }
      }
    }).catch((err) => {
      dbState.readyPromise = undefined;
      throw err;
    });
  }
  await dbState.readyPromise;
}

export async function dbQuery<T extends DbRow = DbRow>(
  sql: string,
  params: unknown[] = []
): Promise<DbQueryResult<T>> {
  await ensureDbReady();
  return rawQuery<T>(sql, params);
}

export async function dbExec(sql: string): Promise<void> {
  const { databaseUrl } = getConfig();
  if (databaseUrl) {
    const pool = await getPool();
    await pool.query(sql);
    return;
  }
  const pglite = await getPglite();
  await pglite.exec(sql);
}

export async function dbTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  await ensureDbReady();
  const { databaseUrl } = getConfig();

  if (databaseUrl) {
    const pool = await getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tx: DbClient = {
        async query<R extends DbRow = DbRow>(sql: string, params: unknown[] = []) {
          const res = await client.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
        },
      };
      const out = await fn(tx);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const pglite = await getPglite();
  return pglite.transaction(async (pgTx) => {
    const tx: DbClient = {
      async query<R extends DbRow = DbRow>(sql: string, params: unknown[] = []) {
        const res = await pgTx.query<R>(sql, params);
        return {
          rows: res.rows,
          rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
        };
      },
    };
    return fn(tx);
  });
}

export async function closeDb(): Promise<void> {
  if (dbState.pool) {
    await dbState.pool.end();
    dbState.pool = undefined;
  }
  if (dbState.pglite) {
    await dbState.pglite.close();
    dbState.pglite = undefined;
  }
  dbState.readyPromise = undefined;
}

export function toNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}
