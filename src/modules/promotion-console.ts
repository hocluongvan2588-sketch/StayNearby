/**
 * Server-side data for the promotion module of the host console.
 *
 * One call feeds the four views (overview, create, active, history) so the
 * numbers on screen always come from the same read. Metrics are only what the
 * platform actually records: stay detail views and bookings inside a campaign
 * window. Ad impressions, click-through and clicks to the host's own website
 * are not recorded anywhere in this codebase, so they are reported as
 * unavailable instead of estimated.
 */
import { getTodayIsoVietnam } from '@/lib/dates';
import { searchStays, type StayCardItem } from '@/modules/catalog';
import {
  campaignMetrics,
  getPromotionOptions,
  type CampaignMetrics,
  type PromotionOptions,
} from '@/modules/sponsorships';

export interface PromotionConsoleData extends PromotionOptions {
  /**
   * Today in Vietnam, decided once on the server. The period filter is
   * measured against it, so a client render never reads the clock itself.
   */
  todayIso: string;
  /** Metrics per campaign id, measured inside that campaign's own window. */
  metrics: Record<string, CampaignMetrics>;
  /**
   * Real storefront card data for the host's own live stays, so the preview in
   * the create flow renders the actual listing (photo, title, price) through
   * the same component guests see.
   */
  previewCards: Record<string, StayCardItem>;
  /** Other real listings, used as the organic context around the preview. */
  previewContext: StayCardItem[];
}

export async function getPromotionConsoleData(
  hostId: string,
  opts: { withPreview?: boolean } = {}
): Promise<PromotionConsoleData> {
  const options = await getPromotionOptions(hostId);

  const metrics: Record<string, CampaignMetrics> = {};
  await Promise.all(
    options.campaigns.map(async (campaign) => {
      metrics[campaign.id] = await campaignMetrics(campaign.id);
    })
  );

  const todayIso = getTodayIsoVietnam();

  if (!opts.withPreview) {
    return { ...options, metrics, todayIso, previewCards: {}, previewContext: [] };
  }

  // The search surface returns the same card data every list surface renders.
  const cards = await searchStays({ sort: 'featured', surface: 'search' });
  const ownIds = new Set(options.stays.map((s) => s.stayId));
  const previewCards: Record<string, StayCardItem> = {};
  for (const card of cards) {
    if (ownIds.has(card.id)) {
      // Preview shows the promoted state: the sponsored label guests would see.
      previewCards[card.id] = { ...card, sponsored: true, sponsoredRotation: 'preview' };
    }
  }
  const previewContext = cards.filter((card) => !ownIds.has(card.id)).slice(0, 4);

  return { ...options, metrics, todayIso, previewCards, previewContext };
}
