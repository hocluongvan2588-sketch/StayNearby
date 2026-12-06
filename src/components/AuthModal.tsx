'use client';

/**
 * The site-wide sign-in popup, opened by `openAuth()` from the header, the
 * mobile tab bar and every gated action (wishlist, checkout, event RSVP).
 *
 * This file is only the shell: overlay, close, tabs, brand, the privacy note.
 * Everything the visitor can do lives in `AuthForm`, the same component the
 * `/login` and `/register` pages render, so the popup and the pages can never
 * offer different capabilities again.
 */

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { usePreferences } from './PreferencesProvider';
import { AuthForm } from './AuthForm';
import type { SessionUser } from '@/lib/auth/session';
import type { DemoAccount } from '@/lib/demo-accounts';

type Mode = 'login' | 'register';

export function AuthModal({
  mode,
  onModeChange,
  onClose,
  onAuthed,
  demoAccounts = [],
}: {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onClose: () => void;
  onAuthed: (user: SessionUser) => void | Promise<void>;
  /** One-click demo logins; empty unless `NEXT_PUBLIC_ENABLE_DEMO` is on. */
  demoAccounts?: DemoAccount[];
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const panelRef = useRef<HTMLDivElement>(null);

  // `autoFocus` is unreliable inside an overlay, so nudge the first field once.
  useEffect(() => {
    const t = setTimeout(() => {
      panelRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    }, 60);
    return () => clearTimeout(t);
  }, [mode]);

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
      <div
        ref={panelRef}
        className="relative flex max-h-[92vh] w-full flex-col overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:max-h-[88vh] sm:w-full sm:max-w-md sm:rounded-2xl"
      >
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
            <span className="font-serif-display text-lg font-semibold text-[#17221E]">Stayora</span>
          </div>

          <h2 id="vn-auth-title" className="text-2xl font-semibold tracking-tight text-[#17221E]">
            {isVi ? 'Đăng nhập hoặc đăng ký' : 'Log in or sign up'}
          </h2>

          <div className="mt-5">
            {/* `key` remounts the form on a tab switch, so typed credentials and
                any half-finished MFA step never leak into the other mode. */}
            <AuthForm
              key={mode}
              variant={mode}
              onAuthed={onAuthed}
              demoAccounts={demoAccounts}
            />
          </div>

          <p className="mt-5 text-center text-sm text-[#53635D]">
            {mode === 'login'
              ? isVi
                ? 'Chưa có tài khoản?'
                : 'New here?'
              : isVi
                ? 'Đã có tài khoản?'
                : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => onModeChange(mode === 'login' ? 'register' : 'login')}
              className="font-semibold text-[#164E3F] hover:underline"
              data-testid="auth-mode-toggle"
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
              ? 'Thông tin của bạn được dùng để đăng nhập vào Stayora, quản lý đặt chỗ và không chia sẻ cho bên thứ ba.'
              : 'Your information is used to sign in to Stayora and manage bookings; it is never shared with third parties.'}
          </p>
        </div>
      </div>
    </div>
  );
}
