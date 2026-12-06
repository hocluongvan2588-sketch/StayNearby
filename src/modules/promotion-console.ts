/**
 * Server-side data for the promotion module of the host console.
 *
 * One call feeds the four views (overview, create, active, history) so the
 * numbers on screen always come from the same read. Metrics are only what the
 * platform actually recorded: the advertising events the storefront sent for
 * this campaign, detail views split into ad-driven and organic, and bookings
 * inside the campaign window (which are never presented as caused by the ad).
 * A campaign whose window closed before advertising measurement began reports
 * those figures as unmeasured rather than as a zero nobody observed.
 *
 * The create screen also gets a snapshot of the guest surfaces: the real
 * listings each surface returns, in the real order, with the real result count
 * and the real default browse dates. The preview is built from that snapshot,
 * so it never invents a listing, a price or a number.
 */
import { HOME_SEARCH_DEFAULT_NIGHTS } from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { formatStayDateLabel } from '@/lib/i18n';
import { parseStaySearchParams } from '@/lib/stay-search-params';
import { searchStays, type StayCardItem } from '@/modules/catalog';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import {
  campaignMetrics,
  getPromotionOptions,
  type CampaignMetrics,
  type PromotionOptions,
} from '@/modules/sponsorships';
import {
  advertisingByPlacement,
  REPORT_RANGES,
  type PlacementAdvertising,
  type ReportRange,
} from '@/modules/ad-events';
import { listOpenDeliveryAlerts, type DeliveryAlert } from '@/modules/promotion-integrity';

/** What one guest surface really returns, plus the numbers it prints. */
export interface SurfaceSnapshot {
  list: StayCardItem[];
  /** The count the results toolbar prints: the length of the real result set. */
  total: number;
  checkIn: string;
  checkInLabelVi: string;
  checkInLabelEn: string;
  nights: number;
}

export interface PromotionPreviewData {
  /** The host's own live listings as real cards. */
  cards: Record<string, StayCardItem>;
  /** The featured rail of the home page, which is rendered without dates. */
  home: { list: StayCardItem[]; total: number };
  /** The search bar above that rail, at its own defaults. */
  hero: { checkInLabelVi: string; checkInLabelEn: string; nights: number };
  /** The search results page. */
  search: SurfaceSnapshot;
  /** The stays area of each destination page the host lists in. */
  destinations: Record<string, SurfaceSnapshot>;
}

export interface PromotionConsoleData extends PromotionOptions {
  /**
   * Today in Vietnam, decided once on the server. The period filter is
   * measured against it, so a client render never reads the clock itself.
   */
  todayIso: string;
  /** Metrics per campaign id, measured inside that campaign's own window. */
  metrics: Record<string, CampaignMetrics>;
  /**
   * Advertising totals per placement for each period the console offers,
   * measured from the events really recorded for this host's campaigns. The
   * period is chosen on the client, so every period arrives with the page.
   */
  advertising: Record<ReportRange, PlacementAdvertising[]>;
  /**
   * Campaigns of this host that are paid for and running but cannot currently
   * be shown on the placement that was bought, with the observed cause. Empty
   * means every running campaign is being delivered.
   */
  deliveryAlerts: DeliveryAlert[];
  /** Null unless the caller asked for preview data (the create screen). */
  preview: PromotionPreviewData | null;
}

export async function getPromotionConsoleData(
  hostId: string,
  opts: { withPreview?: boolean } = {}
): Promise<PromotionConsoleData> {
  const options = await getPromotionOptions(hostId);

  const metrics: Record<string, CampaignMetrics> = {};
  const advertising = {} as Record<ReportRange, PlacementAdvertising[]>;
  const [deliveryAlerts] = await Promise.all([
    listOpenDeliveryAlerts({ hostId }),
    ...options.campaigns.map(async (campaign) => {
      metrics[campaign.id] = await campaignMetrics(campaign.id);
    }),
    ...REPORT_RANGES.map(async (range) => {
      advertising[range] = await advertisingByPlacement({ range, hostId });
    }),
  ]);

  const todayIso = getTodayIsoVietnam();

  if (!opts.withPreview) {
    return { ...options, metrics, advertising, deliveryAlerts, todayIso, preview: null };
  }

  return {
    ...options,
    metrics,
    advertising,
    deliveryAlerts,
    todayIso,
    preview: await loadPreview(options.stays),
  };
}

function snapshot(list: StayCardItem[], checkIn: string, nights: number): SurfaceSnapshot {
  return {
    list,
    total: list.length,
    checkIn,
    checkInLabelVi: formatStayDateLabel(checkIn, 'vi'),
    checkInLabelEn: formatStayDateLabel(checkIn, 'en'),
    nights,
  };
}

/**
 * Reads the three advertising surfaces exactly as the storefront reads them:
 * the home rail with its own query, the results page on the month tier, and
 * each destination page on the week tier.
 */
async function loadPreview(stays: PromotionOptions['stays']): Promise<PromotionPreviewData> {
  const platformConfig = await getPlatformFeeConfig();
  const todayIso = getTodayIsoVietnam();

  const searchParams = parseStaySearchParams(
    {},
    { defaultMinNights: platformConfig.defaultMinNights, defaultNights: 30 }
  );

  // Only destinations the host actually lists in need a destination surface.
  const slugs = Array.from(
    new Set(stays.map((s) => s.destinationSlug).filter((slug) => slug.length > 0))
  );
  const destinationQueries = slugs.map((slug) =>
    parseStaySearchParams(
      {},
      {
        defaultMinNights: platformConfig.defaultMinNights,
        defaultNights: 7,
        destination: slug,
      }
    )
  );

  const [homeList, searchList, ...destinationLists] = await Promise.all([
    searchStays({ sort: 'featured', surface: 'homepage' }),
    searchStays({ ...searchParams.query, surface: 'search' }),
    ...destinationQueries.map((parsed) =>
      searchStays({ ...parsed.query, surface: 'destination' })
    ),
  ]);

  const cards: Record<string, StayCardItem> = {};
  for (const card of searchList) {
    if (stays.some((s) => s.stayId === card.id)) cards[card.id] = card;
  }

  const destinations: Record<string, SurfaceSnapshot> = {};
  slugs.forEach((slug, index) => {
    const parsed = destinationQueries[index];
    destinations[slug] = snapshot(
      destinationLists[index] ?? [],
      parsed.filters.checkIn,
      parsed.filters.nights
    );
  });

  // The home search bar opens on a week from today for two weeks; those are
  // its own defaults, independent of what the rail below returns.
  const heroCheckIn = addDaysIso(todayIso, 7);

  return {
    cards,
    home: { list: homeList, total: homeList.length },
    hero: {
      checkInLabelVi: formatStayDateLabel(heroCheckIn, 'vi'),
      checkInLabelEn: formatStayDateLabel(heroCheckIn, 'en'),
      nights: HOME_SEARCH_DEFAULT_NIGHTS,
    },
    search: snapshot(searchList, searchParams.filters.checkIn, searchParams.filters.nights),
    destinations,
  };
}
