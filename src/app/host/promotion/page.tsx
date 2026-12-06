import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { PromotionOverviewClient } from '@/components/host/promotion/PromotionOverviewClient';
import { getPromotionConsoleData } from '@/modules/promotion-console';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Promotion — Host Console',
};

export default async function HostPromotionPage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/promotion');
  }
  const data = await getPromotionConsoleData(user.id);
  return <PromotionOverviewClient data={data} />;
}
