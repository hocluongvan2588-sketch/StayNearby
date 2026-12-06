'use client';

/**
 * The one authentication form.
 *
 * `AuthModal` (the site-wide popup behind `openAuth`) and the `/login` and
 * `/register` pages render this same component, so a capability can never live
 * on one surface and be missing from the other again. Before this file existed
 * the modal had Google/Apple but no two-step verification — an admin with MFA
 * enrolled simply could not sign in through it — while the pages had MFA but no
 * social login, and a "quick demo login" panel that was always fed an empty
 * list, so it never rendered.
 *
 * Only the shell around this form differs: the modal owns its overlay, tabs and
 * Escape close, the pages own their card and heading. Everything a visitor can
 * actually do — fields, validation, OAuth, the MFA step, the demo accounts —
 * is defined once, here.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { localizeGuestError } from '@/lib/error-copy';
import { usePreferences } from './PreferencesProvider';
import type { SessionUser } from '@/lib/auth/session';
import type { DemoAccount } from '@/lib/demo-accounts';

export type AuthVariant = 'login' | 'register';

export type AuthFormProps = {
  variant: AuthVariant;
  /** Where the browser goes after a page-level sign-in. Ignored in modal mode. */
  nextPath?: string | null;
  /**
   * One-click demo accounts, already filtered by the `NEXT_PUBLIC_ENABLE_DEMO`
   * gate on the server. Empty (the default) means no panel at all.
   */
  demoAccounts?: DemoAccount[];
  /**
   * Modal mode. When supplied, the caller owns what happens after a successful
   * sign-in — `AuthProvider` sets the session user, closes the modal, refreshes
   * server props and replays the gated action the visitor clicked — and this
   * form does not navigate.
   */
  onAuthed?: (user: SessionUser) => void | Promise<void>;
};

const OAUTH_PROVIDERS = ['google', 'apple'] as const;
type OauthProvider = (typeof OAUTH_PROVIDERS)[number];
type OauthConfig = Partial<Record<OauthProvider, boolean>>;

/**
 * Which social providers this deployment can actually start. Unconfigured ones
 * stay hidden rather than offering a button that can only fail: production has
 * no OAuth credentials yet, so a real visitor sees email login alone.
 */
async function loadOauthConfig(): Promise<OauthConfig> {
  try {
    const res = await fetch('/api/auth/oauth/config', { cache: 'no-store' });
    if (!res.ok) return {};
    return ((await res.json()) as OauthConfig) ?? {};
  } catch {
    return {};
  }
}

async function fetchSessionUser(): Promise<SessionUser | null> {
  const res = await fetch('/api/auth/session', { cache: 'no-store' });
  const json = (await res.json()) as { ok: boolean; user?: SessionUser | null };
  return json.ok ? (json.user ?? null) : null;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="h-5 w-5">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current">
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

/** Credentials held while the second factor is being typed. */
type MfaStep = { email: string; password: string; code: string };

const FIELD =
  'w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3.5 py-2.5 text-sm text-[#17221E] outline-none focus:border-[#164E3F]';
const LABEL = 'mb-1 block text-xs font-semibold text-[#53635D]';
const PRIMARY =
  'flex w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#0F392E] disabled:cursor-not-allowed disabled:opacity-60';

export function AuthForm({ variant, nextPath = null, demoAccounts = [], onAuthed }: AuthFormProps) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const isLogin = variant === 'login';

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nationality, setNationality] = useState('United States');
  const [role, setRole] = useState<'nomad' | 'host'>('nomad');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [mfa, setMfa] = useState<MfaStep | null>(null);
  const [oauthBusy, setOauthBusy] = useState<OauthProvider | null>(null);
  const [oauthConfig, setOauthConfig] = useState<OauthConfig>({});

  const oauthProviders = useMemo(
    () => OAUTH_PROVIDERS.filter((provider) => oauthConfig[provider]),
    [oauthConfig],
  );

  useEffect(() => {
    let live = true;
    void loadOauthConfig().then((config) => {
      if (live) setOauthConfig(config);
    });
    return () => {
      live = false;
    };
  }, []);

  const networkError = isVi ? 'Lỗi kết nối. Vui lòng thử lại.' : 'Network error. Please retry.';

  /**
   * Password login, and the second POST that carries the TOTP code. One
   * function for both so the MFA step can never drift from the first attempt.
   */
  const doLogin = useCallback(
    async (targetEmail: string, targetPassword: string, code?: string) => {
      setLoading(true);
      setError('');
      setSuccess('');
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: targetEmail,
            password: targetPassword,
            ...(code ? { totp: code } : {}),
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          user?: { id: string; email: string; fullName: string; role: string };
          mfaSetupRequired?: boolean;
          error?: { code?: string; message?: string };
        };
        if (!json.ok) {
          if (json.error?.code === 'MFA_REQUIRED') {
            // Second factor: keep what was typed and ask for the code.
            setMfa({ email: targetEmail, password: targetPassword, code: code ?? '' });
            return;
          }
          setError(localizeGuestError(json.error?.message, locale));
          return;
        }
        if (json.mfaSetupRequired) {
          // An admin who has not enrolled TOTP holds a restricted session that
          // can reach the enrolment screen and nothing else in the console.
          window.location.assign('/admin/security?setup=1');
          return;
        }
        if (onAuthed) {
          // Modal mode: the provider wants the full session user, not the
          // trimmed one the login route returns.
          const sessionUser = await fetchSessionUser();
          if (sessionUser) await onAuthed(sessionUser);
          else setError(networkError);
          return;
        }
        setSuccess(isVi ? 'Đã đăng nhập!' : 'Logged in!');
        const fallback =
          json.user?.role === 'admin' ? '/admin' : json.user?.role === 'host' ? '/host' : '/dashboard';
        window.location.assign(nextPath || fallback);
      } catch {
        setError(networkError);
      } finally {
        setLoading(false);
      }
    },
    [isVi, locale, networkError, nextPath, onAuthed],
  );

  const submitLogin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      await doLogin(email.trim(), password);
    },
    [doLogin, email, password],
  );

  const submitMfa = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!mfa) return;
      const code = mfa.code.trim();
      if (code.length !== 6) {
        setError(isVi ? 'Nhập đủ 6 số từ ứng dụng xác thực.' : 'Enter all 6 digits from your authenticator app.');
        return;
      }
      await doLogin(mfa.email, mfa.password, code);
    },
    [doLogin, isVi, mfa],
  );

  const doRegister = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setLoading(true);
      setError('');
      setSuccess('');
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            nationality: nationality.trim(),
            role,
          }),
        });
        const json = (await res.json()) as { ok: boolean; error?: { message?: string } };
        if (!json.ok) {
          setError(localizeGuestError(json.error?.message, locale));
          return;
        }
        if (onAuthed) {
          const sessionUser = await fetchSessionUser();
          if (sessionUser) await onAuthed(sessionUser);
          else setError(networkError);
          return;
        }
        setSuccess(isVi ? 'Đã tạo tài khoản!' : 'Account created!');
        // A new host goes straight to the intake, a new guest to their dashboard
        // — unless a gated flow asked for somewhere specific.
        window.location.assign(nextPath || (role === 'host' ? '/list-your-stay' : '/dashboard'));
      } catch {
        setError(networkError);
      } finally {
        setLoading(false);
      }
    },
    [email, fullName, isVi, locale, nationality, networkError, nextPath, onAuthed, password, role],
  );

  /**
   * Social sign-in opens a popup. `AuthProvider` listens for the callback's
   * `postMessage` on every route, so in modal mode there is nothing else to do
   * here; a page has no modal to close, so it navigates instead.
   */
  const startOauth = useCallback(
    (provider: OauthProvider) => {
      setOauthBusy(provider);
      setError('');
      const next = encodeURIComponent(nextPath || (typeof window === 'undefined' ? '' : window.location.pathname + window.location.search));
      window.open(`/api/auth/oauth/${provider}?flow=popup&next=${next}`, 'vietnomad-oauth', 'width=520,height=680,noopener');
      if (onAuthed) {
        setOauthBusy(null);
        return;
      }
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; ok?: boolean; message?: string } | null;
        if (!data || data.type !== 'vietnomad-auth') return;
        if (event.origin !== window.location.origin) return;
        window.removeEventListener('message', onMessage);
        setOauthBusy(null);
        if (data.ok) {
          setSuccess(isVi ? 'Đã đăng nhập!' : 'Logged in!');
          // Full reload: every server component on the page must see the session.
          window.location.assign(nextPath || '/dashboard');
        } else {
          setError(data.message ?? (isVi ? 'Đăng nhập thất bại.' : 'Sign-in failed.'));
        }
      };
      window.addEventListener('message', onMessage);
    },
    [isVi, nextPath, onAuthed],
  );

  // The MFA step replaces the credentials step rather than adding a field to
  // it, so the visitor always knows which of the two factors they are on.
  if (mfa) {
    return (
      <form onSubmit={submitMfa} className="space-y-4" data-testid="auth-mfa-form">
        <div>
          <p className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Xác thực 2 lớp' : 'Two-step verification'}
          </p>
          <p className="mt-0.5 text-xs text-[#53635D]">
            {isVi
              ? 'Nhập mã 6 số từ ứng dụng xác thực của bạn.'
              : 'Enter the 6-digit code from your authenticator app.'}
          </p>
        </div>

        <div>
          <label htmlFor="auth-mfa-code" className={LABEL}>
            {isVi ? 'Mã xác thực 6 số' : '6-digit authenticator code'}
          </label>
          <input
            id="auth-mfa-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            value={mfa.code}
            onChange={(e) => setMfa({ ...mfa, code: e.target.value.replace(/\D/g, '') })}
            placeholder="123456"
            className={`${FIELD} font-mono tracking-[0.3em]`}
            data-testid="auth-mfa-code"
          />
        </div>

        {error && (
          <div data-testid="auth-error" className="rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]">
            {error}
          </div>
        )}

        <button type="submit" disabled={loading} className={PRIMARY} data-testid="auth-submit">
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {isVi ? 'Xác minh & đăng nhập' : 'Verify & log in'}
        </button>

        <button
          type="button"
          onClick={() => {
            setMfa(null);
            setError('');
            setPassword('');
          }}
          className="w-full text-center text-xs font-medium text-[#53635D] transition hover:text-[#17221E]"
          data-testid="auth-mfa-back"
        >
          {isVi ? 'Dùng tài khoản khác' : 'Use a different account'}
        </button>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      {oauthProviders.length > 0 && (
        <div className="space-y-3">
          {oauthProviders.map((provider) => (
            <button
              key={provider}
              type="button"
              onClick={() => startOauth(provider)}
              disabled={loading || oauthBusy !== null}
              className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#E5DFD3] bg-white px-5 py-3 text-sm font-medium text-[#17221E] transition hover:bg-[#FAF8F3] disabled:cursor-not-allowed disabled:opacity-60"
              data-testid={`auth-oauth-${provider}`}
            >
              {oauthBusy === provider ? <Loader2 className="h-5 w-5 animate-spin" /> : provider === 'google' ? <GoogleIcon /> : <AppleIcon />}
              {provider === 'google'
                ? isVi
                  ? 'Tiếp tục với Google'
                  : 'Continue with Google'
                : isVi
                  ? 'Tiếp tục với Apple'
                  : 'Continue with Apple'}
            </button>
          ))}
          <div className="flex items-center gap-3 py-1">
            <span className="h-px flex-1 bg-[#E5DFD3]" />
            <span className="text-xs font-medium text-[#53635D]">{isVi ? 'hoặc' : 'or'}</span>
            <span className="h-px flex-1 bg-[#E5DFD3]" />
          </div>
        </div>
      )}

      <form onSubmit={isLogin ? submitLogin : doRegister} className="space-y-4">
        {!isLogin && (
          <div>
            <label htmlFor="auth-fullname" className={LABEL}>
              {isVi ? 'Họ và tên' : 'Full name'}
            </label>
            <input
              id="auth-fullname"
              type="text"
              required
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={FIELD}
              data-testid="auth-fullname"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className={LABEL}>
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@domain.com"
            className={FIELD}
            data-testid="auth-email"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className={LABEL}>
            {isVi ? 'Mật khẩu' : 'Password'}
            {!isLogin && (
              <span className="font-normal"> ({isVi ? 'tối thiểu 8 ký tự' : '8+ characters'})</span>
            )}
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={isLogin ? undefined : 8}
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={FIELD}
            data-testid="auth-password"
          />
        </div>

        {!isLogin && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="auth-nationality" className={LABEL}>
                {isVi ? 'Quốc tịch' : 'Nationality'}
              </label>
              <input
                id="auth-nationality"
                type="text"
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                className={FIELD}
                data-testid="auth-nationality"
              />
            </div>
            <div>
              <label htmlFor="auth-role" className={LABEL}>
                {isVi ? 'Loại tài khoản' : 'Account type'}
              </label>
              <select
                id="auth-role"
                value={role}
                onChange={(e) => setRole(e.target.value as 'nomad' | 'host')}
                className={`${FIELD} py-2.5 font-medium`}
                data-testid="auth-role"
              >
                <option value="nomad">{isVi ? 'Khách thuê phòng' : 'Guest'}</option>
                <option value="host">{isVi ? 'Chủ nhà cho thuê' : 'Host'}</option>
              </select>
            </div>
          </div>
        )}

        {error && (
          <div data-testid="auth-error" className="rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]">
            {error}
          </div>
        )}
        {success && (
          <div data-testid="auth-success" className="rounded-xl bg-[#E7F1EC] p-3 text-xs font-medium text-[#164E3F]">
            {success}
          </div>
        )}
        {loading && <p data-testid="auth-loading" className="sr-only">{isVi ? 'Đang xử lý…' : 'Working…'}</p>}

        <button type="submit" disabled={loading} className={PRIMARY} data-testid="auth-submit">
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {isLogin
            ? isVi
              ? 'Đăng nhập'
              : 'Log in'
            : isVi
              ? 'Tạo tài khoản'
              : 'Sign up'}
        </button>
      </form>

      {demoAccounts.length > 0 && (
        <DemoAccountPanel
          accounts={demoAccounts}
          isVi={isVi}
          disabled={loading || oauthBusy !== null}
          onPick={async (account) => {
            // Fill the visible fields too, so it stays obvious who signed in —
            // and if the account has MFA enrolled, the code step that follows
            // still shows the email it belongs to.
            setEmail(account.email);
            setPassword(account.password);
            await doLogin(account.email, account.password);
          }}
        />
      )}
    </div>
  );
}

/**
 * Quick demo login. Rendered only when the server handed over accounts, which
 * only happens with `NEXT_PUBLIC_ENABLE_DEMO` on — a real guest never sees a
 * one-click path into somebody else's account, least of all an admin's.
 */
function DemoAccountPanel({
  accounts,
  isVi,
  disabled,
  onPick,
}: {
  accounts: DemoAccount[];
  isVi: boolean;
  disabled: boolean;
  onPick: (account: DemoAccount) => Promise<void>;
}) {
  return (
    <div className="space-y-3 rounded-2xl border border-[#E5DFD3] bg-[#FAF8F3] p-4" data-testid="demo-accounts">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#A67C2E]">
        <Sparkles className="h-4 w-4" />
        {isVi ? 'Đăng nhập nhanh tài khoản mẫu' : 'Quick demo login'}
      </div>
      <p className="text-xs text-[#53635D]">
        {isVi
          ? 'Chọn một tài khoản bên dưới để dùng thử tính năng cho khách thuê, chủ nhà và quản trị viên:'
          : 'Choose a sample account below to test guest, host, and admin workflows:'}
      </p>
      <div className="space-y-2 pt-1">
        {accounts.map((account) => (
          <button
            key={account.key}
            type="button"
            disabled={disabled}
            onClick={() => void onPick(account)}
            className="flex w-full items-center justify-between rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-left transition hover:border-[#164E3F] hover:bg-[#E7F1EC]/40 disabled:cursor-not-allowed disabled:opacity-60"
            data-testid={`demo-account-${account.key}`}
          >
            <span className="min-w-0">
              <span className="block truncate text-xs font-bold text-[#17221E]">
                {isVi ? account.labelVi : account.labelEn}
              </span>
              <span className="block truncate text-[11px] text-[#53635D]">{account.email}</span>
            </span>
            <span className="ml-3 shrink-0 rounded-lg bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white">
              {isVi ? 'Chọn' : 'Select'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
