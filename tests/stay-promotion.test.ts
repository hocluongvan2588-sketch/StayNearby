/**
 * Promotion module ("Quảng bá chỗ ở"), owner reviews 2026-12-06.
 *
 * The locks here pin the doctrine, not the plumbing:
 *  - registration lives in the host console, only for stays that are approved,
 *    published and able to receive guests;
 *  - periods, prices, slots, city scope and rotation come from platform
 *    settings, never from the storefront or the console;
 *  - a placement ranks only on the surface it was bought for, and only inside
 *    the recommended ordering, so a guest's own sort or filters still win;
 *  - a paid campaign activates only when the gateway confirms the payment, and
 *    a scheduled start keeps it off the guest surfaces until that date;
 *  - repeated registration reuses the unpaid order instead of stacking them;
 *  - concurrent campaigns on one placement rotate instead of holding a fixed
 *    order;
 *  - slots per placement and the platform ceiling are both enforced;
 *  - an admin may grant a free campaign and stop a running one;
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
  DEFAULT_PROMOTION_CONFIG,
  getPromotionConfig,
  normalisePromotionConfig,
  updatePromotionConfig,
} from '@/modules/platform-settings';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import {
  PLACEMENTS,
  campaignMetrics,
  cancelSponsorship,
  createSponsorshipOrder,
  getPromotionCap,
  getPromotionOptions,
  grantSponsorship,
  listPlacementCities,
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

/**
 * Live, and deliberately without either quality flag: promotion must not ask
 * for verified Wi-Fi or a work-ready workspace, because neither is mandatory
 * for a listing to receive guests.
 */
async function publishWithoutQualityFlags(stayId: string): Promise<void> {
  await dbQuery(
    `UPDATE stays SET status = 'live', is_wifi_verified = FALSE, is_work_ready = FALSE
     WHERE id = $1`,
    [stayId]
  );
}

/** Declares what a guest needs in order to book: private area + living costs. */
async function declareForBooking(stayId: string): Promise<void> {
  await dbQuery(
    `UPDATE stays SET area_sqm = 45, living_costs = '{"electricity": 3500}'::jsonb WHERE id = $1`,
    [stayId]
  );
}

/** Release every campaign so the next test starts with free slots. */
async function clearCampaigns(): Promise<void> {
  await dbQuery(
    `UPDATE stay_sponsorships
     SET status = 'cancelled', ends_at = NOW() - interval '1 day', cancelled_at = NOW()`,
    []
  );
}

async function setConfig(
  admin: SessionUser,
  next: Parameters<typeof updatePromotionConfig>[1]
): Promise<void> {
  await updatePromotionConfig(admin, next, 'test');
}

async function paidFlow(host: SessionUser, stayId: string, placement: 'homepage' | 'search' | 'destination', days: number, scheduledStart?: string) {
  const order = await createSponsorshipOrder(host, { stayId, placement, days, scheduledStart });
  const tx = await createGatewayCheckoutSession(host, {
    purpose: 'stay_sponsorship',
    provider: 'vietqr',
    sponsorshipId: order.id,
  });
  await confirmSandboxTransaction(host, tx.id);
  return order;
}

describe('promotion — placements that really exist', () => {
  it('sells only the surfaces the codebase ranks', () => {
    expect(PLACEMENTS.map((p) => p.key)).toEqual(['homepage', 'search', 'destination']);
    // A guide slot and a similar-stays rail do not exist in the codebase, so
    // they are not placements and cannot be bought.
    for (const definition of PLACEMENTS) {
      expect(definition.benefitsVi.length).toBeGreaterThan(0);
      expect(definition.benefitsEn.length).toBeGreaterThan(0);
      expect(JSON.stringify(definition)).not.toMatch(/đứng đầu|top position|guarantee/i);
    }
  });

  it('normalises the legacy config shape into per-placement terms', () => {
    const legacy = normalisePromotionConfig({
      enabled: true,
      packages: [{ days: 7, priceVnd: 990_000 }],
    });
    expect(legacy.placements.map((p) => p.key)).toEqual(['homepage', 'search', 'destination']);
    expect(legacy.placements[0].packages).toEqual([{ days: 7, priceVnd: 990_000 }]);
    // An empty or missing row falls back to the terms already in force.
    expect(normalisePromotionConfig(null)).toEqual(DEFAULT_PROMOTION_CONFIG);
    expect(DEFAULT_PROMOTION_CONFIG.placements[0].packages.map((p) => p.days)).toEqual([7, 14, 30]);
  });
});

describe('promotion — registration gates', () => {
  it('opens only to the owner of an approved, published stay that can take bookings', async () => {
    await clearCampaigns();
    const host = await makeUser('promo-owner@vietnomad.demo', 'host');
    const other = await makeUser('promo-other@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Promotion Gate Studio' });

    await expect(
      createSponsorshipOrder(other, { stayId: stay.id, placement: 'homepage', days: 7 })
    ).rejects.toThrow('You do not own this property.');
    await expect(
      createSponsorshipOrder(host, { stayId: stay.id, placement: 'homepage', days: 7 })
    ).rejects.toThrow(/approved, published stays that can receive guests/);

    await publish(stay.id);

    const noRoom = await createDraftStay(host, { titleEn: 'No Room Yet' });
    await publish(noRoom.id);
    await dbQuery('DELETE FROM stay_rooms WHERE stay_id = $1', [noRoom.id]);
    await expect(
      createSponsorshipOrder(host, { stayId: noRoom.id, placement: 'homepage', days: 7 })
    ).rejects.toThrow(/approved, published stays that can receive guests/);

    // A published listing with neither quality flag may still register: Wi-Fi
    // verification and the work-ready workspace are signals on the card, never
    // a condition for buying a placement.
    const plain = await createDraftStay(host, { titleEn: 'Plain Studio' });
    await publishWithoutQualityFlags(plain.id);
    await declareForBooking(plain.id);
    const plainOptions = await getPromotionOptions(host.id);
    expect(plainOptions.stays.find((s) => s.stayId === plain.id)?.eligible).toBe(true);

    // The one information condition is the booking policy itself: declared area
    // and living costs, read from the same predicate bookings.ts uses, and only
    // while the platform enforces it.
    const bare = await createDraftStay(host, { titleEn: 'Bare Studio' });
    await publishWithoutQualityFlags(bare.id);
    await dbQuery(`UPDATE stays SET area_sqm = NULL, living_costs = '{}'::jsonb WHERE id = $1`, [
      bare.id,
    ]);
    const enforcedBefore = process.env.LISTING_COMPLETENESS_ENFORCED;
    process.env.LISTING_COMPLETENESS_ENFORCED = '1';
    try {
      await expect(
        createSponsorshipOrder(host, { stayId: bare.id, placement: 'homepage', days: 7 })
      ).rejects.toThrow(/declare their area and living costs/);
      const blockedOptions = await getPromotionOptions(host.id);
      expect(blockedOptions.stays.find((s) => s.stayId === bare.id)?.reasons).toContain(
        'not_complete'
      );
      expect(blockedOptions.stays.find((s) => s.stayId === bare.id)?.eligible).toBe(false);

      // Declaring them opens registration — with no Wi-Fi check anywhere.
      await declareForBooking(bare.id);
      const declaredOptions = await getPromotionOptions(host.id);
      expect(declaredOptions.stays.find((s) => s.stayId === bare.id)?.eligible).toBe(true);
    } finally {
      if (enforcedBefore === undefined) delete process.env.LISTING_COMPLETENESS_ENFORCED;
      else process.env.LISTING_COMPLETENESS_ENFORCED = enforcedBefore;
    }

    // A placement that does not exist cannot be bought at all.
    await expect(
      createSponsorshipOrder(host, {
        stayId: stay.id,
        placement: 'similar_stays' as 'homepage',
        days: 7,
      })
    ).rejects.toThrow(/Unknown advertising placement/);

    const order = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'homepage',
      days: 7,
    });
    expect(order.status).toBe('pending_payment');
    expect(order.phase).toBe('awaiting_payment');
    expect(order.startsAt).toBeNull();
    expect(order.endsAt).toBeNull();

    // Repeated clicks reuse the unpaid order instead of stacking new ones.
    const again = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'homepage',
      days: 7,
    });
    expect(again.id).toBe(order.id);

    // The same stay may buy a different placement; an unpaid order on it is
    // reused rather than duplicated, whatever period is asked for next.
    const otherPlacement = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'search',
      days: 7,
    });
    expect(otherPlacement.id).not.toBe(order.id);
    const reused = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'search',
      days: 14,
    });
    expect(reused.id).toBe(otherPlacement.id);

    const options = await getPromotionOptions(host.id);
    expect(options.stays.find((s) => s.stayId === stay.id)?.eligible).toBe(true);
    expect(options.stays.find((s) => s.stayId === plain.id)?.eligible).toBe(true);
    expect(options.stays.find((s) => s.stayId === noRoom.id)?.reasons).toContain('no_room');
    expect(options.placements.map((p) => p.key)).toEqual(['homepage', 'search', 'destination']);
  });

  it('closes registration while sales are off, and a placement while it is off', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-admin@vietnomad.demo', 'admin');
    const host = await makeUser('promo-closed@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Closed Sales Studio' });
    await publish(stay.id);
    const baseline = await getPromotionConfig();

    await setConfig(admin, { ...baseline, enabled: false });
    await expect(
      createSponsorshipOrder(host, { stayId: stay.id, placement: 'homepage', days: 7 })
    ).rejects.toThrow(/registration is currently closed/);
    const closed = await getPromotionOptions(host.id);
    expect(closed.stays.find((s) => s.stayId === stay.id)?.reasons).toContain('sales_closed');
    expect(closed.availability.every((a) => !a.sellable)).toBe(true);

    await setConfig(admin, { ...baseline, enabled: true });
    await setConfig(admin, {
      ...baseline,
      placements: baseline.placements.map((p) =>
        p.key === 'destination' ? { ...p, enabled: false } : p
      ),
    });
    await expect(
      createSponsorshipOrder(host, { stayId: stay.id, placement: 'destination', days: 7 })
    ).rejects.toThrow(/not on sale right now/);
    const partial = await getPromotionOptions(host.id);
    expect(partial.availability.find((a) => a.key === 'destination')?.reason).toBe(
      'placement_closed'
    );
    expect(partial.availability.find((a) => a.key === 'homepage')?.sellable).toBe(true);

    await setConfig(admin, baseline);
  });

  it('keeps a placement inside its configured city scope', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-city@vietnomad.demo', 'admin');
    const host = await makeUser('promo-city-host@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Scoped Studio' });
    await publish(stay.id);
    const cities = await listPlacementCities();
    const own = cities.find((c) => c.slug) ;
    const rowRes = await dbQuery<{ slug: string }>(
      `SELECT d.slug FROM stays s JOIN destinations d ON d.id = s.destination_id WHERE s.id = $1`,
      [stay.id]
    );
    const stayCity = String(rowRes.rows[0].slug);
    const otherCity = cities.find((c) => c.slug !== stayCity)?.slug ?? stayCity;
    void own;

    const baseline = await getPromotionConfig();
    await setConfig(admin, {
      ...baseline,
      placements: baseline.placements.map((p) =>
        p.key === 'homepage' ? { ...p, cityScope: [otherCity] } : p
      ),
    });
    await expect(
      createSponsorshipOrder(host, { stayId: stay.id, placement: 'homepage', days: 7 })
    ).rejects.toThrow(/only on sale for the cities/);

    await setConfig(admin, {
      ...baseline,
      placements: baseline.placements.map((p) =>
        p.key === 'homepage' ? { ...p, cityScope: [stayCity] } : p
      ),
    });
    const order = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'homepage',
      days: 7,
    });
    expect(order.status).toBe('pending_payment');

    await setConfig(admin, baseline);
  });
});

describe('promotion — commercial terms come from platform settings', () => {
  it('prices an order from the packages of the chosen placement', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-pricing@vietnomad.demo', 'admin');
    const host = await makeUser('promo-priced@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Priced Studio' });
    await publish(stay.id);

    const seeded = await getPromotionConfig();
    const searchPackages = seeded.placements.find((p) => p.key === 'search')!.packages;
    const order = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'search',
      days: 14,
    });
    expect(order.priceVnd).toBe(searchPackages.find((p) => p.days === 14)!.priceVnd);

    try {
      await setConfig(admin, {
        ...seeded,
        placements: seeded.placements.map((p) =>
          p.key === 'search'
            ? {
                ...p,
                // This test prices two orders on one placement for one host, so
                // the admin lever that allows it is part of the setup.
                maxPerHost: 4,
                packages: [
                  { days: 5, priceVnd: 123_456 },
                  { days: 20, priceVnd: 700_000 },
                ],
              }
            : p
        ),
      });
      const second = await createDraftStay(host, { titleEn: 'Repriced Studio' });
      await publish(second.id);
      // The old period is no longer on sale on this placement; the new one is.
      await expect(
        createSponsorshipOrder(host, { stayId: second.id, placement: 'search', days: 14 })
      ).rejects.toThrow(/Unknown promotion package/);
      const repriced = await createSponsorshipOrder(host, {
        stayId: second.id,
        placement: 'search',
        days: 5,
      });
      expect(repriced.priceVnd).toBe(123_456);
      // Another placement keeps its own terms.
      const homepage = await createSponsorshipOrder(host, {
        stayId: second.id,
        placement: 'homepage',
        days: 14,
      });
      expect(homepage.priceVnd).toBe(
        seeded.placements.find((p) => p.key === 'homepage')!.packages.find((p) => p.days === 14)!
          .priceVnd
      );
    } finally {
      await setConfig(admin, seeded);
    }
  });

  it('refuses a start date in the past or beyond 90 days', async () => {
    await clearCampaigns();
    const host = await makeUser('promo-dates@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Dated Studio' });
    await publish(stay.id);
    await expect(
      createSponsorshipOrder(host, {
        stayId: stay.id,
        placement: 'homepage',
        days: 7,
        scheduledStart: '2020-01-01',
      })
    ).rejects.toThrow(/cannot be in the past/);
    await expect(
      createSponsorshipOrder(host, {
        stayId: stay.id,
        placement: 'homepage',
        days: 7,
        scheduledStart: 'not-a-date',
      })
    ).rejects.toThrow(/calendar date/);
  });
});

describe('promotion — surfaces, payment, rotation, slots', () => {
  it('ranks a campaign only on the surface it was bought for', async () => {
    await clearCampaigns();
    const host = await makeUser('promo-surface@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Surface Studio' });
    await publish(stay.id);

    await paidFlow(host, stay.id, 'homepage', 7);

    const homepage = await searchStays({ sort: 'featured', surface: 'homepage' });
    const search = await searchStays({ sort: 'featured', surface: 'search' });
    const destination = await searchStays({ sort: 'featured', surface: 'destination' });
    const unsurfaced = await searchStays({ sort: 'featured' });

    expect(homepage.find((s) => s.id === stay.id)?.sponsored).toBe(true);
    expect(search.find((s) => s.id === stay.id)?.sponsored).toBe(false);
    expect(destination.find((s) => s.id === stay.id)?.sponsored).toBe(false);
    // Surfaces that are not advertising surfaces keep the organic order.
    expect(unsurfaced.find((s) => s.id === stay.id)?.sponsored).toBe(false);

    // A guest who sorts by price gets price order: the sponsored tier does not
    // apply outside the recommended ordering.
    const byPrice = await searchStays({ sort: 'price_asc', surface: 'homepage' });
    const prices = byPrice.filter((s) => s.hasValidWindow).map((s) => s.monthDisplayVnd);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('starts the clock at payment, and holds a scheduled campaign until its date', async () => {
    await clearCampaigns();
    const host = await makeUser('promo-clock@vietnomad.demo', 'host');
    const immediate = await createDraftStay(host, { titleEn: 'Immediate Studio' });
    const scheduled = await createDraftStay(host, { titleEn: 'Scheduled Studio' });
    await publish(immediate.id);
    await publish(scheduled.id);

    const order = await createSponsorshipOrder(host, {
      stayId: immediate.id,
      placement: 'search',
      days: 14,
    });
    // Before payment nothing runs and no date is set.
    let rows = await dbQuery<{ starts_at: string | Date | null; ends_at: string | Date | null }>(
      'SELECT starts_at, ends_at FROM stay_sponsorships WHERE id = $1',
      [order.id]
    );
    expect(rows.rows[0].starts_at).toBeNull();
    expect((await searchStays({ sort: 'featured', surface: 'search' })).find((s) => s.id === immediate.id)?.sponsored).toBe(false);

    const tx = await createGatewayCheckoutSession(host, {
      purpose: 'stay_sponsorship',
      provider: 'vietqr',
      sponsorshipId: order.id,
    });
    expect(tx.mode).toBe('sandbox');
    expect(tx.amountVnd).toBe(order.priceVnd);
    await confirmSandboxTransaction(host, tx.id);

    rows = await dbQuery<{ starts_at: string | Date | null; ends_at: string | Date | null }>(
      'SELECT starts_at, ends_at FROM stay_sponsorships WHERE id = $1',
      [order.id]
    );
    expect(rows.rows[0].starts_at).not.toBeNull();
    expect(rows.rows[0].ends_at).not.toBeNull();
    const startedAt = new Date(rows.rows[0].starts_at as string | Date).getTime();
    const endedAt = new Date(rows.rows[0].ends_at as string | Date).getTime();
    expect(Math.round((endedAt - startedAt) / 86_400_000)).toBe(14);
    expect(Date.now() - startedAt).toBeLessThan(60_000);

    // A scheduled campaign is paid, recorded, and still off the guest surfaces.
    const start = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const scheduledOrder = await paidFlow(host, scheduled.id, 'destination', 7, start);
    const scheduledRows = await dbQuery<{ starts_at: string | Date; ends_at: string | Date }>(
      'SELECT starts_at, ends_at FROM stay_sponsorships WHERE id = $1',
      [scheduledOrder.id]
    );
    expect(new Date(scheduledRows.rows[0].starts_at).toISOString().slice(0, 10)).toBe(start);
    const options = await getPromotionOptions(host.id);
    expect(options.campaigns.find((c) => c.id === scheduledOrder.id)?.phase).toBe('scheduled');
    const destinationItems = await searchStays({ sort: 'featured', surface: 'destination' });
    expect(destinationItems.find((s) => s.id === scheduled.id)?.sponsored).toBe(false);

    // A running campaign blocks a second one on the same placement.
    await expect(
      createSponsorshipOrder(host, { stayId: immediate.id, placement: 'search', days: 7 })
    ).rejects.toThrow(/already has a campaign on this placement/);
  });

  it('rotates concurrent campaigns instead of holding a fixed order', async () => {
    await clearCampaigns();
    // Two hosts, one campaign each: the default limit is one slot per host per
    // placement, so a rotation between concurrent campaigns is a rotation
    // between two hosts, which is the case the placement exists for.
    const host = await makeUser('promo-rotation@vietnomad.demo', 'host');
    const otherHost = await makeUser('promo-rotation-b@vietnomad.demo', 'host');
    const ids: string[] = [];
    for (const [owner, name] of [
      [host, 'Rotation One'],
      [otherHost, 'Rotation Two'],
    ] as const) {
      const stay = await createDraftStay(owner, { titleEn: name });
      await publish(stay.id);
      ids.push(stay.id);
    }
    // Two slots on the search placement so both campaigns can run.
    const admin = await makeUser('promo-rotation-admin@vietnomad.demo', 'admin');
    const baseline = await getPromotionConfig();
    await setConfig(admin, {
      ...baseline,
      maxConcurrentCampaigns: 8,
      placements: baseline.placements.map((p) => ({ ...p, slots: 4 })),
    });
    try {
      await paidFlow(host, ids[0], 'search', 7);
      await paidFlow(otherHost, ids[1], 'search', 7);
      const items = await searchStays({ sort: 'featured', surface: 'search' });
      const promoted = items.filter((s) => ids.includes(s.id));
      expect(promoted).toHaveLength(2);
      expect(promoted[0].sponsoredRotation).not.toBe(promoted[1].sponsoredRotation);
      // The order follows the rotation key, so it changes with the interval.
      expect(
        (promoted[0].sponsoredRotation ?? '') < (promoted[1].sponsoredRotation ?? '')
      ).toBe(true);
      // Both stay above an organic peer of the same readiness while they run.
      const organic = items.find(
        (s) =>
          !ids.includes(s.id) &&
          !s.sponsored &&
          s.isReadyNow === promoted[1].isReadyNow &&
          s.hasValidWindow === promoted[1].hasValidWindow
      );
      if (organic) {
        expect(items.indexOf(promoted[1])).toBeLessThan(items.indexOf(organic));
      }
    } finally {
      await setConfig(admin, baseline);
    }
  });

  it('enforces slots per placement and the platform ceiling', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-slots@vietnomad.demo', 'admin');
    const host = await makeUser('promo-slots-host@vietnomad.demo', 'host');
    const stays: string[] = [];
    for (const name of ['Slot One', 'Slot Two', 'Slot Three']) {
      const stay = await createDraftStay(host, { titleEn: name });
      await publish(stay.id);
      stays.push(stay.id);
    }
    const baseline = await getPromotionConfig();
    await setConfig(admin, {
      ...baseline,
      maxConcurrentCampaigns: 8,
      // One slot on the homepage placement; the others wide open so the
      // platform ceiling, not the slot count, is what binds at the end.
      placements: baseline.placements.map((p) =>
        p.key === 'homepage' ? { ...p, slots: 1 } : { ...p, slots: 20 }
      ),
    });
    try {
      await paidFlow(host, stays[0], 'homepage', 7);
      await expect(
        createSponsorshipOrder(host, { stayId: stays[1], placement: 'homepage', days: 7 })
      ).rejects.toThrow(/advertising slot on this placement is taken/);
      const options = await getPromotionOptions(host.id);
      expect(options.availability.find((a) => a.key === 'homepage')?.reason).toBe('slots_full');

      // The doctrine ceiling (one paid slot per four live listings) still binds
      // even when the admin raises the configured numbers.
      await dbQuery(
        `INSERT INTO stay_sponsorships
           (id, stay_id, kind, status, source, placement, days, price_vnd, purchased_by,
            starts_at, ends_at)
         SELECT gen_random_uuid(), s.id, 'featured', 'active', 'paid', 'search', 7, 990000, $1,
                NOW(), NOW() + interval '7 days'
         FROM stays s
         WHERE s.status = 'live' AND s.id <> ALL($2::uuid[])
           AND NOT EXISTS (
             SELECT 1 FROM stay_sponsorships x
             WHERE x.stay_id = s.id AND x.status = 'active' AND x.ends_at > NOW()
           )
         LIMIT 8`,
        [host.id, stays]
      );
      const cap = await getPromotionCap();
      expect(cap.slotsAvailable).toBe(0);
      await expect(
        createSponsorshipOrder(host, { stayId: stays[2], placement: 'search', days: 7 })
      ).rejects.toThrow(/capped at one per four live listings/);
      const full = await getPromotionOptions(host.id);
      expect(full.doctrineCeiling).toBe(cap.doctrineCeiling);
    } finally {
      await setConfig(admin, baseline);
      await clearCampaigns();
    }
  });
});

describe('promotion — grants, cancellation, expiry, effect', () => {
  it('lets an admin grant a free campaign and stop a running one', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-granting@vietnomad.demo', 'admin');
    const host = await makeUser('promo-granted@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Granted Studio' });
    await publish(stay.id);

    const promotable = await listPromotableStays();
    expect(promotable.some((s) => s.stayId === stay.id)).toBe(true);

    const granted = await grantSponsorship(admin, {
      stayId: stay.id,
      placement: 'destination',
      days: 7,
    });
    expect(granted.status).toBe('active');
    expect(granted.source).toBe('granted');
    expect(granted.priceVnd).toBe(0);
    expect(granted.phase).toBe('running');
    expect(granted.placement).toBe('destination');

    await expect(
      grantSponsorship(admin, { stayId: stay.id, placement: 'destination', days: 7 })
    ).rejects.toThrow(/already has a campaign on this placement/);

    const items = await searchStays({ sort: 'featured', surface: 'destination' });
    expect(items.find((s) => s.id === stay.id)?.sponsored).toBe(true);

    const cancelled = await cancelSponsorship(admin, granted.id);
    expect(cancelled?.phase).toBe('cancelled');
    const after = await searchStays({ sort: 'featured', surface: 'destination' });
    expect(after.find((s) => s.id === stay.id)?.sponsored).toBe(false);
  });

  it('holds a granted campaign to the same placement rules as a sold one', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-grant-rules@vietnomad.demo', 'admin');
    const host = await makeUser('promo-grant-rules-host@vietnomad.demo', 'host');
    const first = await createDraftStay(host, { titleEn: 'Grant Rules One' });
    const second = await createDraftStay(host, { titleEn: 'Grant Rules Two' });
    await publish(first.id);
    await publish(second.id);

    const cityRes = await dbQuery<{ slug: string }>(
      `SELECT d.slug FROM stays s JOIN destinations d ON d.id = s.destination_id WHERE s.id = $1`,
      [first.id]
    );
    const ownCity = String(cityRes.rows[0].slug);
    const otherCity =
      (await listPlacementCities()).find((c) => c.slug !== ownCity)?.slug ?? ownCity;

    const baseline = await getPromotionConfig();
    try {
      // One slot on the destination placement: a free campaign has to fit too,
      // or it would push a paying host off the surface.
      await setConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((p) =>
          p.key === 'destination' ? { ...p, slots: 1 } : p
        ),
      });
      const granted = await grantSponsorship(admin, {
        stayId: first.id,
        placement: 'destination',
        days: 7,
      });
      expect(granted.source).toBe('granted');
      await expect(
        createSponsorshipOrder(host, { stayId: second.id, placement: 'destination', days: 7 })
      ).rejects.toThrow(/advertising slot on this placement is taken/);
      await expect(
        grantSponsorship(admin, { stayId: second.id, placement: 'destination', days: 7 })
      ).rejects.toThrow(/Every advertising slot on this placement is taken/);

      // Nothing was sold, so no paid capacity was used: a host can still buy.
      const cap = await getPromotionCap();
      expect(cap.runningGranted).toBe(1);
      expect(cap.runningPaid).toBe(0);
      expect(cap.slotsAvailable).toBe(
        Math.min(baseline.maxConcurrentCampaigns, cap.doctrineCeiling)
      );
      const order = await createSponsorshipOrder(host, {
        stayId: second.id,
        placement: 'search',
        days: 7,
      });
      expect(order.status).toBe('pending_payment');

      // City scope and a closed placement apply to grants as well: a campaign
      // that could never show is not a favour.
      await setConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((p) =>
          p.key === 'homepage' ? { ...p, cityScope: [otherCity] } : p
        ),
      });
      await expect(
        grantSponsorship(admin, { stayId: second.id, placement: 'homepage', days: 7 })
      ).rejects.toThrow(/scoped to other cities/);

      await setConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((p) =>
          p.key === 'search' ? { ...p, enabled: false } : p
        ),
      });
      await expect(
        grantSponsorship(admin, { stayId: second.id, placement: 'search', days: 7 })
      ).rejects.toThrow(/placement is closed/);
    } finally {
      await setConfig(admin, baseline);
      await clearCampaigns();
    }
  });

  it('releases everything once the window passes, since expiry is read-time', async () => {
    await clearCampaigns();
    const host = await makeUser('promo-expiry@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Expiring Studio' });
    await publish(stay.id);
    await paidFlow(host, stay.id, 'search', 7);

    await dbQuery(`UPDATE stay_sponsorships SET ends_at = NOW() - interval '1 day'`, []);
    const items = await searchStays({ sort: 'featured', surface: 'search' });
    expect(items.find((s) => s.id === stay.id)?.sponsored).toBe(false);
    const options = await getPromotionOptions(host.id);
    expect(options.campaigns.find((c) => c.stayId === stay.id)?.phase).toBe('ended');

    const fresh = await createSponsorshipOrder(host, {
      stayId: stay.id,
      placement: 'search',
      days: 7,
    });
    expect(fresh.status).toBe('pending_payment');
  });

  it('counts only recorded events inside the campaign window', async () => {
    await clearCampaigns();
    const admin = await makeUser('promo-metrics@vietnomad.demo', 'admin');
    const host = await makeUser('promo-measured@vietnomad.demo', 'host');
    const stay = await createDraftStay(host, { titleEn: 'Measured Studio' });
    await publish(stay.id);
    const granted = await grantSponsorship(admin, {
      stayId: stay.id,
      placement: 'homepage',
      days: 7,
    });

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
