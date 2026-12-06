'use client';

/**
 * Navigation inside the promotion module: overview, create, active, history.
 * A plain segmented row, scrollable on a phone — the module is one console
 * item, and these are its four views.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { usePreferences } from '@/components/PreferencesProvider';

const TABS = [
  { href: '/host/promotion', vi: 'Tổng quan', en: 'Overview' },
  { href: '/host/promotion/new', vi: 'Tạo chiến dịch', en: 'Create campaign' },
  { href: '/host/promotion/campaigns', vi: 'Đang hoạt động', en: 'Active' },
  { href: '/host/promotion/history', vi: 'Lịch sử', en: 'History' },
] as const;

export function PromotionTabs() {
  const pathname = usePathname() ?? '/host/promotion';
  const isVi = usePreferences().locale === 'vi';

  return (
    <nav className="-mx-1 flex gap-6 overflow-x-auto border-b border-[#E5DFD3] px-1 text-sm" data-testid="promotion-tabs">
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`-mb-px shrink-0 border-b-2 pb-2.5 ${
              active
                ? 'border-[#164E3F] font-semibold text-[#17221E]'
                : 'border-transparent text-[#53635D] hover:text-[#17221E]'
            }`}
            aria-current={active ? 'page' : undefined}
          >
            {isVi ? tab.vi : tab.en}
          </Link>
        );
      })}
    </nav>
  );
}
