import { RegisterClient } from '@/components/AuthForms';
import { resolveNextPath } from '@/lib/auth/next-path';
import { listDemoAccounts, resolveDemoAccess } from '@/lib/demo-accounts';

export const dynamic = 'force-dynamic';

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  return (
    <RegisterClient
      nextPath={resolveNextPath(sp.next)}
      demoAccounts={listDemoAccounts(resolveDemoAccess())}
    />
  );
}
