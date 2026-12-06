/**
 * Advertising analytics (owner plan 2026-12-06, item 1).
 *
 * What these tests hold in place:
 *  - the card the storefront serves carries the campaign it is an ad for, and
 *    only on the surface that campaign was bought for;
 *  - an advertising event is stored with its campaign only when the platform
 *    really served that campaign — a claim that fails verification is kept as
 *    the organic event it looks like, never as advertising;
 *  - duplicate beacons collapse, at the API and at the storage level;
 *  - internal sessions (staff, admin, the host console and its preview) are
 *    outside every advertising number;
 *  - campaign effect splits what the ad did from what the listing had anyway,
 *    and a booking inside the window is never counted as an advertising result;
 *  - a period the platform could not measure reports as unmeasured, not zero;
 *  - one host may not take a whole placement, and two hosts racing for the last
 *    slot produce exactly one order.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { createDraftStay } from '@/modules/host';
import { searchStays } from '@/modules/catalog';
import { POST as trackRoutePost } from '@/app/api/track/route';
import {
  ADVERTISING_MEASUREMENT_SINCE,
  advertisingByPlacement,
  resolveAdvertisingClaim,
} from '@/modules/ad-events';
import {
  campaignMetrics,
  createSponsorshipOrder,
  getPromotionOptions,
  grantSponsorship,
} from '@/modules/sponsorships';
import { getPromotionConfig, updatePromotionConfig } from '@/modules/platform-settings';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'stayora-ads-'));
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
     VALUES ($1, $2, 'test-hash', 'Ads Test', $3, 'VN', NULL)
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

/** Live, bookable, and promotable: rooms plus the declarations a guest needs. */
async function publishPromotable(host: SessionUser, title: string): Promise<string> {
  const stay = await createDraftStay(host, { titleEn: title });
  await dbQuery(
    `UPDATE stays SET status = 'live', area_sqm = 45,
            living_costs = '{"electricity": 3500}'::jsonb
     WHERE id = $1`,
    [stay.id]
  );
  return stay.id;
}

async function clearCampaigns(): Promise<void> {
  await dbQuery(
    `UPDATE stay_sponsorships
     SET status = 'cancelled', ends_at = NOW() - interval '1 day', cancelled_at = NOW()`
  );
  await dbQuery(`DELETE FROM attribution_events`);
}

/** A running campaign, granted the way the platform grants one: active now. */
async function runningCampaign(
  admin: SessionUser,
  stayId: string,
  placement: 'homepage' | 'search' | 'destination',
  days = 7
): Promise<string> {
  const granted = await grantSponsorship(admin, { stayId, placement, days });
  return granted.id;
}

function track(body: Record<string, unknown>) {
  return trackRoutePost(
    new NextRequest('http://localhost/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

async function events(stayId: string) {
  const res = await dbQuery<{
    event_name: string;
    placement: string;
    sponsorship_id: string | null;
    is_internal: boolean;
  }>(
    `SELECT event_name, placement, sponsorship_id, is_internal
     FROM attribution_events WHERE stay_id = $1 ORDER BY created_at ASC`,
    [stayId]
  );
  return res.rows;
}

describe('the served card names its campaign', () => {
  it('carries the campaign id on the surface it was bought for, and nowhere else', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-card-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-card-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Card Campaign Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    const search = await searchStays({ sort: 'featured', surface: 'search' });
    const card = search.find((s) => s.id === stayId);
    expect(card?.sponsored).toBe(true);
    expect(card?.sponsoredId).toBe(sponsorshipId);

    // The same listing on another surface is an organic card: the campaign was
    // sold for the search placement only.
    const home = await searchStays({ sort: 'featured', surface: 'homepage' });
    const homeCard = home.find((s) => s.id === stayId);
    expect(homeCard?.sponsored).toBe(false);
    expect(homeCard?.sponsoredId ?? null).toBeNull();

    // No surface at all means no placement, so nothing is an advertisement.
    const plain = await searchStays({ sort: 'featured' });
    expect(plain.find((s) => s.id === stayId)?.sponsoredId ?? null).toBeNull();
  });
});

describe('an advertising event is stored only when the claim is real', () => {
  it('records the campaign, the placement and the listing for a served ad', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-claim-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-claim-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Claim Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    const claim = await resolveAdvertisingClaim({
      eventName: 'ad_impression',
      stayId,
      placement: 'homepage',
      sponsorshipId,
    });
    expect(claim).toEqual({ sponsorshipId, placement: 'homepage' });

    const session = `ses_${crypto.randomUUID().slice(0, 8)}`;
    const res = (await (
      await track({
        sessionKey: session,
        eventName: 'ad_impression',
        stayId,
        placement: 'homepage',
        sponsorshipId,
        landingPath: '/',
        dedupeKey: `adi:homepage:${sponsorshipId}:${stayId}:${session}:/`,
      })
    ).json()) as { ok: boolean; advertising?: boolean };
    expect(res.ok).toBe(true);
    expect(res.advertising).toBe(true);

    const rows = await events(stayId);
    expect(rows).toHaveLength(1);
    expect(rows[0].event_name).toBe('ad_impression');
    expect(rows[0].placement).toBe('homepage');
    expect(rows[0].sponsorship_id).toBe(sponsorshipId);
    expect(rows[0].is_internal).toBe(false);
  });

  it('keeps a claim it cannot verify as the organic event it looks like', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-spoof-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-spoof-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Spoof Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');
    const session = `ses_${crypto.randomUUID().slice(0, 8)}`;

    // A guest cannot claim the homepage placement for a search campaign.
    const wrongPlacement = await resolveAdvertisingClaim({
      eventName: 'ad_impression',
      stayId,
      placement: 'homepage',
      sponsorshipId,
    });
    expect(wrongPlacement).toBeNull();

    // Nor invent a campaign id, nor name another listing's campaign.
    expect(
      await resolveAdvertisingClaim({
        eventName: 'ad_click',
        stayId,
        placement: 'search',
        sponsorshipId: crypto.randomUUID(),
      })
    ).toBeNull();

    await track({
      sessionKey: session,
      eventName: 'ad_click',
      stayId,
      placement: 'homepage',
      sponsorshipId,
      landingPath: '/stays',
      dedupeKey: `adc:homepage:${sponsorshipId}:${stayId}:${session}:1`,
    });

    const rows = await events(stayId);
    expect(rows).toHaveLength(1);
    // The event is kept — a click really happened — but it is not advertising.
    expect(rows[0].event_name).toBe('ad_click');
    expect(rows[0].placement).toBe('');
    expect(rows[0].sponsorship_id).toBeNull();
  });

  it('accepts a click-through that lands just after the window closes', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-grace-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-grace-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Grace Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'destination', 7);
    // The window closed ten minutes ago: the guest clicked before it did.
    await dbQuery(`UPDATE stay_sponsorships SET ends_at = NOW() - interval '10 minutes' WHERE id = $1`, [
      sponsorshipId,
    ]);

    expect(
      await resolveAdvertisingClaim({
        eventName: 'ad_impression',
        stayId,
        placement: 'destination',
        sponsorshipId,
      })
    ).toBeNull();
    expect(
      await resolveAdvertisingClaim({
        eventName: 'host_website_click',
        stayId,
        placement: 'destination',
        sponsorshipId,
      })
    ).toEqual({ sponsorshipId, placement: 'destination' });

    // Three days later it is not the campaign's doing any more.
    await dbQuery(`UPDATE stay_sponsorships SET ends_at = NOW() - interval '3 days' WHERE id = $1`, [
      sponsorshipId,
    ]);
    expect(
      await resolveAdvertisingClaim({
        eventName: 'host_website_click',
        stayId,
        placement: 'destination',
        sponsorshipId,
      })
    ).toBeNull();
  });
});

describe('duplicate and internal traffic', () => {
  it('collapses a repeated beacon, and the storage layer enforces it too', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-dedupe-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-dedupe-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Dedupe Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');
    const session = `ses_${crypto.randomUUID().slice(0, 8)}`;
    const payload = {
      sessionKey: session,
      eventName: 'ad_impression',
      stayId,
      placement: 'search',
      sponsorshipId,
      landingPath: '/stays',
      dedupeKey: `adi:search:${sponsorshipId}:${stayId}:${session}:/stays`,
    };

    const first = (await (await track(payload)).json()) as { ok: boolean; deduplicated?: boolean };
    const second = (await (await track(payload)).json()) as { ok: boolean; deduplicated?: boolean };
    expect(first.ok).toBe(true);
    expect(second.deduplicated).toBe(true);
    expect(await events(stayId)).toHaveLength(1);

    // Two beacons in flight cannot both pass the read-then-write check, because
    // the dedupe key is unique in the database and the loser is reported as a
    // duplicate instead of an error.
    const raced = `adi:search:${sponsorshipId}:${stayId}:race:${crypto.randomUUID()}`;
    const racePayload = { ...payload, dedupeKey: raced };
    await dbQuery(
      `INSERT INTO attribution_events (id, session_key, event_name, stay_id, placement, sponsorship_id, dedupe_key)
       VALUES (gen_random_uuid(), $1, 'ad_impression', $2, 'search', $3, $4)`,
      [session, stayId, sponsorshipId, raced]
    );
    const late = (await (await track(racePayload)).json()) as { ok: boolean; deduplicated?: boolean };
    expect(late.ok).toBe(true);
    expect(late.deduplicated).toBe(true);

    await expect(
      dbQuery(
        `INSERT INTO attribution_events (id, session_key, event_name, stay_id, dedupe_key)
         VALUES (gen_random_uuid(), $1, 'ad_click', $2, $3)`,
        [session, stayId, raced]
      )
    ).rejects.toThrow();
  });

  it('keeps the host console and its preview out of the advertising numbers', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-internal-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-internal-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Internal Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    // A host looking at their own preview sits on /host, so the tracker marks
    // the session internal; the console then reports no advertising for it.
    await track({
      sessionKey: `ses_host_${crypto.randomUUID().slice(0, 6)}`,
      eventName: 'ad_impression',
      stayId,
      placement: 'homepage',
      sponsorshipId,
      landingPath: '/host/promotion/new',
      dedupeKey: `adi:host:${sponsorshipId}:${crypto.randomUUID()}`,
    });
    // A guest really seeing the card on the home page.
    await track({
      sessionKey: `ses_guest_${crypto.randomUUID().slice(0, 6)}`,
      eventName: 'ad_impression',
      stayId,
      placement: 'homepage',
      sponsorshipId,
      landingPath: '/',
      dedupeKey: `adi:guest:${sponsorshipId}:${crypto.randomUUID()}`,
    });

    const rows = await events(stayId);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.is_internal)).toHaveLength(1);

    const metrics = await campaignMetrics(sponsorshipId);
    expect(metrics.impressions).toBe(1);

    const totals = await advertisingByPlacement({ range: '7d', hostId: host.id });
    expect(totals.find((row) => row.placement === 'homepage')?.impressions).toBe(1);
  });
});

describe('what a campaign is reported to have done', () => {
  it('splits ad-driven from organic views and never claims a booking', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-metrics-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-metrics-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Metrics Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');
    const session = `ses_${crypto.randomUUID().slice(0, 8)}`;

    const send = (eventName: string, extra: Record<string, unknown> = {}, key: string = crypto.randomUUID()) =>
      track({
        sessionKey: `${session}:${key}`,
        eventName,
        stayId,
        landingPath: '/stays',
        dedupeKey: `${eventName}:${key}`,
        ...extra,
      });

    await send('ad_impression', { placement: 'search', sponsorshipId }, 'i1');
    await send('ad_impression', { placement: 'search', sponsorshipId }, 'i2');
    await send('ad_impression', { placement: 'search', sponsorshipId }, 'i3');
    await send('ad_impression', { placement: 'search', sponsorshipId }, 'i4');
    await send('ad_click', { placement: 'search', sponsorshipId }, 'c1');
    await send('host_website_click', { placement: 'search', sponsorshipId }, 'w1');
    // The detail view the click led to, and one that arrived on its own.
    await send('stay_view', { placement: 'search', sponsorshipId }, 'v-ad');
    await send('stay_view', {}, 'v-organic');

    const metrics = await campaignMetrics(sponsorshipId);
    expect(metrics.impressions).toBe(4);
    expect(metrics.adClicks).toBe(1);
    expect(metrics.ctrPct).toBe(25);
    expect(metrics.websiteClicks).toBe(1);
    expect(metrics.attributedStayViews).toBe(1);
    expect(metrics.organicStayViews).toBe(1);
    expect(metrics.stayViews).toBe(2);
    // A booking inside the window stays a booking inside the window.
    expect(metrics.bookings).toBe(0);
    expect(JSON.stringify(metrics)).not.toMatch(/attributedBookings|adBookings/);
  });

  it('reports a window it could not have measured as unmeasured, not as zero', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-old-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-old-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Old Campaign Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage', 7);
    // The whole window sits before advertising measurement existed.
    const before = new Date(ADVERTISING_MEASUREMENT_SINCE.getTime() - 20 * 86_400_000);
    await dbQuery(
      `UPDATE stay_sponsorships
       SET starts_at = $2::timestamptz - interval '7 days', ends_at = $2::timestamptz
       WHERE id = $1`,
      [sponsorshipId, before.toISOString()]
    );

    const metrics = await campaignMetrics(sponsorshipId);
    expect(metrics.measured).toBe(false);
    expect(metrics.impressions).toBeNull();
    expect(metrics.adClicks).toBeNull();
    expect(metrics.ctrPct).toBeNull();
    expect(metrics.websiteClicks).toBeNull();
    expect(metrics.attributedStayViews).toBeNull();
  });

  it('totals per placement, per period, for one host and for the platform', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-totals-admin@vietnomad.demo', 'admin');
    const hostA = await makeUser('ads-totals-a@vietnomad.demo', 'host');
    const hostB = await makeUser('ads-totals-b@vietnomad.demo', 'host');
    const stayA = await publishPromotable(hostA, 'Totals Studio A');
    const stayB = await publishPromotable(hostB, 'Totals Studio B');
    const campaignA = await runningCampaign(admin, stayA, 'homepage');
    const campaignB = await runningCampaign(admin, stayB, 'search');

    await track({
      sessionKey: `ses_a_${crypto.randomUUID().slice(0, 6)}`,
      eventName: 'ad_impression',
      stayId: stayA,
      placement: 'homepage',
      sponsorshipId: campaignA,
      landingPath: '/',
      dedupeKey: `adi:a:${crypto.randomUUID()}`,
    });
    await track({
      sessionKey: `ses_b_${crypto.randomUUID().slice(0, 6)}`,
      eventName: 'ad_click',
      stayId: stayB,
      placement: 'search',
      sponsorshipId: campaignB,
      landingPath: '/stays',
      dedupeKey: `adc:b:${crypto.randomUUID()}`,
    });

    const platform = await advertisingByPlacement({ range: '30d' });
    expect(platform.find((row) => row.placement === 'homepage')?.impressions).toBe(1);
    expect(platform.find((row) => row.placement === 'homepage')?.adClicks).toBe(0);
    expect(platform.find((row) => row.placement === 'search')?.adClicks).toBe(1);
    expect(platform.find((row) => row.placement === 'destination')?.impressions).toBe(0);
    expect(platform.every((row) => row.campaigns >= 0)).toBe(true);

    const onlyA = await advertisingByPlacement({ range: '30d', hostId: hostA.id });
    expect(onlyA.find((row) => row.placement === 'homepage')?.impressions).toBe(1);
    // Host A never advertised on the search placement, so nothing of B's shows.
    expect(onlyA.find((row) => row.placement === 'search')?.adClicks).toBe(0);
  });
});

describe('distribution control', () => {
  it('stops one host taking a whole placement, until the admin allows it', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-limit-admin@vietnomad.demo', 'admin');
    const greedy = await makeUser('ads-limit-greedy@vietnomad.demo', 'host');
    const other = await makeUser('ads-limit-other@vietnomad.demo', 'host');
    const first = await publishPromotable(greedy, 'Limit Studio One');
    const second = await publishPromotable(greedy, 'Limit Studio Two');
    const peer = await publishPromotable(other, 'Limit Studio Peer');

    const baseline = await getPromotionConfig();
    await updatePromotionConfig(admin, {
      ...baseline,
      maxConcurrentCampaigns: 20,
      placements: baseline.placements.map((p) =>
        p.key === 'search' ? { ...p, enabled: true, slots: 4, maxPerHost: 1 } : { ...p, slots: 4 }
      ),
    });

    try {
      await createSponsorshipOrder(greedy, { stayId: first, placement: 'search', days: 7 });
      // The second listing of the same host is refused on the same placement.
      await expect(
        createSponsorshipOrder(greedy, { stayId: second, placement: 'search', days: 7 })
      ).rejects.toThrow(/at most 1 campaign/);
      // Another host still gets a slot on the same placement.
      await expect(
        createSponsorshipOrder(other, { stayId: peer, placement: 'search', days: 7 })
      ).resolves.toBeTruthy();

      // The console states the limit before the host is refused by the server.
      const options = await getPromotionOptions(greedy.id);
      const search = options.availability.find((row) => row.key === 'search');
      expect(search?.maxPerHost).toBe(1);
      expect(search?.hostRunning).toBe(1);
      expect(search?.sellable).toBe(false);
      expect(search?.reason).toBe('host_limit_full');

      // Raising the limit is the admin's decision, and it takes effect at once.
      const raised = await getPromotionConfig();
      await updatePromotionConfig(admin, {
        ...raised,
        placements: raised.placements.map((p) =>
          p.key === 'search' ? { ...p, maxPerHost: 2 } : p
        ),
      });
      await expect(
        createSponsorshipOrder(greedy, { stayId: second, placement: 'search', days: 7 })
      ).resolves.toBeTruthy();
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });

  it('gives the last slot to exactly one of two hosts buying at the same instant', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-race-admin@vietnomad.demo', 'admin');
    const hostA = await makeUser('ads-race-a@vietnomad.demo', 'host');
    const hostB = await makeUser('ads-race-b@vietnomad.demo', 'host');
    const stayA = await publishPromotable(hostA, 'Race Studio A');
    const stayB = await publishPromotable(hostB, 'Race Studio B');

    const baseline = await getPromotionConfig();
    await updatePromotionConfig(admin, {
      ...baseline,
      maxConcurrentCampaigns: 20,
      placements: baseline.placements.map((p) =>
        p.key === 'homepage' ? { ...p, enabled: true, slots: 1, maxPerHost: 1 } : { ...p, slots: 4 }
      ),
    });

    try {
      const outcomes = await Promise.allSettled([
        createSponsorshipOrder(hostA, { stayId: stayA, placement: 'homepage', days: 7 }),
        createSponsorshipOrder(hostB, { stayId: stayB, placement: 'homepage', days: 7 }),
      ]);
      const won = outcomes.filter((o) => o.status === 'fulfilled');
      expect(won.length).toBe(1);
      const rows = await dbQuery<{ id: string }>(
        `SELECT id FROM stay_sponsorships WHERE placement = 'homepage' AND status = 'pending_payment'`
      );
      expect(rows.rows).toHaveLength(1);
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });

  it('stores one unpaid order when the same listing is submitted twice at once', async () => {
    await clearCampaigns();
    const admin = await makeUser('ads-double-admin@vietnomad.demo', 'admin');
    const host = await makeUser('ads-double-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Double Order Studio');
    const baseline = await getPromotionConfig();
    await updatePromotionConfig(admin, {
      ...baseline,
      maxConcurrentCampaigns: 20,
      placements: baseline.placements.map((p) => ({ ...p, slots: 4, maxPerHost: 2 })),
    });

    try {
      const outcomes = await Promise.allSettled([
        createSponsorshipOrder(host, { stayId, placement: 'destination', days: 7 }),
        createSponsorshipOrder(host, { stayId, placement: 'destination', days: 7 }),
      ]);
      // One order is created, the other either reuses it or is refused by the
      // unique index: never two unpaid orders for one listing and placement.
      expect(outcomes.filter((o) => o.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
      const rows = await dbQuery<{ id: string }>(
        `SELECT id FROM stay_sponsorships
         WHERE stay_id = $1 AND placement = 'destination' AND status = 'pending_payment'`,
        [stayId]
      );
      expect(rows.rows).toHaveLength(1);
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });
});
