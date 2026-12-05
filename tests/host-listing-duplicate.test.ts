/**
 * "Duplicate listing" on /host/listings: one tap copies a whole listing into
 * a brand-new draft so a host with several similar units never retypes
 * anything. The lock here pins BOTH halves of the promise:
 *  - what travels: content, rooms, rate packages, services;
 *  - what never travels: identity (slug, status), the physical unit's secrets
 *    (exact address, coordinates, registration code), trust signals (rating,
 *    verification, review state), Wi-Fi measurements and iCal feeds.
 * A drift guard also partitions the stays table into copied / computed /
 * excluded columns, so a future migration adding a column fails this test
 * until someone decides which side of the promise it belongs to.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  createDraftStay,
  duplicateHostStay,
  DUPLICATE_STAY_COLUMNS,
  DUPLICATE_STAY_COMPUTED_COLUMNS,
  DUPLICATE_STAY_EXCLUDED_COLUMNS,
} from '@/modules/host';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-duplicate-'));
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

async function makeHost(email: string): Promise<SessionUser> {
  await dbQuery(
    `INSERT INTO users (id, email, password_hash, full_name, role, nationality, phone)
     VALUES ($1, $2, 'test-hash', 'Dup Host', 'host', 'VN', NULL)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email]
  );
  const res = await dbQuery<{ id: string; email: string; full_name: string }>(
    'SELECT id, email, full_name FROM users WHERE email = $1',
    [email]
  );
  const u = res.rows[0]!;
  return {
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.full_name),
    role: 'host',
    nationality: 'VN',
    membershipTier: null,
    membershipExpiresAt: null,
    rewardCreditVnd: 0,
    vatTaxId: null,
    preferredLocale: 'vi',
    preferredCurrency: 'VND',
    phone: null,
  } as unknown as SessionUser;
}

describe('duplicateHostStay: a copy that starts over where it must', () => {
  it('copies content, rooms, packages and services into a fresh draft', async () => {
    const host = await makeHost('dup-host@test.local');
    const stay = await createDraftStay(host, {
      titleEn: 'Riverside Two Bedroom',
      titleVi: 'Căn hai phòng ngủ bờ sông',
    });

    await dbQuery(
      `UPDATE stays SET exact_address = '9 Test Street',
        google_maps_url = 'https://www.google.com/maps/place/?q=1,2',
        lat = 1.5, lng = 2.5, registration_code = 'VN-TEST-1',
        description_en = 'A source description long enough to matter',
        amenities = '["wifi","desk"]'::jsonb
       WHERE id = $1`,
      [stay.id]
    );
    const room = await dbQuery<{ id: string }>(
      `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en,
        description_vi, max_guests, beds_count, units_total, room_image,
        room_features, bedrooms, bathrooms, area_sqm, ical_url)
       VALUES ($1, $2, 'River Room', 'Phòng sông', 'd', 'd', 2, 1, 1, '',
               '[]'::jsonb, 1, 1, 30, 'https://example.com/old.ics')
       RETURNING id`,
      [crypto.randomUUID(), stay.id]
    );
    const roomId = room.rows[0]!.id;
    await dbQuery(
      `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi,
        description_en, description_vi, valid_from, valid_to,
        wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd, wholesale_30_vnd,
        compare_30_vnd, extra_night_vnd)
       VALUES ($1, $2, $3, 'Week', 'Tuần', 'd', 'd', '2026-01-01', '2026-12-31',
               700000, 1400000, 2100000, 3000000, 3500000, 450000)`,
      [crypto.randomUUID(), stay.id, roomId]
    );
    const catalog = await dbQuery<{ id: string }>(
      'SELECT id FROM service_catalog LIMIT 1'
    );
    if (catalog.rows[0]) {
      await dbQuery(
        'INSERT INTO stay_services (id, stay_id, catalog_id) VALUES ($1, $2, $3)',
        [crypto.randomUUID(), stay.id, catalog.rows[0].id]
      );
    }

    const dup = await duplicateHostStay(host, stay.id);
    expect(dup.id).not.toBe(stay.id);

    const copy = await dbQuery<Record<string, unknown>>(
      'SELECT * FROM stays WHERE id = $1',
      [dup.id]
    );
    const c = copy.rows[0]!;
    // What travels.
    expect(c.description_en).toBe('A source description long enough to matter');
    expect(c.amenities).toEqual(['wifi', 'desk']);
    expect(c.host_id).toBe(host.id);
    // What is rewritten.
    expect(c.status).toBe('draft');
    expect(c.title_en).toBe('Riverside Two Bedroom (copy)');
    expect(String(c.title_vi)).toContain('(bản sao)');
    expect(String(c.slug)).not.toBe(stay.slug);
    expect(String(c.slug)).toContain('copy');
    // What never travels.
    expect(c.exact_address).toBe('');
    expect(c.registration_code).toBe('');
    expect(c.google_maps_url).toBe('');
    expect(c.lat).toBeNull();
    expect(c.lng).toBeNull();

    // The source keeps its identity and its unit facts.
    const src = await dbQuery<Record<string, unknown>>(
      'SELECT * FROM stays WHERE id = $1',
      [stay.id]
    );
    expect(Number(src.rows[0]!.lat)).toBe(1.5);
    expect(src.rows[0]!.registration_code).toBe('VN-TEST-1');

    // Rooms and packages travel with fresh ids; iCal feeds do not travel.
    const srcRooms = await dbQuery<{ id: string }>(
      'SELECT id FROM stay_rooms WHERE stay_id = $1',
      [stay.id]
    );
    const copyRooms = await dbQuery<Record<string, unknown>>(
      'SELECT * FROM stay_rooms WHERE stay_id = $1',
      [dup.id]
    );
    // createDraftStay seeds one default room, so the source has two.
    expect(copyRooms.rows).toHaveLength(srcRooms.rows.length);
    const copyRoom = copyRooms.rows.find((r) => r.name_en === 'River Room')!;
    expect(copyRoom).toBeTruthy();
    expect(copyRoom.id).not.toBe(roomId);
    expect(Number(copyRoom.area_sqm)).toBe(30);
    expect(copyRoom.ical_url).toBeNull();

    const copyPkgs = await dbQuery<Record<string, unknown>>(
      'SELECT * FROM stay_packages WHERE room_id = $1',
      [copyRoom.id]
    );
    expect(copyPkgs.rows).toHaveLength(1);
    expect(Number(copyPkgs.rows[0]!.wholesale_30_vnd)).toBe(3000000);

    const srcServices = await dbQuery(
      'SELECT COUNT(*)::int AS n FROM stay_services WHERE stay_id = $1',
      [stay.id]
    );
    const copyServices = await dbQuery(
      'SELECT COUNT(*)::int AS n FROM stay_services WHERE stay_id = $1',
      [dup.id]
    );
    expect(copyServices.rows[0]!.n).toBe(srcServices.rows[0]!.n);
  });

  it('refuses to duplicate a listing another host owns', async () => {
    const owner = await makeHost('dup-owner@test.local');
    const other = await makeHost('dup-other@test.local');
    const stay = await createDraftStay(owner, { titleEn: 'Mine Only' });
    await expect(duplicateHostStay(other, stay.id)).rejects.toThrow(
      'You do not own this property.'
    );
  });

  it('partitions every stays column into copied, computed or excluded', async () => {
    const res = await dbQuery<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'stays'`
    );
    const all = res.rows.map((r) => r.column_name);
    expect(all.length).toBeGreaterThan(50);
    const copy = [...DUPLICATE_STAY_COLUMNS];
    const computed = [...DUPLICATE_STAY_COMPUTED_COLUMNS];
    const excluded = [...DUPLICATE_STAY_EXCLUDED_COLUMNS];
    const seen = new Set<string>();
    for (const col of [...copy, ...computed, ...excluded]) {
      expect(seen.has(col), `column listed twice: ${col}`).toBe(false);
      seen.add(col);
    }
    const missing = all.filter((col) => !seen.has(col));
    const unknown = [...seen].filter((col) => !all.includes(col));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });
});
