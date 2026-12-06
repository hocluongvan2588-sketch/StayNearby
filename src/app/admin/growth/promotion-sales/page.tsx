import { AdminAccessWall, requireAdminPageAccess } from '@/lib/admin-page-guard';
import { getPromotionConfig } from '@/modules/platform-settings';
import {
  PLACEMENTS,
  campaignMetrics,
  getPromotionCap,
  listAllCampaigns,
  listPlacementCities,
  listPromotableStays,
} from '@/modules/sponsorships';
import { PromotionSalesClient } from '@/components/admin/bos/PromotionSalesClient';
import {
  REPORT_RANGES,
  advertisingByPlacement,
  type PlacementAdvertising,
  type ReportRange,
} from '@/modules/ad-events';
import { listOpenDeliveryAlerts } from '@/modules/promotion-integrity';

export const dynamic = 'force-dynamic';

export default async function AdminPromotionSalesPage() {
  const access = await requireAdminPageAccess('campaigns', 'view');
  if (!access.allowed) return <AdminAccessWall reason={access.reason} email={access.email} />;
  const [config, campaigns, stays, cap, cities, deliveryAlerts] = await Promise.all([
    getPromotionConfig(),
    listAllCampaigns(),
    listPromotableStays(),
    getPromotionCap(),
    listPlacementCities(),
    // Paid campaigns that cannot be delivered right now, with the observed cause.
    listOpenDeliveryAlerts(),
  ]);
  const withMetrics = await Promise.all(
    campaigns.map(async (campaign) => ({ campaign, metrics: await campaignMetrics(campaign.id) }))
  );
  // Every period the control room can ask for arrives with the page, measured
  // on the server from the events the storefront really sent.
  const advertising = {} as Record<ReportRange, PlacementAdvertising[]>;
  await Promise.all(
    REPORT_RANGES.map(async (range) => {
      advertising[range] = await advertisingByPlacement({ range });
    })
  );
  return (
    <PromotionSalesClient
      initialConfig={config}
      initialCampaigns={withMetrics}
      initialStays={stays}
      initialCap={cap}
      initialCities={cities}
      initialAdvertising={advertising}
      initialDeliveryAlerts={deliveryAlerts}
      placements={PLACEMENTS}
    />
  );
}
