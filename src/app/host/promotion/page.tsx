import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { HostPromotionClient } from '@/components/host/HostPromotionClient';
import {
  getPromotionEligibilityForHost,
  listHostCampaigns,
} from '@/modules/sponsorships';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Promotion — Host Console',
};

/**
 * First service under the console's Promotion item: property promotion.
 * Later services (SEO articles, promotion of the host's own website,
 * media-effectiveness reports) become sibling routes under /host/promotion
 * and share this nav entry, so none of them needs this page rebuilt.
 */

export default async function HostPromotionPage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/promotion');
  }
  const [{ eligibility, config }, campaigns] = await Promise.all([
    getPromotionEligibilityForHost(user.id),
    listHostCampaigns(user.id),
  ]);
  return (
    <HostPromotionClient
      initialEligibility={eligibility}
      initialConfig={config}
      initialCampaigns={campaigns}
    />
  );
}
