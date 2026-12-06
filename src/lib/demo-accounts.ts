/**
 * Demo one-click login accounts.
 *
 * Import-free by design: both a server route and client components need the
 * same list, and anything that reaches for `pg` would end up in the browser
 * bundle. It mirrors the seeded `DEMO_CREDENTIALS` in `lib/db/seed-data.ts` —
 * the seeded demo users are created by `applySeedData`, so if an email or
 * password changes there it must change here too (a test asserts the two agree).
 *
 * The passwords only exist so a reviewer can click straight into a demo build.
 * The admin entry is therefore withheld unless the whole demo surface is
 * switched on — see `resolveDemoAccess`.
 */

export type DemoAccountRole = 'nomad' | 'host' | 'admin';

export type DemoAccount = {
  key: string;
  email: string;
  password: string;
  role: DemoAccountRole;
  labelEn: string;
  labelVi: string;
};

export type DemoAccess = {
  enabled: boolean;
  /** True when a one-click path into an admin account is exposed. */
  adminEnabled: boolean;
};

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    key: 'nomadFree',
    email: 'nomad@vietnomad.demo',
    password: 'NomadPass!2026',
    role: 'nomad',
    labelEn: 'Nomad Member (Free)',
    labelVi: 'Thành viên Nomad (Miễn phí)',
  },
  {
    key: 'nomadPremium',
    email: 'premium@vietnomad.demo',
    password: 'NomadVip!2026',
    role: 'nomad',
    labelEn: 'Premium Nomad (4% Credit & VAT-Free)',
    labelVi: 'Thành viên Premium (Hoàn 4% & Miễn VAT)',
  },
  {
    key: 'hostBookingFlow',
    email: 'host@vietnomad.demo',
    password: 'HostFlow!2026',
    role: 'host',
    labelEn: 'Host Partner (Book on Stayora, 0%)',
    labelVi: 'Chủ nhà đối tác (Đặt qua Stayora 0%)',
  },
  {
    key: 'hostStayDirect',
    email: 'direct@vietnomad.demo',
    password: 'StayDirect!2026',
    role: 'host',
    labelEn: 'Host Partner (Ho Chi Minh City & Phu Quoc, 0% fee)',
    labelVi: 'Chủ nhà đối tác (TP.HCM & Phú Quốc, 0% hoa hồng)',
  },
  {
    key: 'admin',
    email: 'admin@vietnomad.demo',
    password: 'AdminOps!2026',
    role: 'admin',
    labelEn: 'Platform Admin & Badge Verifier',
    labelVi: 'Quản trị & Kiểm định Badge',
  },
];

/** Reads the flag fresh on every call so flipping the env and restarting works. */
/** A plain lookup, not `NodeJS.ProcessEnv`: Next types that with required keys. */
export type EnvLookup = { [key: string]: string | undefined };

export function resolveDemoAccess(env: EnvLookup = process.env): DemoAccess {
  const raw = (env.NEXT_PUBLIC_ENABLE_DEMO ?? '').trim().toLowerCase();
  const enabled = raw === '1' || raw === 'true' || raw === 'yes';
  const adminRaw = (env.NEXT_PUBLIC_ENABLE_DEMO_ADMIN ?? '').trim().toLowerCase();
  const adminEnabled = enabled && (adminRaw === '1' || adminRaw === 'true' || adminRaw === 'yes');
  return { enabled, adminEnabled };
}

/**
 * The accounts a visitor may one-click into. Server-only: it hands back
 * credentials, so it must never be called from a client component — that is
 * what `GET /api/auth/demo` is for.
 */
export function listDemoAccounts(access: DemoAccess): DemoAccount[] {
  if (!access.enabled) return [];
  return DEMO_ACCOUNTS.filter((account) => account.role !== 'admin' || access.adminEnabled);
}
