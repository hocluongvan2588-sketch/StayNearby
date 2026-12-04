/**
 * Migration 0030 — `commercial_apartment` joins the `property_type` CHECK.
 *
 * The 30-night lane in `src/lib/availability-window.ts` has been dormant since
 * it was written: `COMMERCIAL_APARTMENT_MIN_NIGHTS = 30` existed, but no row
 * could ever carry the type, because the CHECK constraint in
 * 0001_initial.sql:75 refused it. These tests run against a real PGlite that
 * applies every migration in `supabase/migrations` (including 0030), so they
 * prove three things at once:
 *
 *  - the migration APPLIES cleanly on top of 0001…0029;
 *  - afterwards a stay can be filed as `commercial_apartment`, and a type
 *    outside the list is still refused by the same constraint;
 *  - the branch is awake: on one and the same calendar, an ordinary apartment
 *    (7-night policy floor) is ready now while a commercial apartment needs a
 *    contiguous 30-night run and therefore reports no window at all.
 *
 * The migration is schema-only — no row is rewritten — and running it on
 * production is a separate, explicitly approved act; this test only touches a
 * throwaway local database.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  COMMERCIAL_APARTMENT_MIN_NIGHTS,
  propertyTypeMinNights,
  resolveStayReadiness,
} from '@/lib/availability-window';
import { POLICY_MIN_NIGHTS } from '@/lib/business-rules';
import { createDraftStay } from '@/modules/host';

let tempDir: string;

async function fetchSessionUserByEmail(email: string): Promise<SessionUser> {
  const res = await dbQuery(
    `SELECT id, email, full_name, role, nationality, membership_tier, membership_expires_at,
            reward_credit_vnd, vat_tax_id, preferred_locale, preferred_currency, phone
     FROM users WHERE email = $1`,
    [email]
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
    rewardCreditVnd: Number(u.reward_credit_vnd),
    vatTaxId: u.vat_tax_id ? String(u.vat_tax_id) : null,
    preferredLocale: u.preferred_locale === 'vi' ? 'vi' : 'en',
    preferredCurrency: 'USD',
    phone: u.phone ? String(u.phone) : null,
  };
}

async function createHost(email: string): Promise<SessionUser> {
  await dbQuery(
    `INSERT INTO users (id, email, password_hash, full_name, role, nationality, phone)
     VALUES ($1, $2, 'test-hash', 'Migration Host', 'host', 'VN', NULL)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email]
  );
  return fetchSessionUserByEmail(email);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-migration-0030-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('migration 0030 — the CHECK accepts commercial_apartment', () => {
  it('lets a stay be filed under the new type', async () => {
    const host = await createHost('migration-0030@test.local');
    const stay = await createDraftStay(host, { titleEn: 'Monthly Let Pilot' });

    await dbQuery(`UPDATE stays SET property_type = 'commercial_apartment' WHERE id = $1`, [
      stay.id,
    ]);
    const row = await dbQuery<{ property_type: string }>(
      'SELECT property_type FROM stays WHERE id = $1',
      [stay.id]
    );
    expect(row.rows[0]?.property_type).toBe('commercial_apartment');
  });

  it('still refuses a type outside the list', async () => {
    const host = await createHost('migration-0030@test.local');
    const stay = await createDraftStay(host, { titleEn: 'Castle Attempt' });
    await expect(
      dbQuery(`UPDATE stays SET property_type = 'castle' WHERE id = $1`, [stay.id])
    ).rejects.toThrow(/violates check constraint/i);
  });
});

describe('migration 0030 — the 30-night branch is awake', () => {
  it('maps the new type to a 30-night floor, everything else to policy', () => {
    expect(propertyTypeMinNights('commercial_apartment')).toBe(
      COMMERCIAL_APARTMENT_MIN_NIGHTS
    );
    expect(COMMERCIAL_APARTMENT_MIN_NIGHTS).toBe(30);
    expect(propertyTypeMinNights('apartment')).toBe(POLICY_MIN_NIGHTS);
    expect(propertyTypeMinNights(null)).toBe(POLICY_MIN_NIGHTS);
  });

  it('one calendar, two verdicts: 20 free nights host a week but not a month', async () => {
    const today = getTodayIsoVietnam();
    // Nights 0..19 free, night 20 blocked, and the horizon ends at night 25 —
    // so the only run inside the window is 20 contiguous nights.
    const blocked = new Set([addDaysIso(today, 20)]);

    const weekly = resolveStayReadiness({
      todayIso: today,
      minNights: propertyTypeMinNights('apartment'),
      openRoomsBlockedNights: [blocked],
      horizonDays: 25,
    });
    expect(weekly.earliestAvailableDate).toBe(today);
    expect(weekly.isReadyNow).toBe(true);
    expect(weekly.hasValidWindow).toBe(true);

    const monthly = resolveStayReadiness({
      todayIso: today,
      minNights: propertyTypeMinNights('commercial_apartment'),
      openRoomsBlockedNights: [blocked],
      horizonDays: 25,
    });
    expect(monthly.earliestAvailableDate).toBeNull();
    expect(monthly.hasValidWindow).toBe(false);
    expect(monthly.isReadyNow).toBe(false);

    // Give the month its 30 contiguous nights and the lane opens.
    const open = resolveStayReadiness({
      todayIso: today,
      minNights: propertyTypeMinNights('commercial_apartment'),
      openRoomsBlockedNights: [new Set()],
      horizonDays: 40,
    });
    expect(open.earliestAvailableDate).toBe(today);
    expect(open.hasValidWindow).toBe(true);
  });
});
