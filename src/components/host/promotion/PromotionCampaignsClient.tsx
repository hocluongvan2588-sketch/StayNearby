'use client';

/**
 * Campaign management (host console → Quảng bá): the campaigns that are live or
 * scheduled, and the ones that ended. One component, two views, the same
 * columns: stay, placement, window, cost, status, effect.
 *
 * Effect columns only carry recorded numbers. Where the platform has no
 * measurement yet the cell says so, because an invented figure would be worse
 * than an empty one.
 */
import { usePreferences } from '@/components/PreferencesProvider';
import { PHASE_LABEL, UNMEASURED_METRICS, UNMEASURED_NOTE } from './promotion-copy';
import type { PromotionConsoleData } from '@/modules/promotion-console';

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
          <table className="w-full min-w-[46rem] text-left text-sm" data-testid="campaigns-table">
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
                  {isVi ? 'Lượt xem' : 'Detail views'}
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
                      {metrics ? metrics.stayViews : '—'}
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

      <section className="rounded-2xl border border-dashed border-[#E5DFD3] bg-[#FAF8F3] p-4">
        <h2 className="text-sm font-semibold text-[#17221E]">
          {isVi ? 'Chỉ số chưa ghi nhận' : 'Measurements not recorded yet'}
        </h2>
        <ul className="mt-2 space-y-1 text-sm text-[#53635D]">
          {UNMEASURED_METRICS.map((metric) => (
            <li key={metric.key}>
              {isVi ? metric.vi : metric.en} — {isVi ? 'chưa ghi nhận' : 'not recorded'}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[#53635D]">{isVi ? UNMEASURED_NOTE.vi : UNMEASURED_NOTE.en}</p>
      </section>
    </div>
  );
}
