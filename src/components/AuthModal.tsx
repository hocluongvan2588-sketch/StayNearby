'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { localizeGuestError } from '@/lib/error-copy';
import { usePreferences } from './PreferencesProvider';
import type { SessionUser } from '@/lib/auth/session';

type Mode = 'login' | 'register';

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

export function AuthModal({
  mode,
  onModeChange,
  onClose,
  onAuthed,
}: {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onClose: () => void;
  onAuthed: (user: SessionUser) => void | Promise<void>;
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';

  // Mounted fresh on every open, so these start empty — no reset effect.
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [socialNote, setSocialNote] = useState('');
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => firstFieldRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, []);

  // Close on Escape; keep the page behind from scrolling while open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  async function fetchSessionUser(): Promise<SessionUser | null> {
    const res = await fetch('/api/auth/session', { cache: 'no-store' });
    const json = (await res.json()) as { ok: boolean; user?: SessionUser | null };
    return json.ok ? (json.user ?? null) : null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSocialNote('');
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'login'
          ? { email, password }
          : { fullName, email, password, role: 'nomad' };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok: boolean; error?: { message?: string } };
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }
      const user = await fetchSessionUser();
      if (user) await onAuthed(user);
    } catch {
      setError(isVi ? 'Lỗi kết nối. Vui lòng thử lại.' : 'Network error. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSocial(provider: 'google' | 'apple') {
    setError('');
    setSocialNote('');
    try {
      const res = await fetch('/api/auth/oauth/config');
      const json = (await res.json()) as { ok: boolean; google?: boolean; apple?: boolean };
      const configured = provider === 'google' ? json.google : json.apple;
      if (!configured) {
        setSocialNote(
          isVi
            ? `${provider === 'google' ? 'Google' : 'Apple'} sẽ khả dụng sau khi chủ trang cấu hình OAuth. Bạn vẫn có thể đăng nhập bằng email.`
            : `${provider === 'google' ? 'Google' : 'Apple'} becomes available once the site owner configures OAuth. You can still sign in with email.`,
        );
        return;
      }
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      const url = `/api/auth/oauth/${provider}?flow=popup&next=${next}`;
      window.open(url, 'vietnomad-oauth', 'width=520,height=680,noopener');
    } catch {
      setError(isVi ? 'Lỗi kết nối. Vui lòng thử lại.' : 'Network error. Please retry.');
    }
  }

  const fieldClass =
    'w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3.5 py-3 text-base text-[#17221E] outline-none focus:border-[#164E3F]';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vn-auth-title"
    >
      <button
        type="button"
        aria-label={isVi ? 'Đóng' : 'Close'}
        onClick={onClose}
        className="absolute inset-0 bg-black/50"
      />
      <div className="relative flex max-h-[92vh] w-full flex-col overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:max-h-[88vh] sm:w-full sm:max-w-md sm:rounded-2xl">
        <div className="flex justify-end px-4 pt-4">
          <button
            type="button"
            aria-label={isVi ? 'Đóng' : 'Close'}
            onClick={onClose}
            className="rounded-full p-2 text-[#17221E] transition hover:bg-[#FAF8F3]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 pb-8 sm:px-8">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#164E3F] font-serif-display text-lg font-semibold text-white">
              V
            </span>
            <span className="font-serif-display text-lg font-semibold text-[#17221E]">
              VietNomad
            </span>
          </div>

          <h2
            id="vn-auth-title"
            className="text-2xl font-semibold tracking-tight text-[#17221E]"
          >
            {isVi ? 'Đăng nhập hoặc đăng ký' : 'Log in or sign up'}
          </h2>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'register' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#53635D]">
                  {isVi ? 'Họ và tên' : 'Full name'}
                </label>
                <input
                  ref={firstFieldRef}
                  type="text"
                  required
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className={fieldClass}
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#53635D]">
                {isVi ? 'Email' : 'Email'}
              </label>
              <input
                ref={mode === 'login' ? firstFieldRef : undefined}
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                className={fieldClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#53635D]">
                {isVi ? 'Mật khẩu' : 'Password'}
                {mode === 'register' && (
                  <span className="font-normal"> ({isVi ? 'tối thiểu 8 ký tự' : '8+ characters'})</span>
                )}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'register' ? 8 : undefined}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </div>

            {error && (
              <div className="rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#0F392E] disabled:opacity-60"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === 'login'
                ? isVi
                  ? 'Đăng nhập'
                  : 'Log in'
                : isVi
                  ? 'Tạo tài khoản'
                  : 'Sign up'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-[#E5DFD3]" />
            <span className="text-xs font-medium text-[#53635D]">{isVi ? 'hoặc' : 'or'}</span>
            <span className="h-px flex-1 bg-[#E5DFD3]" />
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => handleSocial('google')}
              className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#E5DFD3] bg-white px-5 py-3 text-sm font-medium text-[#17221E] transition hover:bg-[#FAF8F3]"
            >
              <GoogleIcon />
              {isVi ? 'Tiếp tục với Google' : 'Continue with Google'}
            </button>
            <button
              type="button"
              onClick={() => handleSocial('apple')}
              className="flex w-full items-center justify-center gap-3 rounded-xl border border-[#E5DFD3] bg-white px-5 py-3 text-sm font-medium text-[#17221E] transition hover:bg-[#FAF8F3]"
            >
              <AppleIcon />
              {isVi ? 'Tiếp tục với Apple' : 'Continue with Apple'}
            </button>
          </div>

          {socialNote && (
            <p className="mt-3 rounded-xl bg-[#E7F1EC] p-3 text-xs leading-relaxed text-[#53635D]">
              {socialNote}
            </p>
          )}

          <p className="mt-5 text-center text-sm text-[#53635D]">
            {mode === 'login' ? (isVi ? 'Chưa có tài khoản?' : 'New here?') : isVi ? 'Đã có tài khoản?' : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => {
                setError('');
                setSocialNote('');
                onModeChange(mode === 'login' ? 'register' : 'login');
              }}
              className="font-semibold text-[#164E3F] hover:underline"
            >
              {mode === 'login'
                ? isVi
                  ? 'Tạo tài khoản'
                  : 'Sign up'
                : isVi
                  ? 'Đăng nhập'
                  : 'Log in'}
            </button>
          </p>

          <p className="mt-4 text-center text-[11px] leading-relaxed text-[#8A9691]">
            {isVi
              ? 'Thông tin của bạn được dùng để đăng nhập vào VietNomad, quản lý đặt chỗ và không chia sẻ cho bên thứ ba.'
              : 'Your information is used to sign in to VietNomad and manage bookings; it is never shared with third parties.'}
          </p>
        </div>
      </div>
    </div>
  );
}
