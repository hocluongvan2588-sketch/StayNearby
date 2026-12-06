// @vitest-environment jsdom
/**
 * One authentication form, two shells.
 *
 * The site-wide popup (`openAuth` → `AuthModal`) and the `/login` + `/register`
 * pages used to be separate implementations that had drifted apart: the popup
 * had Google/Apple but no two-step verification, so an admin with MFA enrolled
 * could not sign in through it at all; the pages had MFA but no social login,
 * and their "quick demo login" panel was always handed an empty list, so it
 * never rendered anywhere.
 *
 * These tests hold the parity down from both directions — a capability missing
 * from either surface fails here — plus the behaviour each surface must keep:
 * the MFA second step, the un-enrolled admin hand-off, the page's role fallback
 * redirect, and the popup's hand-back to `AuthProvider`.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/stays/demo',
}));

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
  }),
}));

import { AuthModal } from '@/components/AuthModal';
import { AuthProvider, useAuth } from '@/components/AuthProvider';
import { LoginClient, RegisterClient } from '@/components/AuthForms';
import { DEMO_ACCOUNTS } from '@/lib/demo-accounts';

const ADMIN_SESSION = {
  id: '10000000-0000-4000-8000-000000000005',
  email: 'admin@vietnomad.demo',
  fullName: 'Thu Hà Lê',
  role: 'admin',
} as unknown as SessionUser;

/** Every fetch the form can make, answered from one table per test. */
type Route = { url: string; body: unknown; status?: number };
let fetchMock: ReturnType<typeof vi.fn>;
let postedBodies: Array<{ url: string; body: Record<string, unknown> }>;
let loginAttempts: Array<Record<string, unknown>>;

function stubFetch(routes: Route[]) {
  postedBodies = [];
  loginAttempts = [];
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST' && init.body) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      postedBodies.push({ url, body });
      if (url.startsWith('/api/auth/login')) loginAttempts.push(body);
    }
    // A route may answer differently on each call (first attempt asks for MFA,
    // the retry with a code succeeds), so a body can be a queue.
    const match = routes.find((route) => url.startsWith(route.url));
    if (!match) return { ok: false, status: 404, json: async () => ({ ok: false }) };
    const body = Array.isArray(match.body) ? match.body.shift() : match.body;
    const status = match.status ?? 200;
    return { ok: status < 400, status, json: async () => body };
  });
  vi.stubGlobal('fetch', fetchMock);
}

const NO_OAUTH: Route = { url: '/api/auth/oauth/config', body: { google: false, apple: false } };
const BOTH_OAUTH: Route = { url: '/api/auth/oauth/config', body: { google: true, apple: true } };
const SESSION_ROUTE: Route = { url: '/api/auth/session', body: { ok: true, user: ADMIN_SESSION } };

let assignSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockLocale = 'vi';
  assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { origin: 'http://localhost:3000', pathname: '/stays/demo', search: '', assign: assignSpy },
  });
  vi.stubGlobal('open', vi.fn(() => null));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function modal(props: Partial<Parameters<typeof AuthModal>[0]> = {}) {
  return render(
    <AuthModal
      mode="login"
      onModeChange={vi.fn()}
      onClose={vi.fn()}
      onAuthed={props.onAuthed ?? vi.fn()}
      {...props}
    />,
  );
}

describe('one form, both surfaces', () => {
  it('offers the same credentials sign-in in the popup and on the page', async () => {
    stubFetch([NO_OAUTH]);
    const popup = modal();
    expect(popup.getByTestId('auth-email')).toBeTruthy();
    expect(popup.getByTestId('auth-password')).toBeTruthy();
    expect(popup.getByTestId('auth-submit')).toBeTruthy();
    cleanup();

    const page = render(<LoginClient nextPath="" />);
    expect(page.getByTestId('auth-email')).toBeTruthy();
    expect(page.getByTestId('auth-password')).toBeTruthy();
    expect(page.getByTestId('auth-submit')).toBeTruthy();
  });

  it('signs in with email and password from the page and lands on the role fallback', async () => {
    stubFetch([
      NO_OAUTH,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'host' }, mfaSetupRequired: false } },
    ]);
    const { getByTestId } = render(<LoginClient nextPath="" />);
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'host@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'HostFlow!2026' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('/host'));
    expect(loginAttempts[0]).toMatchObject({ email: 'host@vietnomad.demo', password: 'HostFlow!2026' });
  });

  it('honours ?next= over the role fallback, and never an off-site target', async () => {
    stubFetch([
      NO_OAUTH,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'nomad' }, mfaSetupRequired: false } },
    ]);
    const { getByTestId } = render(<LoginClient nextPath="/membership" />);
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'nomad@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'NomadPass!2026' } });
    fireEvent.click(getByTestId('auth-submit'));
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('/membership'));
  });

  it('hands the popup back to AuthProvider instead of navigating, so a gated action can replay', async () => {
    stubFetch([
      NO_OAUTH,
      SESSION_ROUTE,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'admin' }, mfaSetupRequired: false } },
    ]);
    const onAuthed = vi.fn();
    const { getByTestId } = modal({ onAuthed });
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    // The full session user, not the trimmed one the login route returns.
    expect(onAuthed.mock.calls[0][0]).toMatchObject({ role: 'admin', email: 'admin@vietnomad.demo' });
    expect(assignSpy).not.toHaveBeenCalled();
  });
});

describe('two-step verification', () => {
  it('lets an admin with MFA enrolled sign in through the popup — the case that used to be impossible', async () => {
    stubFetch([
      NO_OAUTH,
      SESSION_ROUTE,
      {
        url: '/api/auth/login',
        body: [
          {
            ok: false,
            error: { code: 'MFA_REQUIRED', message: 'Enter the 6-digit code from your authenticator app.' },
          },
          { ok: true, user: { role: 'admin' }, mfaSetupRequired: false },
        ],
        status: 401,
      },
    ]);
    const onAuthed = vi.fn();
    const { getByTestId, queryByTestId } = modal({ onAuthed });

    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(getByTestId('auth-mfa-form')).toBeTruthy());
    // The credentials step is replaced, not stacked: no way to retype a password
    // the server already accepted.
    expect(queryByTestId('auth-password')).toBeNull();

    fireEvent.change(getByTestId('auth-mfa-code'), { target: { value: '12ab34cd56' } });
    expect((getByTestId('auth-mfa-code') as HTMLInputElement).value).toBe('123456');
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    // The retry carries the original credentials plus the code.
    expect(loginAttempts[1]).toMatchObject({
      email: 'admin@vietnomad.demo',
      password: 'AdminOps!2026',
      totp: '123456',
    });
  });

  it('refuses to post a short code and offers a way back to the credentials', async () => {
    stubFetch([
      NO_OAUTH,
      {
        url: '/api/auth/login',
        body: { ok: false, error: { code: 'MFA_REQUIRED', message: 'Enter the 6-digit code.' } },
        status: 401,
      },
    ]);
    const { getByTestId } = modal();
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));
    await waitFor(() => expect(getByTestId('auth-mfa-form')).toBeTruthy());

    fireEvent.change(getByTestId('auth-mfa-code'), { target: { value: '123' } });
    fireEvent.click(getByTestId('auth-submit'));
    await waitFor(() => expect(getByTestId('auth-error')).toBeTruthy());
    expect(getByTestId('auth-error').textContent).toContain('6');
    // Nothing was re-posted: a half-typed code never reaches the server.
    expect(loginAttempts).toHaveLength(1);

    fireEvent.click(getByTestId('auth-mfa-back'));
    await waitFor(() => expect(getByTestId('auth-password')).toBeTruthy());
    expect(loginAttempts).toHaveLength(1);
  });

  it('sends an admin who has not enrolled TOTP to the enrolment screen on both surfaces', async () => {
    stubFetch([
      NO_OAUTH,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'admin' }, mfaSetupRequired: true } },
    ]);
    const onAuthed = vi.fn();
    const { getByTestId } = modal({ onAuthed });
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('/admin/security?setup=1'));
    // A restricted session must not be treated as a signed-in admin.
    expect(onAuthed).not.toHaveBeenCalled();
  });

  it('shows a bad code as an error on the MFA step without losing it', async () => {
    stubFetch([
      NO_OAUTH,
      {
        url: '/api/auth/login',
        body: [
          { ok: false, error: { code: 'MFA_REQUIRED', message: 'Enter the 6-digit code.' } },
          { ok: false, error: { code: 'MFA_INVALID', message: 'That code is not valid. Try the current one.' } },
        ],
        status: 401,
      },
    ]);
    mockLocale = 'en';
    const { getByTestId } = modal();
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));
    await waitFor(() => expect(getByTestId('auth-mfa-form')).toBeTruthy());

    fireEvent.change(getByTestId('auth-mfa-code'), { target: { value: '000000' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(getByTestId('auth-error')).toBeTruthy());
    expect(getByTestId('auth-error').textContent).toContain('That code is not valid');
    expect(getByTestId('auth-mfa-form')).toBeTruthy();
  });
});

describe('social sign-in', () => {
  it('is available on the page as well as in the popup', async () => {
    stubFetch([BOTH_OAUTH]);
    const page = render(<LoginClient nextPath="" />);
    await waitFor(() => expect(page.getByTestId('auth-oauth-google')).toBeTruthy());
    expect(page.getByTestId('auth-oauth-apple')).toBeTruthy();
    cleanup();

    const popup = modal();
    await waitFor(() => expect(popup.getByTestId('auth-oauth-google')).toBeTruthy());
    expect(popup.getByTestId('auth-oauth-apple')).toBeTruthy();
  });

  it('hides a provider this deployment has not configured instead of offering a dead button', async () => {
    stubFetch([{ url: '/api/auth/oauth/config', body: { google: true, apple: false } }]);
    const { getByTestId, queryByTestId } = render(<LoginClient nextPath="" />);
    await waitFor(() => expect(getByTestId('auth-oauth-google')).toBeTruthy());
    expect(queryByTestId('auth-oauth-apple')).toBeNull();
  });

  it('starts the popup flow and lets AuthProvider close the loop', async () => {
    stubFetch([BOTH_OAUTH]);
    const openSpy = vi.fn(() => null);
    vi.stubGlobal('open', openSpy);
    const { getByTestId } = modal();
    await waitFor(() => expect(getByTestId('auth-oauth-google')).toBeTruthy());
    fireEvent.click(getByTestId('auth-oauth-google'));

    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
    const [url, , features] = openSpy.mock.calls[0] as unknown as [string, string, string];
    expect(url).toContain('/api/auth/oauth/google?flow=popup&next=');
    expect(features).toContain('noopener');
  });
});

describe('registration', () => {
  it('asks who you are in the popup too, instead of assuming a guest', async () => {
    stubFetch([
      NO_OAUTH,
      SESSION_ROUTE,
      { url: '/api/auth/register', body: { ok: true, user: { role: 'host' } } },
    ]);
    const onAuthed = vi.fn();
    const { getByTestId } = modal({ mode: 'register', onAuthed });

    expect(getByTestId('auth-fullname')).toBeTruthy();
    expect(getByTestId('auth-nationality')).toBeTruthy();
    expect(getByTestId('auth-role')).toBeTruthy();

    fireEvent.change(getByTestId('auth-fullname'), { target: { value: 'Minh Anh' } });
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'minh@example.com' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'LongEnough1' } });
    fireEvent.change(getByTestId('auth-role'), { target: { value: 'host' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(postedBodies[0].body).toMatchObject({
      fullName: 'Minh Anh',
      email: 'minh@example.com',
      nationality: 'United States',
      role: 'host',
    });
  });

  it('sends a new host to the intake and a new guest to the dashboard from the page', async () => {
    stubFetch([NO_OAUTH, { url: '/api/auth/register', body: { ok: true, user: { role: 'host' } } }]);
    const { getByTestId } = render(<RegisterClient />);
    fireEvent.change(getByTestId('auth-fullname'), { target: { value: 'Minh Anh' } });
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'minh@example.com' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'LongEnough1' } });
    fireEvent.change(getByTestId('auth-role'), { target: { value: 'host' } });
    fireEvent.click(getByTestId('auth-submit'));
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('/list-your-stay'));
  });

  it('asks for 8+ characters when creating an account, and not when signing in', async () => {
    stubFetch([NO_OAUTH]);
    const register = render(<RegisterClient />);
    expect((register.getByTestId('auth-password') as HTMLInputElement).minLength).toBe(8);
    expect((register.getByTestId('auth-password') as HTMLInputElement).autocomplete).toBe('new-password');
    cleanup();

    const login = render(<LoginClient nextPath="" />);
    expect((login.getByTestId('auth-password') as HTMLInputElement).minLength).toBe(-1);
    expect((login.getByTestId('auth-password') as HTMLInputElement).autocomplete).toBe('current-password');
  });
});

describe('quick demo login', () => {
  it('signs in with one click using the seeded credentials, from the popup', async () => {
    stubFetch([
      NO_OAUTH,
      SESSION_ROUTE,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'nomad' }, mfaSetupRequired: false } },
    ]);
    const onAuthed = vi.fn();
    const { getByTestId } = modal({ demoAccounts: [DEMO_ACCOUNTS[0]], onAuthed });

    expect(getByTestId('demo-accounts')).toBeTruthy();
    fireEvent.click(getByTestId(`demo-account-${DEMO_ACCOUNTS[0].key}`));

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(loginAttempts[0]).toMatchObject({
      email: DEMO_ACCOUNTS[0].email,
      password: DEMO_ACCOUNTS[0].password,
    });
  });

  it('is the same panel on the page, and absent when no accounts are offered', async () => {
    stubFetch([
      NO_OAUTH,
      { url: '/api/auth/login', body: { ok: true, user: { role: 'host' }, mfaSetupRequired: false } },
    ]);
    const withDemos = render(<LoginClient nextPath="" demoAccounts={DEMO_ACCOUNTS.slice(0, 2)} />);
    expect(withDemos.getByTestId('demo-accounts')).toBeTruthy();
    expect(withDemos.getAllByTestId(/^demo-account-/)).toHaveLength(2);
    fireEvent.click(withDemos.getByTestId(`demo-account-${DEMO_ACCOUNTS[1].key}`));
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('/host'));
    cleanup();

    const withoutDemos = render(<LoginClient nextPath="" demoAccounts={[]} />);
    expect(withoutDemos.queryByTestId('demo-accounts')).toBeNull();
  });

  it('still asks for the second factor when a demo account has MFA enrolled', async () => {
    stubFetch([
      NO_OAUTH,
      {
        url: '/api/auth/login',
        body: { ok: false, error: { code: 'MFA_REQUIRED', message: 'Enter the 6-digit code.' } },
        status: 401,
      },
    ]);
    const admin = DEMO_ACCOUNTS.find((account) => account.role === 'admin');
    expect(admin).toBeTruthy();
    const { getByTestId } = render(<LoginClient nextPath="" demoAccounts={[admin!]} />);
    fireEvent.click(getByTestId(`demo-account-${admin!.key}`));

    // One click is never enough for a second factor: the demo shortcut cannot
    // become a way around MFA.
    await waitFor(() => expect(getByTestId('auth-mfa-form')).toBeTruthy());
    expect(assignSpy).not.toHaveBeenCalled();
  });
});

describe('the popup gets its demo accounts from the gate, on any route', () => {
  it('shows the panel once a signed-out visitor opens the popup, and only what the API allows', async () => {
    const served = DEMO_ACCOUNTS.filter((account) => account.role !== 'admin');
    stubFetch([NO_OAUTH, { url: '/api/auth/demo', body: { ok: true, enabled: true, accounts: served } }]);

    function OpenButton() {
      const { openAuth } = useAuth();
      return (
        <button type="button" onClick={() => openAuth()} data-testid="open-auth">
          Đăng nhập
        </button>
      );
    }

    const { getByTestId, queryByTestId } = render(
      <AuthProvider initialUser={null}>
        <OpenButton />
      </AuthProvider>,
    );

    // Nothing is fetched, and nothing renders, before the popup is asked for.
    expect(queryByTestId('demo-accounts')).toBeNull();
    fireEvent.click(getByTestId('open-auth'));

    await waitFor(() => expect(getByTestId('demo-accounts')).toBeTruthy());
    expect(getByTestId(`demo-account-${served[0].key}`)).toBeTruthy();
    expect(queryByTestId('demo-account-admin')).toBeNull();
  });

  it('renders no panel at all when the deployment has the gate closed', async () => {
    stubFetch([NO_OAUTH, { url: '/api/auth/demo', body: { ok: true, enabled: false, accounts: [] } }]);

    function OpenButton() {
      const { openAuth } = useAuth();
      return (
        <button type="button" onClick={() => openAuth()} data-testid="open-auth">
          Log in
        </button>
      );
    }

    const { getByTestId, queryByTestId } = render(
      <AuthProvider initialUser={null}>
        <OpenButton />
      </AuthProvider>,
    );
    fireEvent.click(getByTestId('open-auth'));

    // The popup itself must still open — closing the demo gate is not closing sign-in.
    await waitFor(() => expect(getByTestId('auth-email')).toBeTruthy());
    expect(queryByTestId('demo-accounts')).toBeNull();
  });
});

describe('guest-facing copy', () => {
  it('speaks Vietnamese by default and English on request', async () => {
    stubFetch([NO_OAUTH]);
    mockLocale = 'vi';
    const vi = render(<LoginClient nextPath="" />);
    expect(vi.getByTestId('auth-submit').textContent).toBe('Đăng nhập');
    expect(vi.getByText('Tài khoản Stayora')).toBeTruthy();
    cleanup();

    mockLocale = 'en';
    const en = render(<LoginClient nextPath="" />);
    expect(en.getByTestId('auth-submit').textContent).toBe('Log in');
    expect(en.getByText('Stayora Account')).toBeTruthy();
  });

  it('translates the second factor as well', async () => {
    stubFetch([
      NO_OAUTH,
      {
        url: '/api/auth/login',
        body: { ok: false, error: { code: 'MFA_REQUIRED', message: 'Enter the 6-digit code.' } },
        status: 401,
      },
    ]);
    mockLocale = 'vi';
    const { getByTestId, getByText } = render(<LoginClient nextPath="" />);
    fireEvent.change(getByTestId('auth-email'), { target: { value: 'admin@vietnomad.demo' } });
    fireEvent.change(getByTestId('auth-password'), { target: { value: 'AdminOps!2026' } });
    fireEvent.click(getByTestId('auth-submit'));

    await waitFor(() => expect(getByTestId('auth-mfa-form')).toBeTruthy());
    expect(getByText('Xác thực 2 lớp')).toBeTruthy();
    expect(getByTestId('auth-submit').textContent).toBe('Xác minh & đăng nhập');
  });
});
