/**
 * Campaign delivery integrity (owner plan 2026-12-06, item 2).
 *
 * A host pays for a placement. What these tests hold in place is the promise
 * that goes with that payment:
 *  - every campaign that is supposed to be running is checked against the facts
 *    that decide whether its listing can appear on the placement bought, and a
 *    campaign that cannot be delivered is reported with the cause observed;
 *  - the cause is named honestly, so a host is never blamed for the platform's
 *    own fault and the platform is never told a host broke something they did
 *    not break;
 *  - a listing that is merely sold out is not a broken campaign: the probe is
 *    undated, so "no free night this week" never looks like "not delivered";
 *  - the check reports and tells. It never pauses a campaign, never adds or
 *    removes a day, and never moves money — those are decisions that wait for
 *    the owner's approval of docs/PROMOTION_LIFECYCLE_PROPOSAL.md;
 *  - one unresolved problem is one alert, announced once to the host and once
 *    to the admins, and closed when the campaign delivers again.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { createDraftStay } from '@/modules/host';
import { searchStays } from '@/modules/catalog';
import { grantSponsorship } from '@/modules/sponsorships';
import { getPromotionConfig, updatePromotionConfig } from '@/modules/platform-settings';
import {
  auditCampaignDelivery,
  listOpenDeliveryAlerts,
  notifyDeliveryAlerts,
  type DeliveryAlert,
} from '@/modules/promotion-integrity';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'stayora-delivery-'));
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
     VALUES ($1, $2, 'test-hash', 'Delivery Test', $3, 'VN', NULL)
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

/** Live, bookable and promotable: rooms plus the declarations a guest needs. */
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

/**
 * Every campaign of this fixture set is torn down between tests, so a cause
 * observed in one test cannot leak into the next one's alert list.
 */
async function clearCampaigns(): Promise<void> {
  await dbQuery(
    `UPDATE stay_sponsorships
     SET status = 'cancelled', ends_at = NOW() - interval '1 day', cancelled_at = NOW()`
  );
  await dbQuery(`DELETE FROM promotion_delivery_alerts`);
}

async function campaignRow(sponsorshipId: string) {
  const res = await dbQuery<{
    [key: string]: unknown;
    status: string;
    price_vnd: string | number;
    source: string;
    starts_at: string | Date;
    ends_at: string | Date;
  }>(
    `SELECT status, price_vnd, source, starts_at, ends_at FROM stay_sponsorships WHERE id = $1`,
    [sponsorshipId]
  );
  return res.rows[0]!;
}

/** Promotion payments and refund requests: what "moving money" would leave. */
async function moneyRows(): Promise<string> {
  const [payments, refunds] = await Promise.all([
    dbQuery<{ n: string | number }>(
      `SELECT count(*) AS n FROM payment_transactions WHERE purpose = 'stay_sponsorship'`
    ),
    dbQuery<{ n: string | number }>(`SELECT count(*) AS n FROM refund_requests`),
  ]);
  return `${payments.rows[0]!.n}/${refunds.rows[0]!.n}`;
}

async function openAlerts(sponsorshipId: string): Promise<DeliveryAlert[]> {
  const all = await listOpenDeliveryAlerts();
  return all.filter((alert) => alert.sponsorshipId === sponsorshipId);
}

describe('a campaign that can be delivered is left alone', () => {
  it('raises nothing while the listing really shows on the placement bought', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-ok-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-ok-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Delivered Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    const audit = await auditCampaignDelivery();
    expect(audit.campaignsChecked).toBe(1);
    expect(audit.delivering).toBe(1);
    expect(audit.alertsRaised).toHaveLength(0);
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(0);

    // And the surface agrees: the card is served as this campaign's ad.
    const surface = await searchStays({ sort: 'featured', surface: 'search' });
    const card = surface.find((item) => item.id === stayId);
    expect(card?.sponsored).toBe(true);
    expect(card?.sponsoredId).toBe(sponsorshipId);
  });

  it('closes the alert of a campaign that delivers again', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-heal-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-heal-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Healing Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);
    await auditCampaignDelivery();
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(1);

    // The host publishes again. The next check finds the campaign delivering and
    // closes the alert, so the console shows the present and not a fixed past.
    await dbQuery(`UPDATE stays SET status = 'live' WHERE id = $1`, [stayId]);
    const second = await auditCampaignDelivery();
    expect(second.delivering).toBe(1);
    expect(second.alertsResolved).toBe(1);
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(0);
  });

  it('keeps one alert per campaign and cause, counting how often it was seen', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-twice-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-twice-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Repeat Alert Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'destination');
    await dbQuery(`UPDATE stays SET status = 'archived' WHERE id = $1`, [stayId]);

    const first = await auditCampaignDelivery();
    const second = await auditCampaignDelivery();
    expect(first.alertsRaised).toHaveLength(1);
    expect(second.alertsRaised).toHaveLength(1);
    expect(second.alertsRaised[0]!.id).toBe(first.alertsRaised[0]!.id);

    const alerts = await openAlerts(sponsorshipId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.occurrences).toBe(2);
    expect(alerts[0]!.cause).toBe('host_stopped_showing');
  });
});

describe('a campaign that cannot be delivered says why', () => {
  it('names the host taking the listing off the market', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-off-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-off-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Off Market Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);
    const audit = await auditCampaignDelivery();

    expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['host_stopped_showing']);
    const alert = audit.alertsRaised[0]!;
    expect(alert.sponsorshipId).toBe(sponsorshipId);
    expect(alert.stayStatus).toBe('paused');
    expect(alert.placement).toBe('search');
    expect(alert.rooms).toBeGreaterThan(0);
    expect(alert.detailEn).toContain('paused');
    expect(alert.detailVi.length).toBeGreaterThan(0);
    expect(alert.hostEmail).toBe('delivery-off-host@vietnomad.demo');
  });

  it('names moderation taking the listing down, with the reason it recorded', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-mod-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-mod-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Suspended Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    await dbQuery(
      `UPDATE stays SET status = 'suspended', moderation_reason = $2 WHERE id = $1`,
      [stayId, 'photos did not match the listing']
    );
    const audit = await auditCampaignDelivery();

    expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['suspended_for_violation']);
    expect(audit.alertsRaised[0]!.sponsorshipId).toBe(sponsorshipId);
    expect(audit.alertsRaised[0]!.detailEn).toContain('photos did not match the listing');
  });

  it('names a listing with nothing on sale, which cannot appear in guest results', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-sale-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-sale-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Nothing On Sale Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    await dbQuery(`UPDATE stay_packages SET is_listed = FALSE WHERE stay_id = $1`, [stayId]);
    const audit = await auditCampaignDelivery();

    expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['no_room_or_package']);
    expect(audit.alertsRaised[0]!.sponsorshipId).toBe(sponsorshipId);
    expect(audit.alertsRaised[0]!.listedPackages).toBe(0);
    // The listing is still published, so the cause is what is on sale, not status.
    expect(audit.alertsRaised[0]!.stayStatus).toBe('live');
  });

  it('names a placement the platform closed', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-closed-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-closed-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Closed Placement Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'destination');

    const baseline = await getPromotionConfig();
    try {
      await updatePromotionConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((placement) =>
          placement.key === 'destination' ? { ...placement, enabled: false } : placement
        ),
      });
      const audit = await auditCampaignDelivery();
      expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['placement_discontinued']);
      expect(audit.alertsRaised[0]!.sponsorshipId).toBe(sponsorshipId);
      expect(audit.alertsRaised[0]!.detailEn).toContain('switched off');
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });

  it('names a placement that has no slot left to sell', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-noslot-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-noslot-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'No Slot Studio');
    await runningCampaign(admin, stayId, 'homepage');

    const baseline = await getPromotionConfig();
    try {
      await updatePromotionConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((placement) =>
          placement.key === 'homepage' ? { ...placement, slots: 0 } : placement
        ),
      });
      const audit = await auditCampaignDelivery();
      expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['placement_discontinued']);
      expect(audit.alertsRaised[0]!.detailEn).toContain('0 slots');
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });

  it('names a placement whose city scope no longer covers the listing', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-scope-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-scope-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Out Of Scope Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    const slug = await dbQuery<{ slug: string }>(
      `SELECT d.slug FROM stays s JOIN destinations d ON d.id = s.destination_id WHERE s.id = $1`,
      [stayId]
    );
    const city = String(slug.rows[0]!.slug);

    const baseline = await getPromotionConfig();
    try {
      // A scope that still contains the listing's own city is not a problem.
      await updatePromotionConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((placement) =>
          placement.key === 'search' ? { ...placement, cityScope: [city] } : placement
        ),
      });
      const inScope = await auditCampaignDelivery();
      expect(inScope.alertsRaised).toHaveLength(0);

      // Narrowing the placement to another city is: the campaign was sold for a
      // surface that no longer serves this listing.
      await updatePromotionConfig(admin, {
        ...baseline,
        placements: baseline.placements.map((placement) =>
          placement.key === 'search'
            ? { ...placement, cityScope: [`${city}-not-this-one`] }
            : placement
        ),
      });
      const outOfScope = await auditCampaignDelivery();
      expect(outOfScope.alertsRaised.map((alert) => alert.cause)).toEqual([
        'placement_scope_changed',
      ]);
      expect(outOfScope.alertsRaised[0]!.sponsorshipId).toBe(sponsorshipId);
      expect(outOfScope.alertsRaised[0]!.detailEn).toContain(city);
    } finally {
      await updatePromotionConfig(admin, baseline);
    }
  });
});

describe('what the storefront itself decides', () => {
  it('does not audit a campaign whose window has not begun', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-sched-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-sched-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Scheduled Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    // A scheduled campaign: paid, active, and meant to be invisible until its
    // start date. The storefront only serves a campaign inside its window, so
    // auditing this one would blame the platform for doing what was sold.
    await dbQuery(
      `UPDATE stay_sponsorships
       SET starts_at = NOW() + interval '5 days', ends_at = NOW() + interval '12 days'
       WHERE id = $1`,
      [sponsorshipId]
    );

    const audit = await auditCampaignDelivery();
    expect(audit.campaignsChecked).toBe(0);
    expect(audit.alertsRaised).toHaveLength(0);
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(0);

    // Once the window opens, the same campaign is audited like any other.
    await dbQuery(
      `UPDATE stay_sponsorships
       SET starts_at = NOW() - interval '1 hour', ends_at = NOW() + interval '6 days'
       WHERE id = $1`,
      [sponsorshipId]
    );
    const running = await auditCampaignDelivery();
    expect(running.campaignsChecked).toBe(1);
    expect(running.delivering).toBe(1);
  });

  it('reports a campaign whose own recorded city scope no longer covers the listing', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-rowscope-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-rowscope-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Scope On The Row Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    // The placement is open everywhere, but this campaign was sold with a city
    // scope of its own, and the storefront applies both. The listing is outside
    // the one recorded on the campaign, so it cannot be shown.
    await dbQuery(
      `UPDATE stay_sponsorships SET city_scope = ARRAY['a-city-that-is-not-this-one'] WHERE id = $1`,
      [sponsorshipId]
    );
    const audit = await auditCampaignDelivery();
    expect(audit.alertsRaised.map((alert) => alert.cause)).toEqual(['placement_scope_changed']);
    expect(audit.alertsRaised[0]!.detailEn).toContain('a-city-that-is-not-this-one');
  });
});

describe('sold out is not broken', () => {
  it('never alerts for a live listing whose nights are all gone', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-soldout-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-soldout-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Sold Out Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    // Block every unit of every room for the next 120 nights: a guest searching
    // any near date finds nothing free.
    await dbQuery(
      `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units)
       SELECT md5(sr.id::text || d.day::text)::uuid, sr.id, d.day::date, sr.units_total, 0
       FROM stay_rooms sr
       CROSS JOIN generate_series(CURRENT_DATE, CURRENT_DATE + 120, '1 day') AS d(day)
       WHERE sr.stay_id = $1
       ON CONFLICT (room_id, stay_date) DO NOTHING`,
      [stayId]
    );

    // The listing is genuinely not bookable soon, which is the only thing that
    // changed: it is still published and still has rooms and packages on sale.
    const surface = await searchStays({ sort: 'featured', surface: 'homepage' });
    const card = surface.find((item) => item.id === stayId);
    expect(card).toBeDefined();
    expect(card?.isReadyNow).toBe(false);
    expect(card?.sponsored).toBe(true);
    expect(card?.sponsoredId).toBe(sponsorshipId);

    const audit = await auditCampaignDelivery();
    expect(audit.delivering).toBe(1);
    expect(audit.alertsRaised).toHaveLength(0);
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(0);
  });
});

describe('the check reports, it does not act', () => {
  it('leaves the campaign exactly as it was, and moves no money', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-noact-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-noact-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Untouched Campaign Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'search');

    const before = await campaignRow(sponsorshipId);
    const moneyBefore = await moneyRows();

    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);
    const audit = await auditCampaignDelivery();
    expect(audit.alertsRaised).toHaveLength(1);

    const after = await campaignRow(sponsorshipId);
    // Still running, still the same window, still the same money: an alert is a
    // notice, not a pause, an extension or a refund.
    expect(after.status).toBe(before.status);
    expect(String(after.starts_at)).toBe(String(before.starts_at));
    expect(String(after.ends_at)).toBe(String(before.ends_at));
    expect(String(after.price_vnd)).toBe(String(before.price_vnd));
    expect(after.source).toBe(before.source);

    // No promotion payment and no refund request appeared: the check moved no
    // money in either direction.
    const moneyAfter = await moneyRows();
    expect(moneyAfter).toEqual(moneyBefore);

    // The listing is untouched too: the platform does not republish or take down
    // a host's listing because a campaign cannot be delivered.
    const status = await dbQuery<{ status: string }>(`SELECT status FROM stays WHERE id = $1`, [
      stayId,
    ]);
    expect(status.rows[0]!.status).toBe('paused');
  });
});

describe('an unresolved problem is announced once', () => {
  it('tells the host and the admins, then stays quiet while it is still open', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-notify-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-notify-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Notified Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'destination');
    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);

    const audit = await auditCampaignDelivery();
    const first = await notifyDeliveryAlerts(audit.alertsRaised);
    expect(first.hostEmailsSent).toBe(1);
    expect(first.adminEmailsSent).toBe(1);

    // The same open problem on the next run is not sent again.
    const second = await auditCampaignDelivery();
    const repeat = await notifyDeliveryAlerts(second.alertsRaised);
    expect(repeat.hostEmailsSent).toBe(0);
    expect(repeat.adminEmailsSent).toBe(0);
    expect(second.alertsRaised[0]!.occurrences).toBe(2);

    const stored = await dbQuery<{
      host_notified_at: string | Date | null;
      admin_notified_at: string | Date | null;
    }>(
      `SELECT host_notified_at, admin_notified_at FROM promotion_delivery_alerts
       WHERE sponsorship_id = $1 AND resolved_at IS NULL`,
      [sponsorshipId]
    );
    expect(stored.rows[0]!.host_notified_at).not.toBeNull();
    expect(stored.rows[0]!.admin_notified_at).not.toBeNull();
  });

  it('announces again only after the problem went away and came back', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-again-admin@vietnomad.demo', 'admin');
    const host = await makeUser('delivery-again-host@vietnomad.demo', 'host');
    const stayId = await publishPromotable(host, 'Back Again Studio');
    const sponsorshipId = await runningCampaign(admin, stayId, 'homepage');

    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayId]);
    const broken = await auditCampaignDelivery();
    await notifyDeliveryAlerts(broken.alertsRaised);

    await dbQuery(`UPDATE stays SET status = 'live' WHERE id = $1`, [stayId]);
    const healed = await auditCampaignDelivery();
    expect(healed.alertsResolved).toBe(1);

    await dbQuery(`UPDATE stays SET status = 'archived' WHERE id = $1`, [stayId]);
    const brokenAgain = await auditCampaignDelivery();
    expect(brokenAgain.alertsRaised).toHaveLength(1);
    // A new open alert starts unannounced, so the host hears about the new
    // problem even though an older one was already sent.
    expect(brokenAgain.alertsRaised[0]!.hostNotifiedAt).toBeNull();
    const again = await notifyDeliveryAlerts(brokenAgain.alertsRaised);
    expect(again.hostEmailsSent).toBe(1);
    await expect(openAlerts(sponsorshipId)).resolves.toHaveLength(1);
  });

  it('gives each host only their own open alerts', async () => {
    await clearCampaigns();
    const admin = await makeUser('delivery-scope2-admin@vietnomad.demo', 'admin');
    const hostA = await makeUser('delivery-host-a@vietnomad.demo', 'host');
    const hostB = await makeUser('delivery-host-b@vietnomad.demo', 'host');
    const stayA = await publishPromotable(hostA, 'Host A Studio');
    const stayB = await publishPromotable(hostB, 'Host B Studio');
    const campaignA = await runningCampaign(admin, stayA, 'search');
    await runningCampaign(admin, stayB, 'destination');

    await dbQuery(`UPDATE stays SET status = 'paused' WHERE id = $1`, [stayA]);
    await auditCampaignDelivery();

    const forA = await listOpenDeliveryAlerts({ hostId: hostA.id });
    const forB = await listOpenDeliveryAlerts({ hostId: hostB.id });
    expect(forA.map((alert) => alert.sponsorshipId)).toEqual([campaignA]);
    expect(forB).toHaveLength(0);
  });
});
