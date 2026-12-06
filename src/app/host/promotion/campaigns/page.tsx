import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { PromotionCampaignsClient } from '@/components/host/promotion/PromotionCampaignsClient';
import { getPromotionConsoleData } from '@/modules/promotion-console';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Active campaigns — Host Console',
};

export default async function HostPromotionCampaignsPage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/promotion/campaigns');
  }
  const data = await getPromotionConsoleData(user.id);
  return <PromotionCampaignsClient data={data} mode="active" />;
}
