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

export const dynamic = 'force-dynamic';

export default async function AdminPromotionSalesPage() {
  const access = await requireAdminPageAccess('campaigns', 'view');
  if (!access.allowed) return <AdminAccessWall reason={access.reason} email={access.email} />;
  const [config, campaigns, stays, cap, cities] = await Promise.all([
    getPromotionConfig(),
    listAllCampaigns(),
    listPromotableStays(),
    getPromotionCap(),
    listPlacementCities(),
  ]);
  const withMetrics = await Promise.all(
    campaigns.map(async (campaign) => ({ campaign, metrics: await campaignMetrics(campaign.id) }))
  );
  return (
    <PromotionSalesClient
      initialConfig={config}
      initialCampaigns={withMetrics}
      initialStays={stays}
      initialCap={cap}
      initialCities={cities}
      placements={PLACEMENTS}
    />
  );
}
