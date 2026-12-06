import { dbQuery } from '@/lib/db';
import { isValidUuid } from '@/lib/dates';
import { REPORT_RANGES, type ReportRange } from '@/lib/report-ranges';
import { PLACEMENT_KEYS, type PlacementKey } from '@/modules/platform-settings';


/**
 * Server-side check of an advertising claim.
 *
 * The browser says "this card was a sponsored slot of campaign X on placement
 * Y". That claim is never taken on faith: the campaign has to exist, belong to
 * the listing the event names, be sold on that placement, and have really been
 * running when the guest saw it. A claim that fails is not an error and not a
 * guess — the event is simply stored as organic traffic, which is what it is.
 * This is what keeps a host's advertising numbers to advertising the platform
 * actually served.
 */

/**
 * Events that can carry an advertising claim. `stay_view` is here because the
 * detail view a sponsored click led to is the first thing a host wants to see;
 * it is still only stored with the campaign when the claim verifies.
 */
export const AD_EVENT_NAMES = [
  'ad_impression',
  'ad_click',
  'host_website_click',
  'stay_view',
] as const;
export type AdEventName = (typeof AD_EVENT_NAMES)[number];

/**
 * Events that happen after the click, so they may land just after the campaign
 * window closed. Impressions and clicks are advertising only while it runs.
 */
const FOLLOW_ON_EVENTS: readonly string[] = ['host_website_click', 'stay_view'];

/**
 * How long after a campaign's window closes a click-through from it still
 * counts. A guest who clicked the ad at 23:59 and reached the host's website at
 * 00:01 came from the campaign; a click-through three days later did not.
 */
const AD_TOUCH_GRACE_SQL = `INTERVAL '1 hour'`;

export interface ResolvedAdvertisingClaim {
  sponsorshipId: string;
  placement: PlacementKey;
}

export async function resolveAdvertisingClaim(params: {
  eventName: string;
  stayId?: string | null;
  placement?: string | null;
  sponsorshipId?: string | null;
}): Promise<ResolvedAdvertisingClaim | null> {
  const { eventName } = params;
  if (!AD_EVENT_NAMES.includes(eventName as AdEventName)) return null;

  const stayId = (params.stayId ?? '').trim();
  const sponsorshipId = (params.sponsorshipId ?? '').trim();
  const placement = (params.placement ?? '').trim();
  if (!isValidUuid(stayId) || !isValidUuid(sponsorshipId)) return null;
  if (!PLACEMENT_KEYS.includes(placement as PlacementKey)) return null;

  // Impressions and clicks are only advertising while the campaign is running
  // right now. A click-through to the host's website may land just after the
  // window closed, so it gets the short grace above.
  const runningNow = !FOLLOW_ON_EVENTS.includes(eventName);
  const windowSql = runningNow
    ? `AND starts_at <= NOW() AND ends_at > NOW()`
    : `AND starts_at <= NOW() AND ends_at > NOW() - ${AD_TOUCH_GRACE_SQL}`;

  const res = await dbQuery<{ id: string }>(
    `SELECT id
       FROM stay_sponsorships
      WHERE id = $1
        AND stay_id = $2
        AND placement = $3
        AND status IN ('active', 'ended')
        ${windowSql}
      LIMIT 1`,
    [sponsorshipId, stayId, placement]
  );
  if (res.rows.length === 0) return null;
  return { sponsorshipId, placement: placement as PlacementKey };
}

/* ------------------------------------------------------------------------- *
 * Reporting
 *
 * Every number below comes from rows the tracker really stored, scoped to the
 * campaign the server itself served, and excludes internal sessions (staff,
 * admin, and the host console — including its preview). A count of zero means
 * "we measured and nobody did that"; a null means "we could not have measured
 * this", and the two are never shown the same way.
 * ------------------------------------------------------------------------- */

/**
 * Advertising measurement began with migration 0037. A campaign whose window
 * closed before this instant has no advertising rows at all, so its numbers are
 * reported as unmeasured rather than as a zero nobody observed.
 */
export const ADVERTISING_MEASUREMENT_SINCE = new Date('2026-12-06T00:00:00Z');

/**
 * The periods the consoles can ask for. Defined in a module with no database
 * import so a client component can use the vocabulary without pulling the
 * query layer into the browser bundle; re-exported here because every caller
 * that measures advertising needs it.
 */
export { REPORT_RANGES, type ReportRange };

export interface AdvertisingCounts {
  /** Sponsored cards a guest really saw. */
  impressions: number;
  /** Clicks on a sponsored card. */
  adClicks: number;
  /** Clicks through to the host's own website, from an ad-driven visit. */
  websiteClicks: number;
  /** Detail views that came from a sponsored card. */
  attributedStayViews: number;
  /** Clicks ÷ impressions, in percent. Null when there is nothing to divide by. */
  ctrPct: number | null;
  /**
   * The first instant this period could have been measured. When the period
   * reaches further back than that, the counts cover this part of it only, and
   * the screen says so instead of letting an older stretch read as a quiet one.
   */
  measuredFromIso: string;
  /** False while the period starts before measurement began. */
  fullyMeasured: boolean;
}

export interface PlacementAdvertising extends AdvertisingCounts {
  placement: PlacementKey;
  /** Campaigns sold on this placement inside the period. */
  campaigns: number;
  /** What hosts paid for them, in VND. Granted campaigns are zero. */
  spendVnd: number;
}

function periodStart(range: ReportRange, now: Date): Date | null {
  if (range === 'all') return null;
  const days = Number(range.replace('d', ''));
  return new Date(now.getTime() - days * 86_400_000);
}

function measuredFrom(range: ReportRange, now: Date): string {
  const start = periodStart(range, now);
  if (!start) return ADVERTISING_MEASUREMENT_SINCE.toISOString();
  return (start > ADVERTISING_MEASUREMENT_SINCE ? start : ADVERTISING_MEASUREMENT_SINCE).toISOString();
}

/**
 * Advertising numbers for one period, split by placement.
 *
 * `hostId` scopes the report to one host's campaigns; without it the report
 * covers the platform, which is what the admin console shows.
 */
export async function advertisingByPlacement(params: {
  range: ReportRange;
  hostId?: string | null;
}): Promise<PlacementAdvertising[]> {
  const { range } = params;
  const hostId = params.hostId ?? null;
  const now = new Date();
  const from = measuredFrom(range, now);
  const start = periodStart(range, now);
  const fullyMeasured = Boolean(
    start && start.getTime() >= ADVERTISING_MEASUREMENT_SINCE.getTime()
  );

  // A campaign belongs to the host who owns the listing it advertises.
  const scopeSql = hostId ? 'AND s.host_id = $2' : '';
  const scopeParams: unknown[] = hostId ? [from, hostId] : [from];

  const events = await dbQuery<Record<string, string | number | null>>(
    `SELECT ss.placement,
            count(*) FILTER (WHERE ae.event_name = 'ad_impression') AS impressions,
            count(*) FILTER (WHERE ae.event_name = 'ad_click') AS ad_clicks,
            count(*) FILTER (WHERE ae.event_name = 'host_website_click') AS website_clicks,
            count(*) FILTER (WHERE ae.event_name = 'stay_view') AS attributed_views
       FROM attribution_events ae
       JOIN stay_sponsorships ss ON ss.id = ae.sponsorship_id
       JOIN stays s ON s.id = ss.stay_id
      WHERE ae.sponsorship_id IS NOT NULL
        AND ae.is_internal = FALSE
        AND ae.created_at >= $1
        ${scopeSql}
      GROUP BY ss.placement`,
    scopeParams
  );

  const campaigns = await dbQuery<Record<string, string | number>>(
    `SELECT ss.placement,
            count(*) AS campaigns,
            COALESCE(sum(ss.price_vnd), 0) AS spend_vnd
       FROM stay_sponsorships ss
       JOIN stays s ON s.id = ss.stay_id
      WHERE ss.created_at >= $1
        AND ss.status <> 'cancelled'
        ${scopeSql}
      GROUP BY ss.placement`,
    scopeParams
  );

  const byPlacement = new Map<string, PlacementAdvertising>();
  const empty = (placement: PlacementKey): PlacementAdvertising => ({
    placement,
    impressions: 0,
    adClicks: 0,
    websiteClicks: 0,
    attributedStayViews: 0,
    ctrPct: null,
    measuredFromIso: from,
    fullyMeasured,
    campaigns: 0,
    spendVnd: 0,
  });
  for (const key of PLACEMENT_KEYS) byPlacement.set(key, empty(key));

  for (const row of events.rows) {
    const placement = String(row.placement) as PlacementKey;
    const bucket = byPlacement.get(placement);
    if (!bucket) continue;
    const impressions = Number(row.impressions ?? 0);
    const adClicks = Number(row.ad_clicks ?? 0);
    bucket.impressions = impressions;
    bucket.adClicks = adClicks;
    bucket.websiteClicks = Number(row.website_clicks ?? 0);
    bucket.attributedStayViews = Number(row.attributed_views ?? 0);
    bucket.ctrPct = impressions > 0 ? Math.round((adClicks / impressions) * 1000) / 10 : null;
  }

  for (const row of campaigns.rows) {
    const bucket = byPlacement.get(String(row.placement) as PlacementKey);
    if (!bucket) continue;
    bucket.campaigns = Number(row.campaigns ?? 0);
    bucket.spendVnd = Number(row.spend_vnd ?? 0);
  }

  return PLACEMENT_KEYS.map((key) => byPlacement.get(key) as PlacementAdvertising);
}

/**
 * Advertising numbers for one campaign, inside its own window.
 *
 * The window is what the host paid for, so it — and not a calendar range — is
 * the honest denominator. Organic detail views of the same listing in the same
 * window are counted separately: the point of the pair is to show what the ad
 * added next to the traffic the listing already had.
 */
export async function campaignAdvertising(params: {
  sponsorshipId: string;
  stayId: string;
  startsAt: string;
  endsAt: string | null;
}): Promise<{
  impressions: number | null;
  adClicks: number | null;
  websiteClicks: number | null;
  attributedStayViews: number | null;
  organicStayViews: number;
  ctrPct: number | null;
  measured: boolean;
}> {
  const { sponsorshipId, stayId, startsAt, endsAt } = params;
  const windowEnd = endsAt ? new Date(endsAt) : new Date();
  // A window that closed before measurement existed can hold no ad rows: its
  // numbers are unmeasured, not zero.
  const measured = windowEnd.getTime() >= ADVERTISING_MEASUREMENT_SINCE.getTime();
  const blank = {
    impressions: measured ? 0 : null,
    adClicks: measured ? 0 : null,
    websiteClicks: measured ? 0 : null,
    attributedStayViews: measured ? 0 : null,
    organicStayViews: 0,
    ctrPct: null,
    measured,
  };
  if (!isValidUuid(sponsorshipId)) return blank;

  const res = await dbQuery<Record<string, string | number>>(
    `SELECT count(*) FILTER (WHERE ae.event_name = 'ad_impression' AND ae.sponsorship_id = $1) AS impressions,
            count(*) FILTER (WHERE ae.event_name = 'ad_click' AND ae.sponsorship_id = $1) AS ad_clicks,
            count(*) FILTER (WHERE ae.event_name = 'host_website_click' AND ae.sponsorship_id = $1) AS website_clicks,
            count(*) FILTER (WHERE ae.event_name = 'stay_view' AND ae.sponsorship_id = $1) AS attributed_views,
            count(*) FILTER (WHERE ae.event_name = 'stay_view' AND ae.sponsorship_id IS NULL) AS organic_views
       FROM attribution_events ae
      WHERE ae.stay_id = $2
        AND ae.is_internal = FALSE
        AND ae.created_at >= $3
        AND ae.created_at <= COALESCE($4, NOW())`,
    [sponsorshipId, stayId, startsAt, endsAt]
  );
  const row = res.rows[0];
  if (!row) return blank;

  const impressions = Number(row.impressions ?? 0);
  const adClicks = Number(row.ad_clicks ?? 0);
  return {
    impressions: measured ? impressions : null,
    adClicks: measured ? adClicks : null,
    websiteClicks: measured ? Number(row.website_clicks ?? 0) : null,
    attributedStayViews: measured ? Number(row.attributed_views ?? 0) : null,
    organicStayViews: Number(row.organic_views ?? 0),
    ctrPct: measured && impressions > 0 ? Math.round((adClicks / impressions) * 1000) / 10 : null,
    measured,
  };
}
