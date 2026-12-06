'use client';

/**
 * Promotion overview (host console → Quảng bá).
 *
 * Only measurements the platform actually records are shown as numbers: stay
 * detail views and bookings inside each campaign's own window. Impressions,
 * click-through and clicks to the host's own website are not recorded anywhere
 * in the codebase yet, so they appear as an explicit "not recorded" state
 * rather than an estimate.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePreferences } from '@/components/PreferencesProvider';
import { PHASE_LABEL, UNMEASURED_METRICS, UNMEASURED_NOTE } from './promotion-copy';
import type { PromotionConsoleData } from '@/modules/promotion-console';

const RANGES = [
  { key: '7d', days: 7, vi: '7 ngày', en: '7 days' },
  { key: '30d', days: 30, vi: '30 ngày', en: '30 days' },
  { key: '90d', days: 90, vi: '90 ngày', en: '90 days' },
  { key: 'all', days: null, vi: 'Toàn bộ', en: 'All time' },
] as const;

export function PromotionOverviewClient({ data }: { data: PromotionConsoleData }) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('30d');

  const selected = RANGES.find((r) => r.key === range) ?? RANGES[1];

  // The reference date comes from the server; reading the clock during a
  // render would make the filter change between renders.
  const campaigns = useMemo(() => {
    if (selected.days === null) return data.campaigns;
    const today = new Date(`${data.todayIso}T00:00:00Z`).getTime();
    const from = today - selected.days * 86_400_000;
    return data.campaigns.filter((c) => new Date(c.createdAt).getTime() >= from);
  }, [data.campaigns, data.todayIso, selected.days]);

  const running = campaigns.filter((c) => c.phase === 'running');
  const scheduled = campaigns.filter((c) => c.phase === 'scheduled');
  const awaiting = campaigns.filter((c) => c.phase === 'awaiting_payment');

  const totals = campaigns.reduce(
    (acc, c) => {
      const metrics = data.metrics[c.id];
      acc.stayViews += metrics?.stayViews ?? 0;
      acc.bookings += metrics?.bookings ?? 0;
      acc.spent += c.source === 'granted' ? 0 : c.phase === 'awaiting_payment' ? 0 : c.priceVnd;
      return acc;
    },
    { stayViews: 0, bookings: 0, spent: 0 }
  );

  const placementLabel = (key: string) => {
    const placement = data.placements.find((p) => p.key === key);
    if (!placement) return key;
    return isVi ? placement.labelVi : placement.labelEn;
  };

  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(isVi ? 'vi-VN' : 'en-GB');

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="font-serif-display text-2xl font-semibold text-[#17221E]">
          {isVi ? 'Quảng bá chỗ ở' : 'Promote your property'}
        </h1>
        <p className="max-w-2xl text-sm text-[#53635D]">
          {isVi
            ? 'Chỗ ở được ưu tiên hiển thị tại các vị trí quảng bá trên Stayora.'
            : 'Your stay gets priority in the promoted positions on Stayora.'}{' '}
          {isVi
            ? 'Chỗ ở đang quảng bá gắn nhãn "Tài trợ" để khách phân biệt với kết quả tự nhiên. Quảng bá là tự nguyện và không ảnh hưởng xét duyệt hay thứ hạng tự nhiên.'
            : 'Promoted stays carry a "Sponsored" label so guests can tell them from organic results. Promotion is voluntary and does not affect review or organic ranking.'}
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {RANGES.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setRange(option.key)}
            className={`rounded-lg border px-3 py-1.5 font-medium ${
              range === option.key
                ? 'border-[#17221E] bg-[#17221E] text-white'
                : 'border-[#E5DFD3] bg-white text-[#53635D]'
            }`}
            data-testid={`range-${option.key}`}
          >
            {isVi ? option.vi : option.en}
          </button>
        ))}
      </div>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="promotion-kpis">
        <div className="rounded-2xl border border-[#E5DFD3] bg-white p-4">
          <p className="text-xs text-[#53635D]">{isVi ? 'Chiến dịch đang chạy' : 'Running campaigns'}</p>
          <p className="mt-1 text-2xl font-semibold text-[#17221E]">{running.length}</p>
          {scheduled.length > 0 && (
            <p className="mt-1 text-xs text-[#53635D]">
              {isVi ? `${scheduled.length} đã lên lịch` : `${scheduled.length} scheduled`}
            </p>
          )}
        </div>
        <div className="rounded-2xl border border-[#E5DFD3] bg-white p-4">
          <p className="text-xs text-[#53635D]">
            {isVi ? 'Lượt xem trang chi tiết' : 'Stay detail views'}
          </p>
          <p className="mt-1 text-2xl font-semibold text-[#17221E]">{totals.stayViews}</p>
          <p className="mt-1 text-xs text-[#53635D]">
            {isVi ? 'Trong thời gian từng chiến dịch chạy.' : 'During each campaign window.'}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E5DFD3] bg-white p-4">
          <p className="text-xs text-[#53635D]">{isVi ? 'Lượt đặt ghi nhận' : 'Bookings recorded'}</p>
          <p className="mt-1 text-2xl font-semibold text-[#17221E]">{totals.bookings}</p>
          <p className="mt-1 text-xs text-[#53635D]">
            {isVi
              ? 'Đặt trong thời gian chiến dịch, chưa suy ra từ quảng bá.'
              : 'Booked during the window, not attributed to the campaign.'}
          </p>
        </div>
        {UNMEASURED_METRICS.map((metric) => (
          <div key={metric.key} className="rounded-2xl border border-dashed border-[#E5DFD3] bg-[#FAF8F3] p-4">
            <p className="text-xs text-[#53635D]">{isVi ? metric.vi : metric.en}</p>
            <p className="mt-1 text-sm font-medium text-[#53635D]" data-testid={`unmeasured-${metric.key}`}>
              {isVi ? 'Chưa ghi nhận' : 'Not recorded'}
            </p>
            <p className="mt-1 text-xs text-[#53635D]">
              {isVi ? UNMEASURED_NOTE.vi : UNMEASURED_NOTE.en}
            </p>
          </div>
        ))}
      </section>

      <section className="space-y-3" data-testid="promotion-active-summary">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Chiến dịch đang hoạt động' : 'Active campaigns'}
          </h2>
          <Link href="/host/promotion/new" className="text-sm font-medium text-[#164E3F]">
            {isVi ? 'Tạo chiến dịch' : 'Create a campaign'}
          </Link>
        </div>

        {running.length + scheduled.length + awaiting.length === 0 ? (
          <div className="rounded-2xl border border-[#E5DFD3] bg-white p-6 text-sm text-[#53635D]">
            {isVi
              ? 'Bạn chưa có chiến dịch nào đang chạy.'
              : 'You have no campaign running right now.'}
          </div>
        ) : (
          <ul className="divide-y divide-[#F0EBE1] rounded-2xl border border-[#E5DFD3] bg-white">
            {[...running, ...scheduled, ...awaiting].map((campaign) => (
              <li key={campaign.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#17221E]">
                    {isVi ? campaign.stayTitleVi : campaign.stayTitleEn}
                  </p>
                  <p className="text-xs text-[#53635D]">
                    {placementLabel(campaign.placement)} · {campaign.days} {isVi ? 'ngày' : 'days'}
                    {campaign.startsAt ? ` · ${fmtDate(campaign.startsAt)} → ${campaign.endsAt ? fmtDate(campaign.endsAt) : ''}` : ''}
                  </p>
                </div>
                <span className="text-xs font-medium text-[#164E3F]">
                  {isVi ? PHASE_LABEL[campaign.phase].vi : PHASE_LABEL[campaign.phase].en}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.campaigns.length > 0 && (
        <section className="space-y-3" data-testid="promotion-history-summary">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-[#17221E]">
              {isVi ? 'Chiến dịch gần đây' : 'Recent campaigns'}
            </h2>
            <Link href="/host/promotion/history" className="text-sm font-medium text-[#164E3F]">
              {isVi ? 'Xem lịch sử' : 'View history'}
            </Link>
          </div>
          <ul className="divide-y divide-[#F0EBE1] rounded-2xl border border-[#E5DFD3] bg-white">
            {data.campaigns.slice(0, 5).map((campaign) => (
              <li key={campaign.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 truncate text-[#17221E]">
                  {isVi ? campaign.stayTitleVi : campaign.stayTitleEn}
                </span>
                <span className="text-xs text-[#53635D]">
                  {placementLabel(campaign.placement)} ·{' '}
                  {isVi ? PHASE_LABEL[campaign.phase].vi : PHASE_LABEL[campaign.phase].en}
                  {campaign.source === 'granted'
                    ? isVi
                      ? ' · Được cấp'
                      : ' · Granted'
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
