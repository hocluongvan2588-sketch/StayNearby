'use client';

import Link from 'next/link';
import { BRAND } from '@/lib/brand';
import type { DestinationSummary } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';

export function SiteFooter({
  destinations,
}: {
  destinations: DestinationSummary[];
}) {
  const { locale, hostCommissionPct, premiumRewardPct, platformConfig } =
    usePreferences();
  const isVi = locale === 'vi';
  const minNights = platformConfig.defaultMinNights;

  return (
    <footer className="mt-20 border-t border-[#E5DFD3] bg-[#0F392E] pb-20 text-[#FAF8F3] lg:pb-0">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="space-y-3">
            <div className="font-serif-display text-2xl font-semibold tracking-tight">
              {BRAND.name}
            </div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#E6B87A]">
              {BRAND.tagline}
            </div>
            <p className="text-sm leading-relaxed text-[#CDE0D9]">
              {isVi
                ? 'Chỗ ở theo tuần và theo tháng cho người sống và làm việc xa nhà. Khởi đầu tại Việt Nam, mở rộng sang các điểm đến tiếp theo. Giá minh bạch, khu dân cư bản địa.'
                : 'Weekly and monthly stays for people living and working away from home. Starting in Vietnam, expanding to more destinations. Transparent pricing, real neighbourhoods.'}
            </p>
            <p className="pt-1 text-xs text-[#A8C4BB]">
              {isVi
                ? `Lưu trú từ ${minNights} đêm · ${hostCommissionPct}% hoa hồng chủ nhà`
                : `${minNights}-night minimum · ${hostCommissionPct}% host commission`}
            </p>
          </div>

          <div>
            <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#E6B87A]">
              {isVi ? 'Thành phố tại Việt Nam' : 'Cities in Vietnam'}
            </h4>
            <ul className="space-y-2.5 text-sm text-[#CDE0D9]">
              {destinations.map((d) => (
                <li key={d.id}>
                  <Link href={`/destinations/${d.slug}`} className="transition hover:text-white">
                    {isVi ? d.nameVi : d.nameEn}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#E6B87A]">
              {isVi ? 'Dành cho khách thuê' : 'For Guests'}
            </h4>
            <ul className="space-y-2.5 text-sm text-[#CDE0D9]">
              <li>
                <Link href="/stays" className="transition hover:text-white">
                  {isVi ? `Tìm chỗ ở từ ${minNights} đêm` : `Search stays (${minNights}+ nights)`}
                </Link>
              </li>
              <li>
                <Link href="/deals" className="transition hover:text-white">
                  {isVi ? 'Ưu đãi theo tháng' : 'Monthly deals'}
                </Link>
              </li>
              <li>
                <Link href="/guides" className="transition hover:text-white">
                  {isVi ? 'Cẩm nang địa phương' : 'City & living guides'}
                </Link>
              </li>
              <li>
                <Link href="/membership" className="transition hover:text-white">
                  {isVi ? `Thẻ hội viên (Hoàn ${premiumRewardPct}%)` : `Membership (${premiumRewardPct}% credit)`}
                </Link>
              </li>
              <li>
                <Link href="/community" className="transition hover:text-white">
                  {isVi ? 'Cộng đồng & Sự kiện' : 'Community & events'}
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#E6B87A]">
              {isVi ? 'Dành cho chủ nhà' : 'For Hosts'}
            </h4>
            <ul className="space-y-2.5 text-sm text-[#CDE0D9]">
              <li>
                <Link href="/list-your-stay" className="transition hover:text-white">
                  {isVi ? 'Đăng cho thuê chỗ ở' : 'List a property'}
                </Link>
              </li>
              <li>
                <Link href="/host" className="transition hover:text-white">
                  {isVi ? 'Kênh quản lý chủ nhà' : 'Host Console'}
                </Link>
              </li>
              <li>
                <Link href="/admin" className="transition hover:text-white">
                  {isVi ? 'Trang quản trị' : 'Admin portal'}
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 border-t border-white/15 pt-6 text-xs text-[#A8C4BB]">
          <div>© {new Date().getFullYear()} {BRAND.name}.</div>
        </div>
      </div>
    </footer>
  );
}
