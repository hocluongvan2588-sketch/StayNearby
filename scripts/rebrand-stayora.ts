/**
 * One-off brand rename for data that already lives in the database.
 *
 * Code changes rename the interface, but CMS pages, SEO defaults, places and
 * promotions were seeded while the brand was still "VietNomad", so a deployed
 * database keeps showing the old name until these rows are rewritten.
 *
 *   npx tsx scripts/rebrand-stayora.ts            # dry run (default)
 *   npx tsx scripts/rebrand-stayora.ts --apply    # write
 *
 * Safe to re-run: every statement is a plain string replace, so a second run
 * finds nothing. Technical identifiers (`vietnomad*` cookies, `@vietnomad.demo`
 * fixtures, DB enum values such as `VIETNOMAD_CERTIFIED`) and URL slugs are
 * deliberately untouched — see PROTECTED_COLUMNS and docs/BRAND_STAYORA.md.
 */
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';

const APPLY = process.argv.includes('--apply');

/** Content tables that render to guests/hosts/admins. Ordered for readable logs. */
const TABLES = [
  'cms_contents',
  'cms_settings',
  'cms_categories',
  'cms_tags',
  'places',
  'stays',
  'stay_rooms',
  'promotions',
  'marketing_campaigns',
  'neighborhoods',
  'local_partners',
  'support_tickets',
  'platform_settings',
];

const REPLACEMENTS: Array<[string, string]> = [
  ['VietNomad Stays', 'Stayora'],
  ["VietNomad's", "Stayora's"],
  ['VIETNOMAD STAYS', 'STAYORA'],
  ['VietNomad', 'Stayora'],
];

/**
 * Columns that must keep their `vietnomad` spelling: they are enum values read
 * by code or pinned by CHECK constraints, not display copy. Rewriting them
 * either fails the constraint or silently breaks the app (a listing would stop
 * reading as Wi-Fi certified).
 */
const PROTECTED_COLUMNS = new Set([
  'stays.verification_tier', // 'VIETNOMAD_CERTIFIED'
  'promotions.funding_source', // CHECK: vietnomad | host | shared
]);

/** Returns why a column must not be rewritten, or null when it is copy. */
function protectedReason(table: string, column: string): string | null {
  if (PROTECTED_COLUMNS.has(`${table}.${column}`)) return 'technical identifier';
  // Slugs are URLs: renaming one would break links already shared with guests.
  if (column === 'slug') return 'URL slug';
  return null;
}

interface ColumnRow extends Record<string, unknown> {
  column_name: string;
  data_type: string;
}

interface CountRow extends Record<string, unknown> {
  hits: number;
}

async function textColumns(table: string): Promise<ColumnRow[]> {
  const res = await dbQuery<ColumnRow>(
    `SELECT column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
        AND data_type IN ('text', 'character varying', 'jsonb', 'json')
      ORDER BY ordinal_position`,
    [table],
  );
  return res.rows;
}

async function countHits(table: string, column: string): Promise<number> {
  const res = await dbQuery<CountRow>(
    `SELECT COUNT(*)::int AS hits FROM "${table}" WHERE "${column}"::text LIKE '%VietNomad%'`,
  );
  return res.rows[0]?.hits ?? 0;
}

const sqlLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;

async function rewrite(table: string, column: string): Promise<number> {
  let expression = `"${column}"::text`;
  for (const [from, to] of REPLACEMENTS) {
    expression = `replace(${expression}, ${sqlLiteral(from)}, ${sqlLiteral(to)})`;
  }
  const res = await dbQuery(
    `UPDATE "${table}" SET "${column}" = ${expression}::${column.endsWith('json') ? 'json' : 'text'}
      WHERE "${column}"::text LIKE '%VietNomad%'`,
  );
  return res.rowCount;
}

async function main() {
  await ensureDbReady();
  const existing = await dbQuery<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  const present = new Set(existing.rows.map((r) => r.table_name));

  let totalRows = 0;
  let totalColumns = 0;
  const report: string[] = [];

  for (const table of TABLES) {
    if (!present.has(table)) continue;
    for (const column of await textColumns(table)) {
      const hits = await countHits(table, column.column_name);
      if (hits === 0) continue;
      const skip = protectedReason(table, column.column_name);
      if (skip) {
        report.push(`  ${table}.${column.column_name}: ${hits} row(s) — kept (${skip})`);
        continue;
      }
      totalColumns += 1;
      totalRows += hits;
      const action = APPLY ? `rewritten (${await rewrite(table, column.column_name)} rows)` : 'would rewrite';
      report.push(`  ${table}.${column.column_name}: ${hits} row(s) — ${action}`);
    }
  }

  if (report.length === 0) {
    console.log('Nothing to rename: no VietNomad text left in content tables.');
  } else {
    console.log(`${APPLY ? 'Renamed' : 'Planned'}: ${totalRows} row(s) across ${totalColumns} column(s)`);
    console.log(report.join('\n'));
    if (!APPLY) console.log('\nDry run only. Re-run with --apply to write.');
  }
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
