/**
 * The listings page grew a delete button, and delete is the one verb on that
 * page that cannot be undone, so the rules behind it are pinned here:
 *
 *  - a stay with no bookings disappears in one transaction and takes its
 *    rooms, packages, locks and feeds with it (all ON DELETE CASCADE),
 *  - a stay that ever took a booking is refused with CONFLICT, because
 *    bookings are financial records and `bookings.stay_id` is ON DELETE
 *    RESTRICT — the check exists so the host reads a sentence, not a
 *    constraint violation,
 *  - nobody deletes a stay they do not own, and unknown ids are NOT_FOUND.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { deleteHostStay, getHostConsoleData } from '@/modules/host';

let tempDir: string;
let host: SessionUser;
let guest: SessionUser;

async function fetchUser(email: string): Promise<SessionUser> {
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
    membershipTier: String(u.membership_tier) as SessionUser['membershipTier'],
    membershipExpiresAt: u.membership_expires_at ? String(u.membership_expires_at) : null,
    rewardCreditVnd: Number(u.reward_credit_vnd),
    vatTaxId: u.vat_tax_id ? String(u.vat_tax_id) : null,
    preferredLocale: u.preferred_locale === 'vi' ? 'vi' : 'en',
    preferredCurrency: 'VND',
    phone: u.phone ? String(u.phone) : null,
  };
}

async function bookingCount(stayId: string): Promise<number> {
  const res = await dbQuery<{ n: string }>(
    'SELECT COUNT(*)::text AS n FROM bookings WHERE stay_id = $1',
    [stayId]
  );
  return Number(res.rows[0]!.n);
}

async function stayExists(stayId: string): Promise<boolean> {
  const res = await dbQuery<{ id: string }>('SELECT id FROM stays WHERE id = $1', [stayId]);
  return res.rows.length > 0;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-stay-delete-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.LOCAL_UPLOADS_DIR = mkdtempSync(join(tmpdir(), 'vietnomad-stay-delete-up-'));
  process.env.DATABASE_URL = '';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  await closeDb();
  await ensureDbReady();

  host = await fetchUser('host@vietnomad.demo');
  guest = await fetchUser('nomad@vietnomad.demo');
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('deleteHostStay', () => {
  it('deletes an unbooked stay and everything hanging off it', async () => {
    const console = await getHostConsoleData(host);
    const counts = await Promise.all(console.stays.map((s) => bookingCount(s.id)));
    const idx = counts.findIndex((n, i) => n === 0 && console.stays[i]!.rooms.length > 0);
    expect(idx).toBeGreaterThanOrEqual(0);
    const stay = console.stays[idx]!;
    const roomId = stay.rooms[0]!.id;
    const roomsBefore = await dbQuery('SELECT id FROM stay_rooms WHERE stay_id = $1', [stay.id]);
    expect(roomsBefore.rows.length).toBeGreaterThan(0);

    const out = await deleteHostStay(host, stay.id, { locale: 'vi' });
    expect(out.ok).toBe(true);
    expect(await stayExists(stay.id)).toBe(false);
    const rooms = await dbQuery('SELECT id FROM stay_rooms WHERE stay_id = $1', [stay.id]);
    expect(rooms.rows).toHaveLength(0);
    const locks = await dbQuery('SELECT id FROM room_night_locks WHERE room_id = $1', [roomId]);
    expect(locks.rows).toHaveLength(0);
  });

  it('refuses to delete a stay that has bookings, in the host locale', async () => {
    const console = await getHostConsoleData(host);
    const counts = await Promise.all(console.stays.map((s) => bookingCount(s.id)));
    const idx = counts.findIndex((n) => n > 0);
    expect(idx).toBeGreaterThanOrEqual(0);
    const stay = console.stays[idx]!;

    let caught: unknown = null;
    try {
      await deleteHostStay(host, stay.id, { locale: 'vi' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('CONFLICT');
    expect((caught as AppError).message).toContain('đơn đặt phòng');
    expect(await stayExists(stay.id)).toBe(true);
  });

  it('refuses non-owners and unknown ids', async () => {
    const console = await getHostConsoleData(host);
    const stay = console.stays[0]!;

    let forbidden: unknown = null;
    try {
      await deleteHostStay(guest, stay.id);
    } catch (err) {
      forbidden = err;
    }
    expect((forbidden as AppError).code).toBe('FORBIDDEN');
    expect(await stayExists(stay.id)).toBe(true);

    let notFound: unknown = null;
    try {
      await deleteHostStay(host, '70000000-0000-4000-8000-000000000099');
    } catch (err) {
      notFound = err;
    }
    expect((notFound as AppError).code).toBe('NOT_FOUND');

    let invalid: unknown = null;
    try {
      await deleteHostStay(host, 'not-a-uuid');
    } catch (err) {
      invalid = err;
    }
    expect((invalid as AppError).code).toBe('VALIDATION_ERROR');
  });
});
