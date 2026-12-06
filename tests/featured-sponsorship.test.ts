/**
 * Featured Stay self-serve (docs/REVENUE_MODEL.md): the first host-paid
 * revenue line. The locks here pin the doctrine, not just the plumbing:
 *  - only the owner of a live, quality-gated listing can open an order;
 *  - the order stays unpaid until the shared payment gateway confirms it,
 *    then the placement activates for exactly the paid period;
 *  - paid placements are capped at one per four live listings;
 *  - a second placement on the same stay is refused while one is running;
 *  - expiry is read-time: once ends_at passes, the guest surfaces stop
 *    labeling the stay and the host can buy again;
 *  - guest search ranks a running placement at the top of the featured
 *    tier and the card carries the paid label.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { searchStays } from '@/modules/catalog';
import {
  createDraftStay,
  getHostConsoleData,
} from '@/modules/host';
import {
  confirmSandboxTransaction,
  createGatewayCheckoutSession,
} from '@/modules/payments';
import { createSponsorshipOrder } from '@/modules/sponsorships';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-sponsorship-'));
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
     VALUES ($1, $2, 'test-hash', 'Sponsor Host', 'host', 'VN', NULL)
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

async function publish(stayId: string): Promise<void> {
  await dbQuery(
    `UPDATE stays
     SET status = 'live', is_work_ready = TRUE, is_wifi_verified = TRUE
     WHERE id = $1`,
    [stayId]
  );
}

async function sponsorshipRow(stayId: string) {
  const res = await dbQuery<{ id: string; status: string; days: number; ends_at: string | null }>(
    `SELECT id, status, days, ends_at FROM stay_sponsorships
     WHERE stay_id = $1 ORDER BY created_at DESC`,
    [stayId]
  );
  return res.rows;
}

describe('featured sponsorship — gates', () => {
  it('refuses non-owners and listings outside the quality gate', async () => {
    const host = await makeHost('sponsor-owner@vietnomad.demo');
    const other = await makeHost('sponsor-other@vietnomad.demo');
    const stay = await createDraftStay(host, { titleEn: 'Gate Check Studio' });

    await expect(createSponsorshipOrder(other, stay.id, 7)).rejects.toThrow(
      'You do not own this property.'
    );
    // Draft: not live yet, so no money can buy the pool.
    await expect(createSponsorshipOrder(host, stay.id, 7)).rejects.toThrow(
      /live listings with verified Wi-Fi/
    );

    await publish(stay.id);
    const order = await createSponsorshipOrder(host, stay.id, 7);
    expect(order.status).toBe('pending_payment');
    expect(order.priceVnd).toBe(990_000);

    // A retried click reuses the unpaid order instead of stacking new ones.
    const again = await createSponsorshipOrder(host, stay.id, 7);
    expect(again.id).toBe(order.id);
  });
});

describe('featured sponsorship — payment, cap, expiry, guest surfaces', () => {
  it('activates only after the gateway confirms, then labels and ranks the stay', async () => {
    const host = await makeHost('sponsor-pay@vietnomad.demo');
    const stays: string[] = [];
    for (const name of ['Cap One', 'Cap Two', 'Cap Three', 'Cap Four']) {
      const s = await createDraftStay(host, { titleEn: name });
      await publish(s.id);
      stays.push(s.id);
    }
    const [first, second] = stays as [string, string, string, string];

    const order = await createSponsorshipOrder(host, first, 14);
    expect(await sponsorshipRow(first)).toHaveLength(1);

    // Unpaid: the guest surfaces stay silent.
    let items = await searchStays({ sort: 'featured' });
    expect(items.find((s) => s.id === first)?.sponsored).toBe(false);

    const tx = await createGatewayCheckoutSession(host, {
      purpose: 'stay_sponsorship',
      provider: 'vietqr',
      sponsorshipId: order.id,
    });
    expect(tx.mode).toBe('sandbox');
    expect(tx.amountVnd).toBe(1_790_000);

    await confirmSandboxTransaction(host, tx.id);

    const rows = await sponsorshipRow(first);
    expect(rows[0].status).toBe('active');
    expect(rows[0].days).toBe(14);
    expect(rows[0].ends_at).not.toBeNull();

    // Guest search: labeled and ranked above an unsponsored peer.
    items = await searchStays({ sort: 'featured' });
    const sponsoredItem = items.find((s) => s.id === first);
    const plainItem = items.find((s) => s.id === second);
    expect(sponsoredItem?.sponsored).toBe(true);
    expect(items.indexOf(sponsoredItem!)).toBeLessThan(items.indexOf(plainItem!));

    // Host console carries the running placement for the editor panel.
    const consoleData = await getHostConsoleData(host);
    const mine = consoleData.stays.find((s) => s.id === first);
    expect(mine?.sponsorship?.status).toBe('active');

    // A second placement on the same stay is refused while one runs.
    await expect(createSponsorshipOrder(host, first, 7)).rejects.toThrow(
      /already has featured placement/
    );

    // Cap: one paid slot per four live listings. The migration-seeded demo
    // content keeps 11 listings live, so four paid slots may run at once.
    // Fill the remaining three with direct rows, then the next purchase must
    // be refused until a placement ends or more listings go live.
    await dbQuery(
      `INSERT INTO stay_sponsorships
         (id, stay_id, kind, status, days, price_vnd, purchased_by, starts_at, ends_at)
       SELECT gen_random_uuid(), s.id, 'featured', 'active', 7, 990000, $1, NOW(),
              NOW() + interval '7 days'
       FROM stays s
       WHERE s.status = 'live' AND s.id <> ALL($2::uuid[])
       LIMIT 3`,
      [host.id, stays]
    );
    await expect(createSponsorshipOrder(host, second, 7)).rejects.toThrow(
      /capped at one per four live listings/
    );

    // Expiry is read-time: pass the end date and everything releases.
    await dbQuery('UPDATE stay_sponsorships SET ends_at = NOW() - interval \'1 day\'', []);
    items = await searchStays({ sort: 'featured' });
    expect(items.find((s) => s.id === first)?.sponsored).toBe(false);
    const fresh = await createSponsorshipOrder(host, second, 7);
    expect(fresh.status).toBe('pending_payment');
  });
});
