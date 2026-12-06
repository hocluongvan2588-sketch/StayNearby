'use client';

/**
 * Create a promotion campaign (host console → Quảng bá → Tạo chiến dịch).
 *
 * Desktop is a two-column layout, about 55/45: the choices on the left, the
 * placement preview on the right, where it stays put while the form scrolls. On
 * a phone the same form stacks and the preview sits below it with a jump link,
 * so it stays one tap away.
 *
 * Every commercial number on this screen comes from platform settings through
 * the server props. Nothing here knows a price.
 */
import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePreferences } from '@/components/PreferencesProvider';
import { addDaysIso } from '@/lib/dates';
import { PromotionPlacementPreview } from './PromotionPlacementPreview';
import { PlacementThumb } from './PlacementThumb';
import { PLACEMENT_BLOCK_LABEL, STAY_REASON_LABEL } from './promotion-copy';
import type { PlacementKey } from '@/modules/platform-settings';
import type { PromotionConsoleData } from '@/modules/promotion-console';
import type { PromotionStayOption } from '@/modules/sponsorships';

interface TxState {
  id: string;
  mode: 'live' | 'sandbox';
  checkoutUrl: string | null;
  qrImageUrl: string | null;
}

/** How far ahead a campaign may be scheduled: the order gate allows 90 days. */
const MAX_SCHEDULE_DAYS = 90;

export function PromotionCreateClient({ data }: { data: PromotionConsoleData }) {
  const { locale, formatMoney } = usePreferences();
  const router = useRouter();
  const isVi = locale === 'vi';

  const eligibleStays = useMemo(() => data.stays.filter((s) => s.eligible), [data.stays]);
  const blockedStays = useMemo(() => data.stays.filter((s) => !s.eligible), [data.stays]);

  const [stayId, setStayId] = useState(eligibleStays[0]?.stayId ?? '');
  const [placementKey, setPlacementKey] = useState<PlacementKey>(
    data.availability[0]?.key ?? 'homepage'
  );
  const [days, setDays] = useState<number>(data.availability[0]?.packages[0]?.days ?? 7);
  const [startDate, setStartDate] = useState('');
  const [showBlocked, setShowBlocked] = useState(false);
  const [tx, setTx] = useState<TxState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stay = eligibleStays.find((s) => s.stayId === stayId) ?? eligibleStays[0] ?? null;
  const placement = data.placements.find((p) => p.key === placementKey) ?? data.placements[0] ?? null;
  const availability = data.availability.find((a) => a.key === placementKey) ?? null;

  /** A placement is offered only when it is on sale, in scope for this stay's
   * city, and the stay does not already have a campaign there. */
  function placementState(key: PlacementKey): { selectable: boolean; note: string } {
    const row = data.availability.find((a) => a.key === key);
    if (!row) return { selectable: false, note: '' };
    if (!row.sellable && row.reason) {
      return {
        selectable: false,
        note: isVi ? PLACEMENT_BLOCK_LABEL[row.reason].vi : PLACEMENT_BLOCK_LABEL[row.reason].en,
      };
    }
    if (!stay) return { selectable: false, note: '' };
    if (row.cityScope.length > 0 && !row.cityScope.includes(stay.destinationSlug)) {
      return {
        selectable: false,
        note: isVi
          ? `Chỉ mở cho: ${row.cityScope.join(', ')}.`
          : `Only open for: ${row.cityScope.join(', ')}.`,
      };
    }
    const already = data.campaigns.some(
      (c) =>
        c.stayId === stay.stayId &&
        c.placement === key &&
        (c.phase === 'running' || c.phase === 'scheduled' || c.phase === 'awaiting_payment')
    );
    if (already) {
      return {
        selectable: false,
        note: isVi
          ? 'Chỗ ở này đã có chiến dịch ở vị trí này.'
          : 'This stay already has a campaign on this placement.',
      };
    }
    return { selectable: true, note: '' };
  }

  const packages = availability?.packages ?? [];
  const pkg = packages.find((p) => p.days === days) ?? packages[0] ?? null;
  const currentPlacementState = placementState(placementKey);
  const canContinue =
    Boolean(stay) && Boolean(pkg) && currentPlacementState.selectable && !busy && !tx;

  /** Reasons a listing cannot register, minus the platform-wide sales state,
   * which the closed notice above already covers. */
  function reasonsOf(item: PromotionStayOption): string {
    return item.reasons
      .filter((reason) => reason !== 'sales_closed')
      .map((reason) => (isVi ? STAY_REASON_LABEL[reason].vi : STAY_REASON_LABEL[reason].en))
      .join(' ');
  }

  async function refresh() {
    const res = await fetch('/api/host/promotions');
    const json = await res.json().catch(() => null);
    if (res.ok && json) router.refresh();
  }

  async function continueToPayment() {
    if (!stay || !pkg || !placement) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/host/promotions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stayId: stay.stayId,
          placement: placement.key,
          days: pkg.days,
          scheduledStart: startDate || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.sponsorship) {
        throw new Error(
          json?.error?.message ??
            (isVi ? 'Không tạo được chiến dịch.' : 'Could not create the campaign.')
        );
      }
      await openCheckout(json.sponsorship.id as string);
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
    if (!res.ok || !json?.transaction) {
      setBusy(false);
      throw new Error(
        json?.error?.message ?? (isVi ? 'Không mở được thanh toán.' : 'Could not open the payment.')
      );
    }
    const transaction = json.transaction as TxState;
    if (transaction.mode === 'live' && transaction.checkoutUrl) {
      window.location.assign(transaction.checkoutUrl);
      return;
    }
    setTx(transaction);
    setBusy(false);
    if (transaction.mode === 'live') {
      pollRef.current = setInterval(async () => {
        const status = await fetch(
          `/api/payments/status?transactionId=${transaction.id}`
        ).then((r) => r.json().catch(() => null));
        if (status?.transaction?.status === 'paid') {
          if (pollRef.current) clearInterval(pollRef.current);
          await refresh();
          router.push('/host/promotion/campaigns');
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
      setError(json?.error?.message ?? (isVi ? 'Xác nhận thất bại.' : 'Confirmation failed.'));
      setBusy(false);
      return;
    }
    if (pollRef.current) clearInterval(pollRef.current);
    router.push('/host/promotion/campaigns');
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <h1 className="font-serif-display text-2xl font-semibold text-[#17221E]">
          {isVi ? 'Tạo chiến dịch quảng bá' : 'Create a promotion campaign'}
        </h1>
        <p className="max-w-2xl text-sm text-[#53635D]">
          {isVi
            ? 'Chọn chỗ ở, vị trí và thời hạn. Bản xem trước mô phỏng đúng trang khách sẽ thấy.'
            : 'Choose the listing, the placement and the period. The preview models the page guests will see.'}
        </p>
      </header>

      {!data.config.enabled && (
        <p className="text-sm text-[#8A3D14]" data-testid="promotion-closed">
          {isVi ? 'Đăng ký quảng bá đang tạm đóng.' : 'Promotion registration is currently closed.'}
        </p>
      )}

      {eligibleStays.length === 0 ? (
        <section
          className="rounded-2xl border border-[#E5DFD3] bg-white p-6"
          data-testid="promotion-empty"
        >
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Chưa có chỗ ở đủ điều kiện' : 'No eligible stay yet'}
          </h2>
          <p className="mt-1 text-sm text-[#53635D]">
            {isVi
              ? 'Quảng bá mở cho chỗ ở đã được duyệt, đang hiển thị và đủ thông tin để đón khách.'
              : 'Promotion is open to stays that are approved, published and complete enough to receive guests.'}
          </p>
          {blockedStays.length > 0 && (
            <ul className="mt-4 space-y-2 text-sm">
              {blockedStays.map((item) => (
                <li key={item.stayId} className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-[#17221E]">{isVi ? item.titleVi : item.titleEn}</span>
                    <span className="block text-xs text-[#53635D]">{reasonsOf(item)}</span>
                  </span>
                  <Link
                    href={`/host/listings/${item.stayId}`}
                    className="shrink-0 text-xs font-semibold text-[#164E3F] hover:underline"
                  >
                    {isVi ? 'Cập nhật' : 'Update'}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)] lg:items-start">
          {/* Left column: the choices. */}
          <div className="space-y-8">
            <section className="space-y-2">
              <label htmlFor="promotion-stay" className="block text-sm font-semibold text-[#17221E]">
                {isVi ? 'Chọn chỗ ở đã được duyệt' : 'Choose an approved stay'}
              </label>
              <select
                id="promotion-stay"
                value={stay?.stayId ?? ''}
                onChange={(event) => setStayId(event.target.value)}
                disabled={busy || Boolean(tx)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm text-[#17221E] accent-[#164E3F]"
                data-testid="promotion-stay-select"
              >
                {eligibleStays.map((item) => (
                  <option key={item.stayId} value={item.stayId}>
                    {isVi ? item.titleVi : item.titleEn}
                    {item.destinationNameEn
                      ? ` — ${isVi ? item.destinationNameVi : item.destinationNameEn}`
                      : ''}
                  </option>
                ))}
              </select>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#17221E]">
                {isVi ? 'Chọn vị trí quảng bá' : 'Choose an advertising placement'}
              </h2>
              <div className="space-y-2">
                {data.placements.map((item) => {
                  const state = placementState(item.key);
                  const selected = item.key === placementKey;
                  return (
                    <label
                      key={item.key}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                        selected
                          ? 'border-[#164E3F] bg-[#E7F1EC]'
                          : 'border-[#E5DFD3] bg-white hover:border-[#C9C0AE]'
                      } ${state.selectable ? '' : 'opacity-60'}`}
                      data-testid={`placement-option-${item.key}`}
                    >
                      <PlacementThumb placement={item.key} selected={selected} />
                      <input
                        type="radio"
                        name="promotion-placement"
                        checked={selected}
                        disabled={!state.selectable || busy || Boolean(tx)}
                        onChange={() => {
                          setPlacementKey(item.key);
                          const nextPackages =
                            data.availability.find((a) => a.key === item.key)?.packages ?? [];
                          if (!nextPackages.some((p) => p.days === days)) {
                            setDays(nextPackages[0]?.days ?? 7);
                          }
                        }}
                        className="mt-1 h-4 w-4 shrink-0 accent-[#164E3F]"
                      />
                      <span className="min-w-0 space-y-1">
                        <span className="block text-sm font-medium text-[#17221E]">
                          {isVi ? item.labelVi : item.labelEn}
                        </span>
                        <span className="block text-xs text-[#53635D]">
                          {isVi ? item.whereVi : item.whereEn}
                        </span>
                        {!state.selectable && state.note && (
                          <span className="block text-xs text-[#8A3D14]">{state.note}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
              {placement && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#53635D]">
                    {isVi ? 'Vị trí này làm gì' : 'What this placement does'}
                  </h3>
                  <ul className="list-disc space-y-1 pl-5 text-xs text-[#53635D]">
                    {(isVi ? placement.benefitsVi : placement.benefitsEn).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#17221E]">
                {isVi ? 'Chọn thời hạn' : 'Choose a period'}
              </h2>
              <table className="w-full text-sm" data-testid="promotion-packages">
                <thead>
                  <tr className="border-b border-[#E5DFD3] text-left text-xs text-[#53635D]">
                    <th className="py-2 pr-4 font-medium">{isVi ? 'Thời hạn' : 'Period'}</th>
                    <th className="py-2 pr-4 text-right font-medium">{isVi ? 'Giá' : 'Price'}</th>
                    <th className="py-2 text-right font-medium">
                      {isVi ? 'Mỗi ngày' : 'Per day'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {packages.map((item) => {
                    const selected = days === item.days;
                    return (
                      <tr
                        key={item.days}
                        className={`border-b border-[#F0EBE1] ${
                          selected ? 'bg-[#E7F1EC]' : ''
                        }`}
                      >
                        <td className="py-2 pr-4">
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="radio"
                              name="promotion-period"
                              checked={selected}
                              disabled={busy || Boolean(tx)}
                              onChange={() => setDays(item.days)}
                              className="h-4 w-4 shrink-0 accent-[#164E3F]"
                            />
                            <span className="text-[#17221E]">
                              {isVi ? `${item.days} ngày` : `${item.days} days`}
                            </span>
                          </label>
                        </td>
                        <td
                          className={`py-2 pr-4 text-right ${
                            selected ? 'font-semibold text-[#17221E]' : 'text-[#17221E]'
                          }`}
                        >
                          {formatMoney(item.priceVnd)}
                        </td>
                        <td className="py-2 text-right text-[#53635D]">
                          {formatMoney(Math.round(item.priceVnd / item.days))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className="space-y-1.5">
              <label htmlFor="promotion-start" className="block text-sm font-semibold text-[#17221E]">
                {isVi ? 'Ngày bắt đầu (không bắt buộc)' : 'Start date (optional)'}
              </label>
              <input
                id="promotion-start"
                type="date"
                value={startDate}
                min={data.todayIso}
                max={addDaysIso(data.todayIso, MAX_SCHEDULE_DAYS)}
                disabled={busy || Boolean(tx)}
                onChange={(event) => setStartDate(event.target.value)}
                className="w-full max-w-xs rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm text-[#17221E] accent-[#164E3F]"
                data-testid="promotion-start-date"
              />
              <p className="text-xs text-[#53635D]">
                {isVi
                  ? 'Để trống thì chiến dịch chạy ngay khi thanh toán được xác nhận.'
                  : 'Leave empty to run as soon as the payment is confirmed.'}
              </p>
            </section>

            <section className="space-y-4 border-t border-[#E5DFD3] pt-5">
              <div className="flex items-end justify-between gap-4">
                <span className="text-sm text-[#53635D]">
                  {isVi ? 'Tổng chi phí' : 'Total'}
                  {placement && pkg ? (
                    <span className="mt-0.5 block text-xs">
                      {isVi ? placement.labelVi : placement.labelEn} ·{' '}
                      {isVi ? `${pkg.days} ngày` : `${pkg.days} days`}
                    </span>
                  ) : null}
                </span>
                <span
                  className="font-serif-display text-2xl font-semibold text-[#17221E]"
                  data-testid="promotion-total"
                >
                  {pkg ? formatMoney(pkg.priceVnd) : '—'}
                </span>
              </div>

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
                        ? 'Chuyển khoản đúng mã tham chiếu. Chiến dịch kích hoạt khi hệ thống nhận được thanh toán.'
                        : 'Transfer with the exact reference code. The campaign activates when the payment arrives.'}
                  </p>
                  {tx.mode === 'sandbox' && (
                    <button
                      type="button"
                      onClick={confirmSandbox}
                      disabled={busy}
                      className="w-full rounded-xl bg-[#164E3F] px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-[#0F3A2E] disabled:opacity-50"
                      data-testid="promotion-confirm-payment"
                    >
                      {isVi ? 'Tôi đã chuyển khoản' : 'I have sent the payment'}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={continueToPayment}
                  disabled={!canContinue || !data.config.enabled}
                  className="w-full rounded-xl bg-[#164E3F] px-4 py-3.5 text-base font-semibold text-white transition hover:bg-[#0F3A2E] disabled:opacity-50"
                  data-testid="promotion-continue"
                >
                  {isVi ? 'Tiếp tục' : 'Continue'}
                </button>
              )}

              {error && <p className="text-sm text-[#8A3D14]">{error}</p>}
              {!currentPlacementState.selectable && currentPlacementState.note && (
                <p className="text-sm text-[#8A3D14]">{currentPlacementState.note}</p>
              )}
            </section>

            {blockedStays.length > 0 && (
              <section className="border-t border-[#E5DFD3] pt-4" data-testid="promotion-ineligible">
                <button
                  type="button"
                  onClick={() => setShowBlocked((value) => !value)}
                  aria-expanded={showBlocked}
                  className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium text-[#53635D] hover:text-[#17221E]"
                  data-testid="promotion-ineligible-toggle"
                >
                  <span>
                    {isVi
                      ? `${blockedStays.length} chỗ ở chưa đủ điều kiện quảng bá`
                      : `${blockedStays.length} ${blockedStays.length === 1 ? 'listing is' : 'listings are'} not eligible yet`}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[#164E3F]">
                    {showBlocked ? (isVi ? 'Ẩn' : 'Hide') : isVi ? 'Xem' : 'Show'}
                  </span>
                </button>
                {showBlocked && (
                  <ul className="mt-3 space-y-2" data-testid="promotion-ineligible-list">
                    {blockedStays.map((item) => (
                      <li key={item.stayId} className="flex items-start justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <span className="block text-[#17221E]">
                            {isVi ? item.titleVi : item.titleEn}
                          </span>
                          <span className="block text-xs text-[#53635D]">{reasonsOf(item)}</span>
                        </span>
                        <Link
                          href={`/host/listings/${item.stayId}`}
                          className="shrink-0 text-xs font-semibold text-[#164E3F] hover:underline"
                        >
                          {isVi ? 'Cập nhật' : 'Update'}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>

          {/* Right column: the preview. Below the form on a phone. */}
          <div className="lg:sticky lg:top-24 lg:self-start" id="promotion-preview-column">
            <PromotionPlacementPreview
              placement={placement}
              stay={stay}
              preview={data.preview}
            />
          </div>
        </div>
      )}

      <a
        href="#promotion-preview-column"
        className="text-sm font-medium text-[#164E3F] lg:hidden"
        data-testid="promotion-preview-jump"
      >
        {isVi ? 'Xem trước vị trí quảng bá' : 'See the placement preview'}
      </a>
    </div>
  );
}
