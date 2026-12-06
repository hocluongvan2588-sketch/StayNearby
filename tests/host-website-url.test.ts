/**
 * The host transparency link (owner decision 2026-12-06): a host may publish
 * their own website on the listing so a guest weighing a weekly or monthly
 * commitment can cross-check the host before booking. The lock here pins:
 *  - the edge accepts http(s) URLs only, empty clears, absent keeps;
 *  - the value round-trips through the host console mapper the editor reads;
 *  - it applies directly on the stay row (contact truth, never a staged
 *    revision) and clears back to NULL;
 *  - a duplicate listing inherits it, because it is host-level public channel
 *    info (same host), like host_whatsapp and host_bio_*.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { listingPatchSchema } from '@/lib/listing-form-schema';
import {
  createDraftStay,
  duplicateHostStay,
  getHostConsoleData,
  updateHostStayConfiguration,
} from '@/modules/host';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-host-website-'));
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
     VALUES ($1, $2, 'test-hash', 'Website Host', 'host', 'VN', NULL)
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
  } as SessionUser;
}

async function rawWebsite(stayId: string): Promise<string | null> {
  const res = await dbQuery<{ host_website_url: string | null }>(
    'SELECT host_website_url FROM stays WHERE id = $1',
    [stayId]
  );
  return res.rows[0]?.host_website_url ?? null;
}

describe('host website URL — edge validation', () => {
  it('accepts http(s) URLs and the empty clear, rejects everything else', () => {
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: 'https://mien-tay-stay.vn' }).success).toBe(true);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: 'http://host.vn/' }).success).toBe(true);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: '' }).success).toBe(true);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: null }).success).toBe(true);
    expect(listingPatchSchema.safeParse({}).success).toBe(true);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: 'not-a-url' }).success).toBe(false);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: 'ftp://host.vn' }).success).toBe(false);
    expect(listingPatchSchema.safeParse({ hostWebsiteUrl: 'javascript:alert(1)' }).success).toBe(false);
  });
});

describe('host website URL — storage and read-back', () => {
  it('round-trips through the console mapper, clears with an empty string, keeps on absent', async () => {
    const host = await makeHost('website-host@vietnomad.demo');
    const stay = await createDraftStay(host, { titleEn: 'Canal Side Studio' });

    await updateHostStayConfiguration(host, stay.id, {
      hostWebsiteUrl: 'https://canal-side-stay.vn',
    });
    expect(await rawWebsite(stay.id)).toBe('https://canal-side-stay.vn');

    const console1 = await getHostConsoleData(host);
    const mine1 = console1.stays.find((s) => s.id === stay.id);
    expect(mine1?.hostWebsiteUrl).toBe('https://canal-side-stay.vn');

    // Absent keeps the published link…
    await updateHostStayConfiguration(host, stay.id, { titleEn: 'Canal Side Studio II' });
    expect(await rawWebsite(stay.id)).toBe('https://canal-side-stay.vn');

    // …an empty string clears it back to NULL.
    await updateHostStayConfiguration(host, stay.id, { hostWebsiteUrl: '' });
    expect(await rawWebsite(stay.id)).toBeNull();
    const console2 = await getHostConsoleData(host);
    expect(console2.stays.find((s) => s.id === stay.id)?.hostWebsiteUrl).toBe('');
  });

  it('trims the value and travels into a duplicate listing', async () => {
    const host = await makeHost('website-host-2@vietnomad.demo');
    const stay = await createDraftStay(host, { titleEn: 'Garden Room' });
    await updateHostStayConfiguration(host, stay.id, {
      hostWebsiteUrl: '  https://garden-room.vn/  ',
    });
    expect(await rawWebsite(stay.id)).toBe('https://garden-room.vn/');

    const copy = await duplicateHostStay(host, stay.id);
    expect(await rawWebsite(copy.id)).toBe('https://garden-room.vn/');
  });
});
