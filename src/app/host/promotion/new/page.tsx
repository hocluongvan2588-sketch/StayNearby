import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { PromotionCreateClient } from '@/components/host/promotion/PromotionCreateClient';
import { getPromotionConsoleData } from '@/modules/promotion-console';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Create a promotion campaign — Host Console',
};

export default async function HostPromotionCreatePage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/promotion/new');
  }
  // withPreview loads the real storefront card data for the host's own stays,
  // so the preview renders the actual listing through the storefront component.
  const data = await getPromotionConsoleData(user.id, { withPreview: true });
  return <PromotionCreateClient data={data} />;
}
