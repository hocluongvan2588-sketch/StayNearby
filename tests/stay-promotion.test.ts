/**
 * Promotion service ("Quảng bá chỗ ở"), reworked per the owner review of
 * 2026-12-06. The locks here pin the doctrine:
 *  - registration lives in the host console, only for stays that are
 *    approved, published and able to receive guests;
 *  - periods and prices come from platform_settings key 'promotion', never
 *    from the storefront or the console;
 *  - a paid campaign activates only after the gateway confirms the payment;
 *    the period starts at activation, not at order creation;
 *  - repeated registration reuses the unpaid order instead of stacking them;
 *  - an admin may grant a free campaign and stop a running one;
 *  - paid placements stay capped at one per four live listings;
 *  - campaign effect is measured only from recorded events inside the window.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { searchStays } from '@/modules/catalog';
import { createDraftStay } from '@/modules/host';
import {
  getPromotionConfig,
  updatePromotionConfig,
} from '@/modules/platform-settings';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import {
  campaignMetrics,
  cancelSponsorship,
  createSponsorshipOrder,
  getPromotionCap,
  getPromotionEligibilityForHost,
  grantSponsorship,
  listHostCampaigns,
  listPromotableStays,
} from '@/modules/sponsorships';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'stayora-promotion-'));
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

async function makeUser(email: string, role: 'host' | 'admin'): Promise<SessionUser> {
  await dbQuery(
    `INSERT INTO users (id, email, password_hash, full_name, role, nationality, phone)
     VALUES ($1, $2, 'test-hash', 'Promotion Test', $3, 'VN', NULL)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, role]
  );
  const res = await dbQuery<{ id: string; email: string; full_name: string; role: string }>(
    'SELECT id, email, full_name, role FROM users WHERE email = $1',
    [email]
  );
  const u = res.rows[0]!;
  return {
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.full_name),
    role: u.role,
    nationality: 'VN',
  } as SessionUser;
}

async function publish(stayId: string): Promise<void> {
  await dbQuery(
    `UPDATE stays SET status = 'live', is_work_ready = TRUE, is_wifi_verified = TRUE WHERE id = $1`,
    [stayId]
  );
}

async function campaignRows(stayId: string) {
  const res = await dbQuery<{
    id: string;
    status: string;
    source: string;
    days: number;
    price_vnd: string | number;
    starts_at: string | null;
    ends_at: string | null;
  }>(
    `SELECT id, status, source, days, price_vnd, starts_at, ends_at
     FROM stay_sponsorships WHERE stay_id = $1 ORDER BY created_at DESC`,
    [stayId]
  );
  return res.rows;
}

async function setPromotionConfig(
  admin: SessionUser,
  next: { enabled: boolean; packages: { days: number; priceVnd: number }[] }
) {
  await updatePromotionConfig(admin, next, 'test');
}

describe('promotion — registration gates', () => {
  it('opens only to the owner of an approved, published, guest-ready stay', async () => {
    const host = await makeUser('promo-owner@vietnomad.demo', 'host');
    const other = await makeUser('promo-other@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Promotion Gate Studio' });

    await expect(createSponsorshipOrder(other, stay.id, 7)).rejects.toThrow(
      'You do not own this property.'
    );
    // A draft is neither approved nor published: no money buys the pool.
    await expect(createSponsorshipOrder(host, stay.id, 7)).rejects.toThrow(
      /approved, published stays that can receive guests/
    );

    await publish(stay.id);
    const noRoom = await createDraftStay(host, { titleEn: 'No Room Yet' });
    await publish(noRoom.id);
    await dbQuery('DELETE FROM stay_rooms WHERE stay_id = $1', [noRoom.id]);
    await expect(createSponsorshipOrder(host, noRoom.id, 7)).rejects.toThrow(
      /approved, published stays that can receive guests/
    );

    // Published with a room, but neither Wi-Fi verified nor work-ready.
    const plain = await createDraftStay(host, { titleEn: 'Plain Studio' });
    await dbQuery(
      `UPDATE stays SET status = 'live', is_wifi_verified = FALSE, is_work_ready = FALSE
       WHERE id = $1`,
      [plain.id]
    );
    await expect(createSponsorshipOrder(host, plain.id, 7)).rejects.toThrow(
      /verified Wi-Fi or a work-ready workspace/
    );

    const order = await createSponsorshipOrder(host, stay.id, 7);
    expect(order.status).toBe('pending_payment');
    // The period has not started: nothing runs before payment.
    const rows = await campaignRows(stay.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].starts_at).toBeNull();
    expect(rows[0].ends_at).toBeNull();

    // Repeated clicks reuse the unpaid order instead of stacking new ones.
    const again = await createSponsorshipOrder(host, stay.id, 7);
    expect(again.id).toBe(order.id);
    expect(await campaignRows(stay.id)).toHaveLength(1);

    const { eligibility } = await getPromotionEligibilityForHost(host.id);
    const target = eligibility.find((e) => e.stayId === stay.id);
    expect(target?.eligible).toBe(true);
    expect(eligibility.find((e) => e.stayId === plain.id)?.reasons).toContain('not_quality');
    expect(eligibility.find((e) => e.stayId === noRoom.id)?.reasons).toContain('no_room');
  });

  it('closes registration for everybody while sales are off', async () => {
    const admin = await makeUser('promo-admin@vietnomad.demo', 'admin');
    const host = await makeUser('promo-closed@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Closed Sales Studio' });
    await publish(stay.id);

    const before = await getPromotionConfig();
    await setPromotionConfig(admin, { ...before, enabled: false });
    await expect(createSponsorshipOrder(host, stay.id, 7)).rejects.toThrow(
      /registration is currently closed/
    );
    const { eligibility } = await getPromotionEligibilityForHost(host.id);
    expect(eligibility.find((e) => e.stayId === stay.id)?.reasons).toContain('sales_closed');

    await setPromotionConfig(admin, { ...before, enabled: true });
    const order = await createSponsorshipOrder(host, stay.id, 7);
    expect(order.status).toBe('pending_payment');
  });
});

describe('promotion — commercial terms come from platform settings', () => {
  it('prices the order from the configured packages, never from a constant', async () => {
    const admin = await makeUser('promo-pricing@vietnomad.demo', 'admin');
    const host = await makeUser('promo-priced@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Priced Studio' });
    await publish(stay.id);

    const seeded = await getPromotionConfig();
    expect(seeded.packages.map((p) => p.days)).toEqual([7, 14, 30]);
    const order = await createSponsorshipOrder(host, stay.id, 14);
    expect(order.priceVnd).toBe(seeded.packages.find((p) => p.days === 14)!.priceVnd);

    try {
      await setPromotionConfig(admin, {
        enabled: true,
        packages: [
          { days: 5, priceVnd: 123_456 },
          { days: 20, priceVnd: 700_000 },
        ],
      });
      // The old period is no longer on sale; the new one is.
      const second = await createDraftStay(host, { titleEn: 'Repriced Studio' });
      await publish(second.id);
      await expect(createSponsorshipOrder(host, second.id, 14)).rejects.toThrow(
        /Unknown promotion package/
      );
      const repriced = await createSponsorshipOrder(host, second.id, 5);
      expect(repriced.priceVnd).toBe(123_456);
      expect(repriced.days).toBe(5);
    } finally {
      await setPromotionConfig(admin, seeded);
    }
  });
});

describe('promotion — payment, grants, cancellation, cap', () => {
  it('activates only after payment, starts the clock at activation, and ranks the stay', async () => {
    const host = await makeUser('promo-paid@vietnomad.demo', 'host');
    const stays: string[] = [];
    for (const name of ['Promo One', 'Promo Two', 'Promo Three', 'Promo Four']) {
      const s = await createDraftStay(host, { titleEn: name });
      await publish(s.id);
      stays.push(s.id);
    }
    const [first, second] = stays as [string, string, string, string];

    const order = await createSponsorshipOrder(host, first, 14);

    // Unpaid: guest surfaces stay silent.
    let items = await searchStays({ sort: 'featured' });
    expect(items.find((s) => s.id === first)?.sponsored).toBe(false);

    const tx = await createGatewayCheckoutSession(host, {
      purpose: 'stay_sponsorship',
      provider: 'vietqr',
      sponsorshipId: order.id,
    });
    expect(tx.mode).toBe('sandbox');
    expect(tx.amountVnd).toBe(order.priceVnd);
    await confirmSandboxTransaction(host, tx.id);

    const rows = await campaignRows(first);
    expect(rows[0].status).toBe('active');
    expect(rows[0].starts_at).not.toBeNull();
    expect(rows[0].ends_at).not.toBeNull();
    const startedAt = new Date(rows[0].starts_at!).getTime();
    const endedAt = new Date(rows[0].ends_at!).getTime();
    // The clock starts at activation and runs the paid period only.
    expect(Math.round((endedAt - startedAt) / 86_400_000)).toBe(14);
    expect(Date.now() - startedAt).toBeLessThan(60_000);

    items = await searchStays({ sort: 'featured' });
    const sponsoredItem = items.find((s) => s.id === first);
    const plainItem = items.find((s) => s.id === second);
    expect(sponsoredItem?.sponsored).toBe(true);
    expect(items.indexOf(sponsoredItem!)).toBeLessThan(items.indexOf(plainItem!));

    // A second campaign on the same stay is refused while one runs.
    await expect(createSponsorshipOrder(host, first, 7)).rejects.toThrow(
      /already has a running campaign/
    );

    const history = await listHostCampaigns(host.id);
    expect(history.some((c) => c.id === order.id && c.status === 'active')).toBe(true);
    expect(history.find((c) => c.id === order.id)?.stayTitleEn).toBe('Promo One');

    // Cap: one paid slot per four live listings.
    const cap = await getPromotionCap();
    expect(cap.running).toBeGreaterThanOrEqual(1);
    await dbQuery(
      `INSERT INTO stay_sponsorships
         (id, stay_id, kind, status, source, days, price_vnd, purchased_by, starts_at, ends_at)
       SELECT gen_random_uuid(), s.id, 'featured', 'active', 'paid', 7, 990000, $1, NOW(),
              NOW() + interval '7 days'
       FROM stays s
       WHERE s.status = 'live' AND s.id <> ALL($2::uuid[])
         AND NOT EXISTS (
           SELECT 1 FROM stay_sponsorships x
           WHERE x.stay_id = s.id AND x.status = 'active' AND x.ends_at > NOW()
         )
       LIMIT $3`,
      [host.id, stays, Math.max(0, cap.slotsAvailable)]
    );
    const full = await getPromotionCap();
    expect(full.slotsAvailable).toBe(0);
    await expect(createSponsorshipOrder(host, second, 7)).rejects.toThrow(
      /capped at one per four live listings/
    );
  });

  it('lets an admin grant a free campaign and stop a running one', async () => {
    const admin = await makeUser('promo-granting@vietnomad.demo', 'admin');
    const host = await makeUser('promo-granted@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Granted Studio' });
    await publish(stay.id);

    const promotable = await listPromotableStays();
    expect(promotable.some((s) => s.stayId === stay.id)).toBe(true);

    const granted = await grantSponsorship(admin, stay.id, 7);
    expect(granted.status).toBe('active');
    expect(granted.source).toBe('granted');
    expect(granted.priceVnd).toBe(0);
    expect(granted.startsAt).not.toBeNull();
    expect(granted.endsAt).not.toBeNull();

    await expect(grantSponsorship(admin, stay.id, 7)).rejects.toThrow(
      /already has a running campaign/
    );

    const items = await searchStays({ sort: 'featured' });
    expect(items.find((s) => s.id === stay.id)?.sponsored).toBe(true);

    const cancelled = await cancelSponsorship(admin, granted.id);
    expect(cancelled?.status).toBe('cancelled');
    const after = await searchStays({ sort: 'featured' });
    expect(after.find((s) => s.id === stay.id)?.sponsored).toBe(false);
  });

  it('releases everything once the window passes, since expiry is read-time', async () => {
    // The previous test filled the paid slots on purpose; release them first.
    await dbQuery(`UPDATE stay_sponsorships SET ends_at = NOW() - interval '1 day'`, []);
    const host = await makeUser('promo-expiry@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Expiring Studio' });
    await publish(stay.id);
    const order = await createSponsorshipOrder(host, stay.id, 7);
    const tx = await createGatewayCheckoutSession(host, {
      purpose: 'stay_sponsorship',
      provider: 'vietqr',
      sponsorshipId: order.id,
    });
    await confirmSandboxTransaction(host, tx.id);

    await dbQuery(`UPDATE stay_sponsorships SET ends_at = NOW() - interval '1 day'`, []);
    const items = await searchStays({ sort: 'featured' });
    expect(items.find((s) => s.id === stay.id)?.sponsored).toBe(false);
    const fresh = await createSponsorshipOrder(host, stay.id, 7);
    expect(fresh.status).toBe('pending_payment');
  });
});

describe('promotion — measured effect', () => {
  it('counts only recorded events inside the campaign window', async () => {
    const admin = await makeUser('promo-metrics@vietnomad.demo', 'admin');
    const host = await makeUser('promo-measured@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Measured Studio' });
    await publish(stay.id);
    const granted = await grantSponsorship(admin, stay.id, 7);

    await dbQuery(
      `INSERT INTO attribution_events (id, session_key, event_name, stay_id, created_at)
       VALUES (gen_random_uuid(), 'promo-in', 'stay_view', $1, NOW()),
              (gen_random_uuid(), 'promo-in2', 'stay_view', $1, NOW()),
              (gen_random_uuid(), 'promo-out', 'stay_view', $1, NOW() - interval '10 days')`,
      [stay.id]
    );
    const metrics = await campaignMetrics(granted.id);
    expect(metrics.stayViews).toBe(2);
    expect(metrics.bookings).toBe(0);
    void host;
  });
});
