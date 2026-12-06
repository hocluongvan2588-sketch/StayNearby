import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { PromotionTabs } from '@/components/host/promotion/PromotionTabs';

export const dynamic = 'force-dynamic';

/**
 * Promotion module of the host console. Separate from listing creation and
 * editing on purpose: promotion is a voluntary service, never a step of
 * publishing a stay. Later services (SEO articles, the host's own website,
 * media reports) join as sibling routes under this module and share this nav.
 */
export default async function HostPromotionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/promotion');
  }
  return (
    <div className="space-y-6">
      <PromotionTabs />
      {children}
    </div>
  );
}
