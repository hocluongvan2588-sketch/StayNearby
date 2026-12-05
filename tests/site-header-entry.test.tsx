// @vitest-environment jsdom
/**
 * Header entry contract (item 4 of the owner's list).
 *
 * The shell must not compete with the page below it: search lives in the
 * homepage search bar and on /stays, so the header keeps no search capsule.
 * And a signed-out visitor gets ONE account button — the auth modal already
 * switches between login and signup, so two buttons only split the same door
 * in half. Pinned on both the desktop cluster and the mobile drawer.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteHeader } from '@/components/SiteHeader';
import type { SessionUser } from '@/lib/auth/session';

const { openAuth } = vi.hoisted(() => ({ openAuth: vi.fn() }));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: null, openAuth }),
}));

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: 'vi' as const,
    currency: 'VND' as const,
    setLocale: vi.fn(),
    setCurrency: vi.fn(),
    platformConfig: {
      serviceFeeRate: 0.12,
      hostCommissionRate: 0,
      vatDiscountRate: 0.05,
      premiumRewardRate: 0.04,
      defaultMinNights: 7,
      fxRates: { VND: 1 },
    },
    serviceFeePct: 12,
    hostCommissionPct: 0,
    vatDiscountPct: 5,
    premiumRewardPct: 4,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
    compareList: [],
    toggleCompare: vi.fn(),
    clearCompare: vi.fn(),
  }),
}));

const guest = null;
const member = {
  id: 'user-1',
  email: 'guest@example.com',
  fullName: 'Guest One',
  role: 'nomad',
  nationality: 'VN',
  preferredLocale: 'vi',
  preferredCurrency: 'VND',
  membershipTier: 'free',
  membershipExpiresAt: null,
  rewardCreditVnd: 0,
  vatTaxId: null,
  phone: null,
} as unknown as SessionUser;

function renderHeader(user: SessionUser | null = guest) {
  return render(<SiteHeader user={user} destinations={[]} lifestyles={[]} />);
}

afterEach(() => {
  cleanup();
  openAuth.mockClear();
});

describe('search stays out of the shell', () => {
  it('renders no search capsule — the page below owns search', () => {
    renderHeader();
    expect(
      screen.queryByRole('link', { name: /Tìm kiếm chỗ ở|Search stays/ })
    ).toBeNull();
    expect(document.body.textContent).not.toContain('Tìm kiếm chỗ ở');
    // Browse entry points remain: the stays nav link and the host CTA.
    expect(screen.getByRole('link', { name: 'Chỗ ở' }).getAttribute('href')).toBe('/stays');
    expect(screen.getByRole('link', { name: 'Cho thuê nhà' })).toBeTruthy();
  });
});

describe('one account door', () => {
  it('shows a single auth button on desktop that opens the shared modal', () => {
    renderHeader();
    const entries = screen.getAllByTestId('header-auth-entry');
    expect(entries).toHaveLength(1);
    expect(entries[0].textContent).toBe('Đăng nhập / Đăng ký');
    // No leftover standalone signup button next to it.
    expect(
      screen.queryByRole('button', { name: /^Đăng ký$/ })
    ).toBeNull();

    fireEvent.click(entries[0]);
    expect(openAuth).toHaveBeenCalledTimes(1);
    expect(openAuth).toHaveBeenCalledWith({ mode: 'login' });
  });

  it('keeps the drawer to the same single entry', () => {
    renderHeader();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Menu' }));
    const drawer = screen.getByTestId('mobile-drawer');
    const entries = drawer.querySelectorAll('[data-testid="header-auth-entry"]');
    expect(entries).toHaveLength(1);
    expect(entries[0].textContent).toBe('Đăng nhập / Đăng ký');
    // The old standalone signup button is gone from the drawer too.
    const labels = Array.from(drawer.querySelectorAll('button')).map(
      (b) => (b.textContent ?? '').trim()
    );
    expect(labels).not.toContain('Đăng ký');

    fireEvent.click(entries[0] as HTMLElement);
    // Drawer closes with the same click that opens the modal.
    expect(screen.queryByTestId('mobile-drawer')).toBeNull();
    expect(openAuth).toHaveBeenCalledTimes(1);
  });

  it('drops the auth entry once signed in', () => {
    renderHeader(member);
    expect(screen.queryAllByTestId('header-auth-entry')).toHaveLength(0);
    expect(screen.getByRole('link', { name: /Guest/ }).getAttribute('href')).toBe('/dashboard');
  });
});
