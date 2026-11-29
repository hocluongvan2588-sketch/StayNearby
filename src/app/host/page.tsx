import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { getHostOperationsData } from '@/modules/host-ops';
import { HostOperationsClient } from '@/components/host/HostOperationsClient';

export const dynamic = 'force-dynamic';

/**
 * Host Dashboard = daily operations center (P4).
 * Statistics live in /host/insights and /host/earnings; this page answers
 * "what do I have to do today" first.
 */
export default async function HostOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ stay?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host');
  }
  const sp = await searchParams;
  const data = await getHostOperationsData(user, { stayId: sp.stay });
  return <HostOperationsClient hostName={user.fullName} initialData={data} />;
}
