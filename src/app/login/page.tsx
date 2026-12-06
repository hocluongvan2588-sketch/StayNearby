import { LoginClient } from '@/components/AuthForms';
import { resolveNextPath } from '@/lib/auth/next-path';
import { listDemoAccounts, resolveDemoAccess } from '@/lib/demo-accounts';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const nextPath = resolveNextPath(sp.next);
  // Empty unless `NEXT_PUBLIC_ENABLE_DEMO` is on for this deployment; the admin
  // account needs its own switch. Read here, per request, so flipping the
  // variable and restarting is enough.
  const demoAccounts = listDemoAccounts(resolveDemoAccess());

  return <LoginClient nextPath={nextPath} demoAccounts={demoAccounts} />;
}
