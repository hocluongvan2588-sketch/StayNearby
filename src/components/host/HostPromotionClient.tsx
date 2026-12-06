'use client';

/**
 * Promotion console for hosts (owner review 2026-12-06). A service page in
 * the host console, separate from listing creation and editing: pick an
 * eligible stay, pick a package, pay through the shared gateway, follow the
 * campaign. Prices arrive from platform settings, never from this file.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import type {
  PromotionConfig,
  PromotionEligibility,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';

interface TxState {
  id: string;
  mode: 'live' | 'sandbox';
  checkoutUrl: string | null;
  qrImageUrl: string | null;
}

const STATUS_LABEL = {
  pending_payment: { vi: 'Chờ thanh toán', en: 'Waiting for payment' },
  active: { vi: 'Đang chạy', en: 'Running' },
  cancelled: { vi: 'Đã hủy', en: 'Cancelled' },
} as const;

const REASON_LABEL = {
  sales_closed: {
    vi: 'Đăng ký quảng bá đang đóng.',
    en: 'Promotion registration is closed.',
  },
  not_live: {
    vi: 'Chưa được duyệt hiển thị.',
    en: 'Not approved and published yet.',
  },
  no_room: { vi: 'Chưa có phòng nào.', en: 'No room configured yet.' },
  not_quality: {
    vi: 'Cần Wi-Fi đã xác minh hoặc không gian làm việc sẵn sàng.',
    en: 'Needs verified Wi-Fi or a work-ready workspace.',
  },
} as const;

export function HostPromotionClient({
  initialEligibility,
  initialConfig,
  initialCampaigns,
}: {
  initialEligibility: PromotionEligibility[];
  initialConfig: PromotionConfig;
  initialCampaigns: StaySponsorshipInfo[];
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';

  const [eligibility, setEligibility] = useState(initialEligibility);
  const [config, setConfig] = useState(initialConfig);
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [stayId, setStayId] = useState('');
  const [days, setDays] = useState<number>(initialConfig.packages[0]?.days ?? 7);
  const [tx, setTx] = useState<TxState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const eligible = useMemo(() => eligibility.filter((e) => e.eligible), [eligibility]);
  const ineligible = useMemo(() => eligibility.filter((e) => !e.eligible), [eligibility]);
  const selected = eligible.find((e) => e.stayId === stayId) ?? eligible[0] ?? null;
  const pkg = config.packages.find((p) => p.days === days) ?? config.packages[0] ?? null;
  const running = campaigns.find((c) => c.status === 'active' && c.endsAt !== null) ?? null;

  async function refresh() {
    const res = await fetch('/api/host/promotions');
    const json = await res.json().catch(() => null);
    if (res.ok && json) {
      setEligibility(json.eligibility as PromotionEligibility[]);
      setConfig(json.config as PromotionConfig);
      setCampaigns(json.campaigns as StaySponsorshipInfo[]);
    }
  }

  async function register() {
    if (!selected || !pkg) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/host/promotions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stayId: selected.stayId, days: pkg.days }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          json?.error?.message ??
            (isVi ? 'Không tạo được đơn quảng bá.' : 'Could not create the promotion order.')
        );
      }
      const order = json.sponsorship as StaySponsorshipInfo;
      await openCheckout(order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function openCheckout(sponsorshipId: string) {
    const res = await fetch('/api/payments/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purpose: 'stay_sponsorship',
        provider: 'vietqr',
        sponsorshipId,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        json?.error?.message ??
          (isVi ? 'Không mở được thanh toán.' : 'Could not open the payment.')
      );
    }
    const t = json.transaction as TxState;
    if (t.mode === 'live' && t.checkoutUrl) {
      window.location.href = t.checkoutUrl;
      return;
    }
    setTx(t);
    if (t.mode === 'live') {
      pollRef.current = setInterval(async () => {
        const st = await fetch(`/api/payments/status?transactionId=${t.id}`).then((r) =>
          r.json().catch(() => null)
        );
        if (st?.transaction?.status === 'paid') {
          if (pollRef.current) clearInterval(pollRef.current);
          await refresh();
          setTx(null);
          setBusy(false);
        }
      }, 4000);
    }
  }

  async function confirmSandbox() {
    if (!tx) return;
    setBusy(true);
    setError('');
    const res = await fetch('/api/payments/confirm-sandbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactionId: tx.id }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(
        json?.error?.message ?? (isVi ? 'Xác nhận thất bại.' : 'Confirmation failed.')
      );
      setBusy(false);
      return;
    }
    await refresh();
    setTx(null);
    setBusy(false);
  }

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString(isVi ? 'vi-VN' : 'en-GB');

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
            ? 'Chỗ ở đang quảng bá gắn nhãn "Tài trợ" để khách phân biệt với kết quả tự nhiên.'
            : 'Promoted stays carry a "Sponsored" label so guests can tell them from organic results.'}
        </p>
      </header>

      {!config.enabled && (
        <p className="text-sm text-[#8A3D14]" data-testid="promotion-closed">
          {isVi ? 'Đăng ký quảng bá đang tạm đóng.' : 'Promotion registration is currently closed.'}
        </p>
      )}

      <section className="space-y-4" data-testid="promotion-register">
        <div className="space-y-1">
          <label htmlFor="promotion-stay" className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Cơ sở lưu trú' : 'Property'}
          </label>
          {eligible.length === 0 ? (
            <p className="text-sm text-[#53635D]">
              {isVi
                ? 'Bạn chưa có chỗ ở đủ điều kiện quảng bá.'
                : 'You have no stay eligible for promotion yet.'}
            </p>
          ) : (
            <select
              id="promotion-stay"
              value={selected?.stayId ?? ''}
              onChange={(e) => setStayId(e.target.value)}
              disabled={busy || !config.enabled}
              className="w-full max-w-md rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm text-[#17221E]"
            >
              {eligible.map((e) => (
                <option key={e.stayId} value={e.stayId}>
                  {isVi ? e.titleVi : e.titleEn}
                </option>
              ))}
            </select>
          )}
        </div>

        <ul className="list-disc space-y-1 pl-5 text-sm text-[#53635D]">
          <li>
            {isVi
              ? 'Ưu tiên hiển thị trong nhóm Nổi bật ở trang chủ và trang tìm kiếm.'
              : 'Priority in the Featured group on the home and search pages.'}
          </li>
          <li>
            {isVi ? 'Nhãn "Tài trợ" trên card chỗ ở.' : 'A "Sponsored" label on the stay card.'}
          </li>
          <li>
            {isVi
              ? 'Chiến dịch tự dừng khi hết thời hạn.'
              : 'The campaign stops itself when the period ends.'}
          </li>
        </ul>

        <table className="w-full max-w-lg text-sm">
          <thead>
            <tr className="border-b border-[#E5DFD3] text-left text-[#53635D]">
              <th className="py-2 pr-4 font-medium">{isVi ? 'Thời hạn' : 'Period'}</th>
              <th className="py-2 pr-4 font-medium">{isVi ? 'Giá' : 'Price'}</th>
              <th className="py-2 font-medium">
                {isVi ? 'Trung bình mỗi ngày' : 'Average per day'}
              </th>
            </tr>
          </thead>
          <tbody>
            {config.packages.map((p) => (
              <tr
                key={p.days}
                className={`cursor-pointer border-b border-[#F0EBE1] ${
                  days === p.days ? 'bg-[#FAF8F3]' : ''
                }`}
                onClick={() => setDays(p.days)}
              >
                <td className="py-2 pr-4">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="promotion-package"
                      checked={days === p.days}
                      onChange={() => setDays(p.days)}
                      disabled={busy || !config.enabled}
                    />
                    <span className="text-[#17221E]">
                      {isVi ? `${p.days} ngày` : `${p.days} days`}
                    </span>
                  </label>
                </td>
                <td className="py-2 pr-4 text-[#17221E]">{formatMoney(p.priceVnd)}</td>
                <td className="py-2 text-[#53635D]">
                  {formatMoney(Math.round(p.priceVnd / p.days))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {pkg && (
          <p className="text-sm font-semibold text-[#17221E]" data-testid="promotion-total">
            {isVi ? 'Tổng chi phí:' : 'Total:'} {formatMoney(pkg.priceVnd)}
          </p>
        )}

        {tx ? (
          <div className="space-y-3" data-testid="promotion-checkout">
            {tx.qrImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={tx.qrImageUrl}
                alt={isVi ? 'Mã QR thanh toán' : 'Payment QR code'}
                className="h-52 w-52 rounded-xl border border-[#E5DFD3] bg-white p-2"
              />
            )}
            <p className="text-sm text-[#53635D]">
              {tx.mode === 'sandbox'
                ? isVi
                  ? 'Cổng thanh toán đang ở chế độ thử. Nhấn nút bên dưới để mô phỏng chuyển khoản.'
                  : 'The payment gateway is in sandbox mode. Use the button below to simulate the transfer.'
                : isVi
                  ? 'Chuyển khoản đúng mã tham chiếu. Hệ thống xác nhận tự động khi nhận thanh toán.'
                  : 'Transfer with the exact reference code. The system confirms automatically when the payment arrives.'}
            </p>
            {tx.mode === 'sandbox' && (
              <button
                type="button"
                onClick={confirmSandbox}
                disabled={busy}
                className="rounded-xl bg-[#17221E] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black"
              >
                {isVi ? 'Tôi đã chuyển khoản' : 'I have sent the payment'}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={register}
            disabled={busy || !config.enabled || !selected || eligible.length === 0}
            className="rounded-xl bg-[#164E3F] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0F3A2E] disabled:opacity-50"
            data-testid="promotion-register-button"
          >
            {isVi ? 'Đăng ký quảng bá' : 'Register promotion'}
          </button>
        )}

        {error && <p className="text-sm text-[#8A3D14]">{error}</p>}

        {ineligible.length > 0 && (
          <div className="space-y-1" data-testid="promotion-ineligible">
            <h2 className="text-sm font-semibold text-[#17221E]">
              {isVi ? 'Chưa đủ điều kiện' : 'Not eligible yet'}
            </h2>
            <ul className="space-y-1 text-sm text-[#53635D]">
              {ineligible.map((e) => (
                <li key={e.stayId}>
                  {isVi ? e.titleVi : e.titleEn}:{' '}
                  {e.reasons
                    .filter((r) => r !== 'sales_closed')
                    .map((r) => (isVi ? REASON_LABEL[r].vi : REASON_LABEL[r].en))
                    .join(' ')}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {running && (
        <section className="space-y-2" data-testid="promotion-current">
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Chiến dịch hiện tại' : 'Current campaign'}
          </h2>
          <p className="text-sm text-[#53635D]">
            {isVi ? running.stayTitleVi : running.stayTitleEn} · {running.days}{' '}
            {isVi ? 'ngày' : 'days'} · {isVi ? 'từ' : 'from'} {running.startsAt && fmtDate(running.startsAt)}{' '}
            {isVi ? 'đến' : 'to'} {running.endsAt && fmtDate(running.endsAt)} ·{' '}
            {running.source === 'granted'
              ? isVi
                ? 'Được cấp'
                : 'Granted'
              : isVi
                ? 'Đã thanh toán'
                : 'Paid'}
          </p>
        </section>
      )}

      {campaigns.length > 0 && (
        <section className="space-y-2" data-testid="promotion-history">
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Lịch sử quảng bá' : 'Promotion history'}
          </h2>
          <table className="w-full max-w-2xl text-sm">
            <thead>
              <tr className="border-b border-[#E5DFD3] text-left text-[#53635D]">
                <th className="py-2 pr-4 font-medium">{isVi ? 'Ngày tạo' : 'Created'}</th>
                <th className="py-2 pr-4 font-medium">{isVi ? 'Chỗ ở' : 'Stay'}</th>
                <th className="py-2 pr-4 font-medium">{isVi ? 'Thời hạn' : 'Period'}</th>
                <th className="py-2 pr-4 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
                <th className="py-2 font-medium">{isVi ? 'Chi phí' : 'Cost'}</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id} className="border-b border-[#F0EBE1]">
                  <td className="py-2 pr-4 text-[#53635D]">{fmtDate(c.createdAt)}</td>
                  <td className="py-2 pr-4 text-[#17221E]">
                    {isVi ? c.stayTitleVi : c.stayTitleEn}
                  </td>
                  <td className="py-2 pr-4 text-[#17221E]">
                    {c.days} {isVi ? 'ngày' : 'days'}
                  </td>
                  <td className="py-2 pr-4 text-[#17221E]">
                    {isVi ? STATUS_LABEL[c.status].vi : STATUS_LABEL[c.status].en}
                  </td>
                  <td className="py-2 text-[#17221E]">
                    {c.source === 'granted'
                      ? isVi
                        ? 'Được cấp'
                        : 'Granted'
                      : formatMoney(c.priceVnd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
