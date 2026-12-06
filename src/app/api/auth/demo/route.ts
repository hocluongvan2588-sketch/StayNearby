import { okJson } from '@/lib/http';
import { listDemoAccounts, resolveDemoAccess } from '@/lib/demo-accounts';

/**
 * One-click demo accounts for the site-wide auth modal.
 *
 * The modal is mounted in `layout.tsx` for every route, so it cannot read the
 * flag from a server component — it asks here instead. The list is empty unless
 * `NEXT_PUBLIC_ENABLE_DEMO` is on, and the admin account needs the separate
 * `NEXT_PUBLIC_ENABLE_DEMO_ADMIN` switch.
 *
 * These are seeded demo credentials, published on purpose so a reviewer can
 * sign in without typing. They are the same strings the API route
 * `/api/auth/demo` and the `/login` page agree on, and they are only ever
 * created by `applySeedData`.
 */
export async function GET() {
  const accounts = listDemoAccounts(resolveDemoAccess()).map((account) => ({
    key: account.key,
    email: account.email,
    password: account.password,
    role: account.role,
    labelEn: account.labelEn,
    labelVi: account.labelVi,
  }));
  return okJson({ enabled: accounts.length > 0, accounts });
}
