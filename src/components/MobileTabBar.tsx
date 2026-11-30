'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  Heart,
  MessageSquare,
  Search,
  Sunrise,
  User,
} from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import { usePreferences } from './PreferencesProvider';
import { useAuth } from './AuthProvider';

/**
 * Mobile bottom tab bar (5 items: Khám phá, Yêu thích, Chuyến đi, Tin nhắn, Tài khoản)
 * Outline icons, active color brand green (#164E3F).
 * Safe area support. Hidden at Checkout/focused screens.
 */
export function MobileTabBar({ user }: { user: SessionUser | null }) {
  const pathname = usePathname() ?? '/';
  const { locale } = usePreferences();
  const { openAuth } = useAuth();
  const isVi = locale === 'vi';

  // Hidden at Checkout and focused screens
  const isCheckout = pathname.startsWith('/stays/') && pathname.includes('/checkout');
  const isFocused = pathname.startsWith('/host') || pathname.startsWith('/admin') || isCheckout;
  const isAuthArea = pathname.startsWith('/login') || pathname.startsWith('/register');

  if (isFocused || isAuthArea) return null;

  // Areas for active state
  const isExploreArea =
    pathname === '/' ||
    pathname.startsWith('/stays') ||
    pathname.startsWith('/deals') ||
    pathname.startsWith('/destinations') ||
    pathname.startsWith('/lifestyles') ||
    pathname.startsWith('/guides') ||
    pathname.startsWith('/community');
  const isWishlistArea = pathname.startsWith('/dashboard');
  const isTripArea = pathname.startsWith('/dashboard'); // Chuyến đi (Dashboard/Trips)
  const isMessageArea = pathname.startsWith('/messages') || pathname.startsWith('/dashboard'); // Simplified
  const isAccountArea = pathname.startsWith('/dashboard') || isAuthArea;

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
      key: 'trip',
      href: user ? '/dashboard' : '/login',
      label: isVi ? 'Chuyến đi' : 'Trips',
      icon: Sunrise,
      active: isTripArea && Boolean(user),
    },
    {
      key: 'message',
      href: user ? '/dashboard' : '/login',
      label: isVi ? 'Tin nhắn' : 'Messages',
      icon: MessageSquare,
      active: isMessageArea && Boolean(user),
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
      active: isAccountArea && !user,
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
                if (!user && (t.href === '/login' || t.key === 'wishlist' || t.key === 'trip' || t.key === 'message')) {
                  e.preventDefault();
                  openAuth();
                }
              }}
              className={`flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
                t.active ? 'text-[#164E3F]' : 'text-[#53635D]'
              }`}
            >
              <Icon
                className={`h-5 w-5 ${t.active ? 'fill-[#164E3F]' : 'fill-none'}`}
                strokeWidth={t.active ? 0 : 2}
              />
              <span>{t.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
