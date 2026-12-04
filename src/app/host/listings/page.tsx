import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { getHostConsoleData } from '@/modules/host';
import { HostListingsClient } from '@/components/host/HostListingsClient';

export const dynamic = 'force-dynamic';

export default async function HostListingsPage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== 'host' && user.role !== 'admin')) {
    redirect('/login?next=/host/listings');
  }
  const consoleData = await getHostConsoleData(user);
  return <HostListingsClient initialStays={consoleData.stays} />;
}
