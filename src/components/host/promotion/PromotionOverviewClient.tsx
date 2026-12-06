'use client';

/**
 * Promotion overview (host console → Quảng bá).
 *
 * Two kinds of number appear here, each labelled with the basis it was counted
 * on. The advertising totals are what the storefront really recorded for this
 * host's campaigns in the selected period, per placement: cards seen, clicks on
 * them, click-through to the host's own website, and the detail views those
 * clicks led to. Bookings stay a window count, because the platform records the
 * booking but cannot prove the advertisement caused it. Anything the platform
 * did not observe — a campaign that ran before measurement began — says
 * "Chưa ghi nhận" instead of showing a zero.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePreferences } from '@/components/PreferencesProvider';
import {
  ATTRIBUTION_RULE,
  DELIVERY_CAUSE_LABEL,
  DELIVERY_NO_AUTOMATIC_CHANGE,
  IMPRESSION_RULE,
  INTERNAL_TRAFFIC_RULE,
  PHASE_LABEL,
} from './promotion-copy';
import type { PromotionConsoleData } from '@/modules/promotion-console';
import type { PlacementAdvertising } from '@/modules/ad-events';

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

  /**
   * Advertising totals for the selected period, summed over the placements.
   * `null` survives the sum: a period the platform could not measure stays
   * unmeasured rather than turning into a zero.
   */
  const advertising = useMemo(() => data.advertising[range] ?? [], [data.advertising, range]);
  const adTotals = useMemo(() => sumAdvertising(advertising), [advertising]);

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

      {data.deliveryAlerts.length > 0 && (
        <section
          className="rounded-2xl border border-[#E4B7B0] bg-[#FDF3F1] p-4"
          data-testid="delivery-alerts"
        >
          <h2 className="text-sm font-semibold text-[#8A2B1E]">
            {isVi
              ? `Quảng bá của bạn đang không hiển thị (${data.deliveryAlerts.length})`
              : `Your promotion is not being delivered (${data.deliveryAlerts.length})`}
          </h2>
          <ul className="mt-2 space-y-2 text-sm text-[#5A2A22]">
            {data.deliveryAlerts.map((alert) => (
              <li key={alert.id} data-testid={`delivery-alert-${alert.cause}`}>
                <span className="font-medium">
                  {placementLabel(alert.placement)}
                </span>{' '}
                — {isVi ? DELIVERY_CAUSE_LABEL[alert.cause]?.vi : DELIVERY_CAUSE_LABEL[alert.cause]?.en}
                <span className="block text-xs">
                  {isVi ? alert.detailVi : alert.detailEn}
                </span>
                <span className="block text-xs tabular-nums text-[#8A6A62]">
                  {isVi
                    ? `Ghi nhận ${alert.occurrences} lần, lần cuối ${alert.lastSeenAt.slice(0, 10)}.`
                    : `Seen ${alert.occurrences}×, last on ${alert.lastSeenAt.slice(0, 10)}.`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[#5A2A22]">
            {isVi ? DELIVERY_NO_AUTOMATIC_CHANGE.vi : DELIVERY_NO_AUTOMATIC_CHANGE.en}
          </p>
        </section>
      )}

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
        <MetricCard
          testId="metric-impressions"
          label={isVi ? 'Lượt hiển thị quảng cáo' : 'Ad impressions'}
          value={adTotals.impressions}
          note={isVi ? IMPRESSION_RULE.vi : IMPRESSION_RULE.en}
        />
        <MetricCard
          testId="metric-clicks"
          label={isVi ? 'Lượt nhấp vào thẻ tài trợ' : 'Clicks on the sponsored card'}
          value={adTotals.adClicks}
          note={
            adTotals.ctrPct === null
              ? isVi
                ? 'Chưa có lượt hiển thị nào được ghi nhận để tính tỷ lệ nhấp.'
                : 'No impression was recorded yet, so there is no click-through rate.'
              : isVi
                ? `Tỷ lệ nhấp ${adTotals.ctrPct}% trong kỳ này.`
                : `Click-through rate ${adTotals.ctrPct}% in this period.`
          }
        />
        <MetricCard
          testId="metric-website-clicks"
          label={isVi ? 'Lượt truy cập website chủ nhà' : 'Clicks to your own website'}
          value={adTotals.websiteClicks}
          note={
            isVi
              ? 'Từ phiên khách đi vào từ thẻ tài trợ.'
              : 'From visits that came in through the sponsored card.'
          }
        />
        <MetricCard
          testId="metric-attributed-views"
          label={isVi ? 'Lượt xem chi tiết từ quảng cáo' : 'Detail views from the ad'}
          value={adTotals.attributedStayViews}
          note={isVi ? ATTRIBUTION_RULE.vi : ATTRIBUTION_RULE.en}
        />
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
            {isVi
              ? 'Trong thời gian từng chiến dịch chạy, gồm cả lượt tự nhiên.'
              : 'During each campaign window, organic views included.'}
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
      </section>

      <div className="-mt-4 space-y-1 text-xs text-[#53635D]">
        <p data-testid="measurement-basis">
          {isVi ? INTERNAL_TRAFFIC_RULE.vi : INTERNAL_TRAFFIC_RULE.en}
        </p>
        {!adTotals.fullyMeasured && (
          <p data-testid="measurement-partial">
            {isVi
              ? `Kỳ này bắt đầu trước thời điểm hệ thống đo quảng cáo, nên số liệu được tính từ ${fmtDate(adTotals.measuredFromIso)}.`
              : `This period starts before advertising measurement began, so the figures cover ${fmtDate(adTotals.measuredFromIso)} onwards.`}
          </p>
        )}
      </div>

      <PlacementBreakdown rows={advertising} isVi={isVi} placementLabel={placementLabel} />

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

/**
 * One advertising figure. A number is a measurement; `null` is the absence of
 * one, and the card says so in as many words.
 */
/**
 * One advertising total. This is a count of what was recorded, so it is always
 * a number; a period that only partly falls inside the measured era says so
 * under the grid rather than pretending the earlier stretch was quiet.
 */
function MetricCard({
  testId,
  label,
  value,
  note,
}: {
  testId: string;
  label: string;
  value: number;
  note: string;
}) {
  return (
    <div className="rounded-2xl border border-[#E5DFD3] bg-white p-4" data-testid={testId}>
      <p className="text-xs text-[#53635D]">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-[#17221E]">{value}</p>
      <p className="mt-1 text-xs text-[#53635D]">{note}</p>
    </div>
  );
}

/** Advertising per placement, for the period the host selected. */
function PlacementBreakdown({
  rows,
  isVi,
  placementLabel,
}: {
  rows: PlacementAdvertising[];
  isVi: boolean;
  placementLabel: (key: string) => string;
}) {
  return (
    <section className="space-y-3" data-testid="placement-breakdown">
      <h2 className="text-sm font-semibold text-[#17221E]">
        {isVi ? 'Theo vị trí quảng bá' : 'By advertising placement'}
      </h2>
      <div className="overflow-x-auto rounded-2xl border border-[#E5DFD3] bg-white">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-xs text-[#53635D]">
            <tr>
              <th className="px-4 py-2.5 font-medium">{isVi ? 'Vị trí' : 'Placement'}</th>
              <th className="px-4 py-2.5 text-right font-medium">
                {isVi ? 'Chiến dịch' : 'Campaigns'}
              </th>
              <th className="px-4 py-2.5 text-right font-medium">
                {isVi ? 'Hiển thị' : 'Impressions'}
              </th>
              <th className="px-4 py-2.5 text-right font-medium">{isVi ? 'Nhấp' : 'Clicks'}</th>
              <th className="px-4 py-2.5 text-right font-medium">CTR</th>
              <th className="px-4 py-2.5 text-right font-medium">
                {isVi ? 'Website' : 'Website'}
              </th>
              <th className="px-4 py-2.5 text-right font-medium">
                {isVi ? 'Xem từ QC' : 'Views from ad'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0EBE1]">
            {rows.map((row) => (
              <tr key={row.placement} data-testid={`placement-row-${row.placement}`}>
                <td className="px-4 py-3 text-[#17221E]">{placementLabel(row.placement)}</td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                  {row.campaigns}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                  {row.impressions}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">{row.adClicks}</td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                  {row.ctrPct === null ? dash(isVi) : `${row.ctrPct}%`}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                  {row.websiteClicks}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                  {row.attributedStayViews}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** No ratio to show: the cell says so instead of printing a made-up percent. */
function dash(isVi: boolean) {
  return <span className="text-xs text-[#53635D]">{isVi ? 'Chưa ghi nhận' : 'Not recorded'}</span>;
}

/** Sums the placements into the totals of the selected period. */
function sumAdvertising(rows: PlacementAdvertising[]) {
  const sum = (pick: (row: PlacementAdvertising) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);

  const impressions = sum((row) => row.impressions);
  const adClicks = sum((row) => row.adClicks);
  return {
    impressions,
    adClicks,
    websiteClicks: sum((row) => row.websiteClicks),
    attributedStayViews: sum((row) => row.attributedStayViews),
    campaigns: sum((row) => row.campaigns),
    ctrPct: impressions > 0 ? Math.round((adClicks / impressions) * 1000) / 10 : null,
    fullyMeasured: rows.every((row) => row.fullyMeasured),
    measuredFromIso: rows.reduce(
      (earliest, row) => (row.measuredFromIso < earliest ? row.measuredFromIso : earliest),
      rows[0]?.measuredFromIso ?? new Date().toISOString()
    ),
  };
}
