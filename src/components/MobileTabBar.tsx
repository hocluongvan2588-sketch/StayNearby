'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Heart, Search, User } from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import { usePreferences } from './PreferencesProvider';
import { useAuth } from './AuthProvider';

/**
 * Mobile bottom tab bar (Airbnb app pattern): Explore / Wishlist / Account.
 * Hidden where another surface owns the bottom edge: listing detail (mobile
 * booking bar), host & admin consoles, and auth pages.
 */
export function MobileTabBar({ user }: { user: SessionUser | null }) {
  const pathname = usePathname() ?? '/';
  const { locale } = usePreferences();
  const { openAuth } = useAuth();
  const isVi = locale === 'vi';

  const isExploreArea =
    pathname === '/' ||
    pathname.startsWith('/stays') ||
    pathname.startsWith('/deals') ||
    pathname.startsWith('/destinations') ||
    pathname.startsWith('/lifestyles') ||
    pathname.startsWith('/guides') ||
    pathname.startsWith('/community');
  const isWishlistArea = pathname.startsWith('/dashboard');
  const isAuthArea =
    pathname.startsWith('/login') || pathname.startsWith('/register');

  const hidden =
    pathname.startsWith('/stays/') ||
    pathname.startsWith('/host') ||
    pathname.startsWith('/admin') ||
    isAuthArea;

  if (hidden) return null;

  const tabs = [
    {
      key: 'explore',
      href: '/',
      label: isVi ? 'Khám phá' : 'Explore',
      icon: Search,
      active: isExploreArea,
    },
    {
      key: 'wishlist',
      href: user ? '/dashboard' : '/login',
      label: isVi ? 'Yêu thích' : 'Wishlist',
      icon: Heart,
      active: isWishlistArea && Boolean(user),
    },
    {
      key: 'account',
      href: user ? '/dashboard' : '/login',
      label: user
        ? isVi
          ? 'Tài khoản'
          : 'Account'
        : isVi
          ? 'Đăng nhập'
          : 'Log in',
      icon: User,
      active: isAuthArea && !user,
    },
  ];

  return (
    <nav
      aria-label={isVi ? 'Điều hướng chính' : 'Primary'}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E5DFD3] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex max-w-lg items-stretch justify-around px-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={t.active ? 'page' : undefined}
              onClick={(e) => {
                // Signed-out taps on Wishlist/Account open the auth sheet
                // in place instead of navigating away from the page.
                if (!user && t.href === '/login') {
                  e.preventDefault();
                  openAuth();
                }
              }}
              className={`flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
                t.active ? 'text-[#C25E28]' : 'text-[#53635D]'
              }`}
            >
              <Icon
                className="h-5 w-5"
                fill={t.active && t.key === 'wishlist' ? 'currentColor' : 'none'}
              />
              <span>{t.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
