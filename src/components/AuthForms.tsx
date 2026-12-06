'use client';

/**
 * Page shells for `/login` and `/register`.
 *
 * These used to hold a second, divergent copy of the sign-in logic — MFA but no
 * Google/Apple, a demo panel that was always handed an empty list. All of that
 * now lives in `AuthForm`, the same component the site-wide modal renders, and
 * these two only provide what a page has and a popup does not: the heading, the
 * card, and the link that walks between the two routes.
 */

import Link from 'next/link';
import { usePreferences } from './PreferencesProvider';
import { AuthForm } from './AuthForm';
import type { DemoAccount } from '@/lib/demo-accounts';

export function LoginClient({
  nextPath,
  demoAccounts = [],
}: {
  nextPath: string;
  demoAccounts?: DemoAccount[];
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';

  return (
    <div className="mx-auto max-w-lg px-4 py-12 sm:px-6">
      <div className="space-y-5 rounded-2xl border border-[#E5DFD3] bg-white p-6 sm:p-10">
        <div>
          <span className="text-xs font-semibold text-[#C25E28]">
            {isVi ? 'Tài khoản Stayora' : 'Stayora Account'}
          </span>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#17221E]">
            {isVi ? 'Đăng nhập' : 'Log in'}
          </h1>
          <p className="mt-1 text-sm text-[#53635D]">
            {isVi
              ? 'Xem lịch đặt phòng, tiền thưởng hoàn lại hoặc trang quản lý nhà.'
              : 'Manage your bookings, reward credit, or host listings.'}
          </p>
        </div>

        <AuthForm variant="login" nextPath={nextPath || null} demoAccounts={demoAccounts} />

        <p className="text-xs text-[#53635D]">
          {isVi ? 'Chưa có tài khoản?' : 'New here?'}{' '}
          <Link
            href={`/register${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ''}`}
            className="font-semibold text-[#164E3F] hover:underline"
          >
            {isVi ? 'Tạo tài khoản miễn phí' : 'Create a free account'}
          </Link>
        </p>
      </div>
    </div>
  );
}

export function RegisterClient({
  nextPath,
  demoAccounts = [],
}: {
  nextPath?: string;
  demoAccounts?: DemoAccount[];
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';

  return (
    <div className="mx-auto max-w-lg px-4 py-12 sm:px-6">
      <div className="space-y-6 rounded-2xl border border-[#E5DFD3] bg-white p-8">
        <div>
          <span className="text-xs font-semibold text-[#164E3F]">
            {isVi ? 'Đăng ký miễn phí' : 'Sign up free'}
          </span>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#17221E]">
            {isVi ? 'Tạo tài khoản Stayora' : 'Create your Stayora account'}
          </h1>
          <p className="mt-1 text-sm text-[#53635D]">
            {isVi
              ? 'Đặt phòng trực tiếp với chủ nhà, lưu chỗ ở yêu thích và đăng ký tham gia sự kiện.'
              : 'Book stays directly, save favorites, and RSVP to local events.'}
          </p>
        </div>

        <AuthForm variant="register" nextPath={nextPath || null} demoAccounts={demoAccounts} />

        <p className="text-xs text-[#53635D]">
          {isVi ? 'Đã có tài khoản?' : 'Already have an account?'}{' '}
          <Link
            href={`/login${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ''}`}
            className="font-semibold text-[#164E3F] hover:underline"
          >
            {isVi ? 'Đăng nhập' : 'Log in'}
          </Link>
        </p>
      </div>
    </div>
  );
}
