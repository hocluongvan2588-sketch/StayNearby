/**
 * The gate in front of the one-click demo login.
 *
 * Quick login is now site-wide — the popup on every route, plus `/login` and
 * `/register` — so the switch that decides whether it exists at all has to be
 * unambiguous. Off (the default, and what production ships with) means no
 * account list is served, no panel renders, and there is no one-click path into
 * an admin account. The admin entry needs a second, separate switch, because it
 * is the one credential that must never be a single click away by accident.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEMO_ACCOUNTS,
  listDemoAccounts,
  resolveDemoAccess,
  type DemoAccount,
} from '@/lib/demo-accounts';
import { resolveNextPath } from '@/lib/auth/next-path';
import { DEMO_CREDENTIALS } from '@/lib/db/seed-data';
import { GET as getDemoAccounts } from '@/app/api/auth/demo/route';
import { getConfig } from '@/lib/config';

const DEMO_FLAG = 'NEXT_PUBLIC_ENABLE_DEMO';
const ADMIN_FLAG = 'NEXT_PUBLIC_ENABLE_DEMO_ADMIN';

function withEnv(vars: Record<string, string | undefined>, run: () => void): void {
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** `withEnv` for the async route handlers. */
async function withEnvAsync(vars: Record<string, string | undefined>, run: () => Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

afterEach(() => {
  delete process.env[DEMO_FLAG];
  delete process.env[ADMIN_FLAG];
});

describe('resolveDemoAccess', () => {
  it('is off unless the flag says so', () => {
    expect(resolveDemoAccess({})).toEqual({ enabled: false, adminEnabled: false });
    for (const off of ['', '0', 'false', 'no', 'off', 'maybe']) {
      expect(resolveDemoAccess({ [DEMO_FLAG]: off }).enabled).toBe(false);
    }
  });

  it('accepts the truthy spellings an operator actually types', () => {
    for (const on of ['1', 'true', 'TRUE', 'yes', ' true ']) {
      expect(resolveDemoAccess({ [DEMO_FLAG]: on }).enabled).toBe(true);
    }
  });

  it('keeps the admin entry behind its own switch', () => {
    expect(resolveDemoAccess({ [DEMO_FLAG]: '1' })).toEqual({ enabled: true, adminEnabled: false });
    expect(resolveDemoAccess({ [DEMO_FLAG]: '1', [ADMIN_FLAG]: '1' })).toEqual({
      enabled: true,
      adminEnabled: true,
    });
    // The admin switch alone must not turn the demo surface on.
    expect(resolveDemoAccess({ [ADMIN_FLAG]: '1' })).toEqual({ enabled: false, adminEnabled: false });
  });
});

describe('listDemoAccounts', () => {
  it('hands back nothing when the gate is closed', () => {
    expect(listDemoAccounts(resolveDemoAccess({}))).toEqual([]);
  });

  it('offers the guest and host accounts, and never the admin, on the demo flag alone', () => {
    const accounts = listDemoAccounts(resolveDemoAccess({ [DEMO_FLAG]: '1' }));
    expect(accounts.length).toBeGreaterThan(0);
    expect(accounts.some((account) => account.role === 'admin')).toBe(false);
    expect(accounts.map((account) => account.role).every((role) => role === 'nomad' || role === 'host')).toBe(true);
  });

  it('adds the admin account only with both switches on', () => {
    const accounts = listDemoAccounts(resolveDemoAccess({ [DEMO_FLAG]: '1', [ADMIN_FLAG]: '1' }));
    expect(accounts.filter((account) => account.role === 'admin')).toHaveLength(1);
    expect(accounts).toHaveLength(DEMO_ACCOUNTS.length);
  });

  it('publishes only accounts that can actually sign in', () => {
    for (const account of DEMO_ACCOUNTS as DemoAccount[]) {
      expect(account.email).toMatch(/@vietnomad\.demo$/);
      expect(account.password.length).toBeGreaterThanOrEqual(8);
      expect(account.key.length).toBeGreaterThan(0);
      expect(account.labelVi.length).toBeGreaterThan(0);
      expect(account.labelEn.length).toBeGreaterThan(0);
    }
    // One key per account, so the panel cannot render two identical buttons.
    expect(new Set(DEMO_ACCOUNTS.map((account) => account.key)).size).toBe(DEMO_ACCOUNTS.length);
    expect(new Set(DEMO_ACCOUNTS.map((account) => account.email)).size).toBe(DEMO_ACCOUNTS.length);
  });
});

describe('the seeder and the UI share one list', () => {
  it('cannot drift: the seeded demo users are the advertised ones', () => {
    // Identity, not equality — one array object, imported by both sides.
    expect(DEMO_CREDENTIALS).toBe(DEMO_ACCOUNTS);
    expect(DEMO_CREDENTIALS.map((account) => account.email)).toEqual(
      DEMO_ACCOUNTS.map((account) => account.email),
    );
  });
});

describe('GET /api/auth/demo', () => {
  it('serves no accounts to a production-shaped deployment', async () => {
    await withEnvAsync({ [DEMO_FLAG]: undefined, [ADMIN_FLAG]: undefined }, async () => {
      const json = (await (await getDemoAccounts()).json()) as {
        ok: boolean;
        enabled: boolean;
        accounts: DemoAccount[];
      };
      expect(json.ok).toBe(true);
      expect(json.enabled).toBe(false);
      expect(json.accounts).toEqual([]);
    });
  });

  it('serves the guest and host accounts when demo login is on', async () => {
    await withEnvAsync({ [DEMO_FLAG]: '1', [ADMIN_FLAG]: undefined }, async () => {
      const json = (await (await getDemoAccounts()).json()) as {
        enabled: boolean;
        accounts: DemoAccount[];
      };
      expect(json.enabled).toBe(true);
      expect(json.accounts.map((account) => account.role)).not.toContain('admin');
      // The modal needs the credentials to post them, so they are included.
      for (const account of json.accounts) {
        expect(account.password.length).toBeGreaterThan(0);
        expect(account.key).toBeTruthy();
      }
    });
  });

  it('adds the admin account only when both switches are on', async () => {
    await withEnvAsync({ [DEMO_FLAG]: '1', [ADMIN_FLAG]: '1' }, async () => {
      const json = (await (await getDemoAccounts()).json()) as { accounts: DemoAccount[] };
      expect(json.accounts.map((account) => account.role)).toContain('admin');
    });
  });
});

describe('config', () => {
  it('reports the switch so /api/health can show it', () => {
    withEnv({ [DEMO_FLAG]: undefined }, () => {
      expect(getConfig().demoLoginEnabled).toBe(false);
      expect(getConfig().demoAdminLoginEnabled).toBe(false);
    });
    withEnv({ [DEMO_FLAG]: '1' }, () => {
      expect(getConfig().demoLoginEnabled).toBe(true);
      expect(getConfig().demoAdminLoginEnabled).toBe(false);
    });
    withEnv({ [DEMO_FLAG]: '1', [ADMIN_FLAG]: 'true' }, () => {
      expect(getConfig().demoAdminLoginEnabled).toBe(true);
    });
  });
});

describe('resolveNextPath', () => {
  it('accepts an internal path', () => {
    expect(resolveNextPath('/membership')).toBe('/membership');
    expect(resolveNextPath('/stays/demo?from=home')).toBe('/stays/demo?from=home');
    expect(resolveNextPath(['/checkout', '/other'])).toBe('/checkout');
  });

  it('rejects everything that could leave the site after sign-in', () => {
    for (const target of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '']) {
      expect(resolveNextPath(target)).toBe('');
    }
    expect(resolveNextPath(undefined)).toBe('');
  });
});
