'use client';

/**
 * Campaign management (host console → Quảng bá): the campaigns that are live or
 * scheduled, and the ones that ended. One component, two views, the same
 * columns: stay, placement, window, cost, status, effect.
 *
 * The effect columns carry what the platform recorded for that campaign: cards
 * seen, clicks on them, the click-through rate those two make, clicks through to
 * the host's own website, and detail views split into the ones the ad brought
 * and the ones the listing had anyway. A campaign that ran before advertising
 * measurement began shows "Chưa ghi nhận" in those cells, because a zero there
 * would claim a measurement nobody took. Bookings stay a window count.
 */
import { usePreferences } from '@/components/PreferencesProvider';
import {
  ATTRIBUTION_RULE,
  IMPRESSION_RULE,
  INTERNAL_TRAFFIC_RULE,
  PHASE_LABEL,
  UNMEASURED_NOTE,
} from './promotion-copy';
import type { PromotionConsoleData } from '@/modules/promotion-console';
import type { CampaignMetrics } from '@/modules/sponsorships';

export function PromotionCampaignsClient({
  data,
  mode,
}: {
  data: PromotionConsoleData;
  mode: 'active' | 'history';
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';

  const rows = data.campaigns.filter((campaign) =>
    mode === 'active'
      ? campaign.phase === 'running' ||
        campaign.phase === 'scheduled' ||
        campaign.phase === 'awaiting_payment'
      : campaign.phase === 'ended' || campaign.phase === 'cancelled'
  );

  const placementLabel = (key: string) => {
    const placement = data.placements.find((p) => p.key === key);
    return placement ? (isVi ? placement.labelVi : placement.labelEn) : key;
  };

  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(isVi ? 'vi-VN' : 'en-GB');

  // A row without measurements is a row the platform did not observe, and the
  // table says so once, below, instead of printing zeros.
  const anyUnmeasured = rows.some((campaign) => {
    const metrics: CampaignMetrics | undefined = data.metrics[campaign.id];
    return !metrics || metrics.measured === false;
  });

  const titles = {
    active: {
      vi: 'Chiến dịch đang hoạt động',
      en: 'Active campaigns',
    },
    history: { vi: 'Lịch sử chiến dịch', en: 'Campaign history' },
  } as const;

  const empties = {
    active: {
      vi: 'Không có chiến dịch nào đang chạy hoặc đã lên lịch.',
      en: 'No campaign is running or scheduled.',
    },
    history: {
      vi: 'Chưa có chiến dịch nào kết thúc.',
      en: 'No campaign has ended yet.',
    },
  } as const;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="font-serif-display text-2xl font-semibold text-[#17221E]">
          {isVi ? titles[mode].vi : titles[mode].en}
        </h1>
        <p className="text-sm text-[#53635D]">
          {isVi
            ? 'Số liệu tính trong thời gian từng chiến dịch, từ dữ liệu hệ thống ghi nhận.'
            : 'Figures cover each campaign window and come from recorded platform data.'}
        </p>
      </header>

      {rows.length === 0 ? (
        <div
          className="rounded-2xl border border-[#E5DFD3] bg-white p-8 text-center text-sm text-[#53635D]"
          data-testid="campaigns-empty"
        >
          {isVi ? empties[mode].vi : empties[mode].en}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E5DFD3] bg-white">
          <table className="w-full min-w-[68rem] text-left text-sm" data-testid="campaigns-table">
            <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-xs text-[#53635D]">
              <tr>
                <th className="px-4 py-2.5 font-medium">{isVi ? 'Chỗ ở' : 'Stay'}</th>
                <th className="px-4 py-2.5 font-medium">{isVi ? 'Vị trí' : 'Placement'}</th>
                <th className="px-4 py-2.5 font-medium">
                  {isVi ? 'Bắt đầu — kết thúc' : 'Start — end'}
                </th>
                <th className="px-4 py-2.5 font-medium">{isVi ? 'Chi phí' : 'Cost'}</th>
                <th className="px-4 py-2.5 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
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
                <th className="px-4 py-2.5 text-right font-medium">
                  {isVi ? 'Xem tự nhiên' : 'Organic views'}
                </th>
                <th className="px-4 py-2.5 text-right font-medium">
                  {isVi ? 'Lượt đặt' : 'Bookings'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EBE1]">
              {rows.map((campaign) => {
                const metrics = data.metrics[campaign.id];
                return (
                  <tr key={campaign.id}>
                    <td className="px-4 py-3 text-[#17221E]">
                      {isVi ? campaign.stayTitleVi : campaign.stayTitleEn}
                      <span className="block text-xs text-[#53635D]">
                        {campaign.days} {isVi ? 'ngày' : 'days'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#53635D]">{placementLabel(campaign.placement)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[#53635D]">
                      {campaign.startsAt
                        ? `${fmtDate(campaign.startsAt)} — ${campaign.endsAt ? fmtDate(campaign.endsAt) : ''}`
                        : campaign.scheduledStart
                          ? isVi
                            ? `Dự kiến ${fmtDate(campaign.scheduledStart)}`
                            : `Planned ${fmtDate(campaign.scheduledStart)}`
                          : isVi
                            ? 'Chưa bắt đầu'
                            : 'Not started'}
                    </td>
                    <td className="px-4 py-3 text-[#17221E]">
                      {campaign.source === 'granted'
                        ? isVi
                          ? 'Được cấp'
                          : 'Granted'
                        : formatMoney(campaign.priceVnd)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-[#17221E]">
                      {isVi ? PHASE_LABEL[campaign.phase].vi : PHASE_LABEL[campaign.phase].en}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {figure(metrics?.impressions, isVi)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {figure(metrics?.adClicks, isVi)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {metrics?.ctrPct === undefined || metrics?.ctrPct === null
                        ? figure(null, isVi)
                        : `${metrics.ctrPct}%`}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {figure(metrics?.websiteClicks, isVi)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {figure(metrics?.attributedStayViews, isVi)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {metrics ? metrics.organicStayViews : figure(null, isVi)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#17221E]">
                      {metrics ? metrics.bookings : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {anyUnmeasured && (
        <section
          className="rounded-2xl border border-dashed border-[#E5DFD3] bg-[#FAF8F3] p-4"
          data-testid="campaigns-unmeasured"
        >
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Chỉ số chưa ghi nhận' : 'Measurements not recorded yet'}
          </h2>
          <p className="mt-2 text-sm text-[#53635D]">
            {isVi
              ? 'Chiến dịch chạy trước thời điểm hệ thống bắt đầu đo quảng cáo thì không có số hiển thị, số nhấp hay tỷ lệ nhấp.'
              : 'A campaign that ran before the platform began measuring advertising has no impressions, clicks or click-through rate.'}
          </p>
          <p className="mt-2 text-xs text-[#53635D]">
            {isVi ? UNMEASURED_NOTE.vi : UNMEASURED_NOTE.en}
          </p>
        </section>
      )}

      <section className="space-y-1 rounded-2xl border border-[#E5DFD3] bg-white p-4 text-xs text-[#53635D]" data-testid="campaigns-measurement-rules">
        <p>{isVi ? IMPRESSION_RULE.vi : IMPRESSION_RULE.en}</p>
        <p>{isVi ? ATTRIBUTION_RULE.vi : ATTRIBUTION_RULE.en}</p>
        <p>{isVi ? INTERNAL_TRAFFIC_RULE.vi : INTERNAL_TRAFFIC_RULE.en}</p>
      </section>
    </div>
  );
}

/** A recorded figure, or the honest absence of one. */
function figure(value: number | null | undefined, isVi: boolean) {
  if (typeof value === 'number') return value;
  return (
    <span className="text-xs text-[#53635D]">{isVi ? 'Chưa ghi nhận' : 'Not recorded'}</span>
  );
}
