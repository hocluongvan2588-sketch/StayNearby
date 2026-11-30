'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, MessageCircle, X } from 'lucide-react';
import { captureClientAttribution, trackClientEvent } from '@/lib/attribution';
import type { SessionUser } from '@/lib/auth/session';
import { buildCheckoutHref } from '@/lib/checkout-selection';
import { formatCancellationPolicyLabel, formatCountNoun, formatStayDateLabel } from '@/lib/i18n';
import type { StayDetail } from '@/modules/catalog';
import {
  PaymentSplitBlock,
  PriceBreakdownBlock,
  SelectionFields,
} from './booking/BookingPriceParts';
import { useBookingSelection } from './booking/useBookingSelection';
import { useAuth, useAuthedAction } from './AuthProvider';
import { usePreferences } from './PreferencesProvider';
import { StayPolicyButton } from './StayPolicyGroups';

function buildClientWhatsappHref(
  whatsappDigits: string,
  stayName: string,
  checkIn: string,
  nights: number,
  isVi: boolean,
) {
  const digits = whatsappDigits.replace(/\D/g, '');
  // P9B P1-09 — unset number => caller hides the button (no invented contact).
  if (!digits) return '';
  const msg = isVi
    ? `Chào đội hỗ trợ Stayora, mình muốn hỏi thêm về căn "${stayName}", nhận phòng ${checkIn} (${nights} đêm). Nhờ bạn kiểm tra giúp tình trạng phòng nhé.`
    : `Hi Stayora Support, I have a question about "${stayName}" starting ${checkIn} for ${nights} nights. Could you confirm availability and booking terms?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}

/**
 * Stay Detail booking widget.
 *
 * It owns the *selection* only. "Đặt chỗ" saves the draft and navigates to
 * `/stays/<slug>/checkout`, where pricing review, consent and payment live.
 * The selection, the pricing and the policy object come from
 * `useBookingSelection`, the same hook the checkout page mounts — the widget
 * never re-implements a rule.
 *
 * Desktop: one compact sticky card.
 * Mobile: a fixed price bar that opens a bottom sheet for dates/length/guests.
 */
export function StayBookingWidget({
  stay,
  user,
  conciergeWhatsapp = '',
}: {
  stay: StayDetail;
  user: SessionUser | null;
  conciergeWhatsapp?: string;
}) {
  const router = useRouter();
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';
  const runAuthed = useAuthedAction();
  const { openAuth } = useAuth();
  const ctl = useBookingSelection({ stay, user, restoreDraft: true });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showPriceDetails, setShowPriceDetails] = useState(false);

  useEffect(() => {
    const attr = captureClientAttribution();
    void trackClientEvent({
      eventName: 'stay_view',
      stayId: stay.id,
      landingPath: `/stays/${stay.slug}`,
      dedupeKey: `sv:${attr.sessionKey}:${stay.id}`,
    });
  }, [stay.id, stay.slug]);

  // Sheet behaviour: lock the page behind it, Escape closes it.
  useEffect(() => {
    if (!sheetOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheetOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [sheetOpen]);

  if (!ctl.selectedRoom || !ctl.selectedPkg || !ctl.quote) {
    return (
      <div className="rounded-2xl border border-[#E5DFD3] bg-white p-6 text-sm text-[#53635D]">
        {isVi ? 'Hiện chưa có gói phòng mở đặt.' : 'No open packages available.'}
      </div>
    );
  }

  const quote = ctl.quote;
  const nightsLabel = formatCountNoun(ctl.totalNights, 'night', 'nights', 'đêm', locale);
  const dateRange = `${formatStayDateLabel(ctl.checkIn, locale)} → ${formatStayDateLabel(ctl.checkOut, locale)}`;
  const ctaLabel = stay.isInstantBook
    ? isVi
      ? 'Đặt chỗ'
      : 'Reserve'
    : isVi
      ? 'Gửi yêu cầu đặt chỗ'
      : 'Request to book';

  const conciergeHref = buildClientWhatsappHref(
    conciergeWhatsapp,
    isVi ? stay.titleVi : stay.titleEn,
    ctl.checkIn,
    ctl.totalNights,
    isVi,
  );

  /** The only place that leaves this page — same draft, same URL, both devices. */
  function goToCheckout() {
    ctl.saveDraft();
    setSheetOpen(false);
    router.push(buildCheckoutHref(stay.slug, ctl.selection));
  }

  function handleReserve() {
    // Signed out → in-page quick sign-in, then the same navigation. The draft
    // is written first so a reload during the round-trip loses nothing.
    runAuthed(goToCheckout, ctl.saveDraft);
  }

  const priceHeader = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[28px] font-semibold leading-none tracking-tight text-[#17221E]">
            {formatMoney(quote.totalStayVnd)}
          </span>
          <span className="text-sm text-[#53635D]">
            {isVi ? `cho ${ctl.totalNights} đêm` : `for ${ctl.totalNights} nights`}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-[#53635D]">
          {formatMoney(quote.perNightDisplayVnd)} / {isVi ? 'đêm' : 'night'}
        </p>
      </div>
      {quote.weeklySavingsPct > 0 && (
        <span className="shrink-0 rounded-full bg-[#FAEDE5] px-2.5 py-1 text-[11px] font-semibold text-[#C25E28]">
          {isVi ? `Tiết kiệm ${quote.weeklySavingsPct}%` : `Save ${quote.weeklySavingsPct}%`}
        </span>
      )}
    </div>
  );

  const primaryCta = (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleReserve}
        className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E]"
      >
        {ctaLabel}
      </button>
      <p className="text-center text-[11px] text-[#53635D]">
        {isVi
          ? 'Bạn chưa bị trừ tiền ở bước này — giá và điều kiện được xác nhận ở trang thanh toán.'
          : 'You won’t be charged yet — price and terms are confirmed on the checkout page.'}
      </p>
      {!user && (
        <p className="text-center text-[11px] text-[#53635D]">
          {isVi ? 'Đã có tài khoản?' : 'Already have an account?'}{' '}
          <button
            type="button"
            onClick={() => openAuth({ mode: 'login' })}
            className="font-semibold text-[#164E3F] underline underline-offset-2"
          >
            {isVi ? 'Đăng nhập nhanh' : 'Sign in'}
          </button>
        </p>
      )}
    </div>
  );

  const policyLinks = (
    <div className="space-y-2 border-t border-[#E5DFD3] pt-3 text-[11px] leading-relaxed text-[#53635D]">
      <p>
        {isVi ? 'Hủy: ' : 'Cancellation: '}
        <span className="font-medium text-[#17221E]">
          {formatCancellationPolicyLabel(stay.cancellationPolicy, locale)}
        </span>
      </p>
      <StayPolicyButton
        policy={ctl.checkoutPolicy}
        locale={locale}
        label={isVi ? 'Xem chính sách hủy & nội quy' : 'Read cancellation policy & house rules'}
        className="inline-flex items-center gap-1 font-semibold text-[#164E3F] underline-offset-4 hover:underline"
      />
      {conciergeHref && (
        <a
          href={conciergeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 font-medium text-[#164E3F] hover:underline"
        >
          <MessageCircle className="h-3.5 w-3.5" />
          {isVi ? 'Cần tư vấn? Nhắn hỗ trợ' : 'Questions? Chat with support'}
        </a>
      )}
    </div>
  );

  // --- MOBILE SPECIFIC: Bottom Price Bar + Bottom Sheet Selection ---
  // 4:3 ratio StayCard already handled in StayCard.tsx (aspect-[4/3])
  // Bottom Price Bar (Fixed)
  // Bottom Sheet Selection (Dates, Length, Guests, Extras, Costs, Deposit, Conditions)

  return (
    <>
      {/* Desktop card — the widget the guest already knows, kept as-is. */}
      <aside className="hidden rounded-2xl border border-[#E5DFD3] bg-white p-5 shadow-[0_18px_44px_-34px_rgba(23,34,30,0.55)] lg:sticky lg:top-24 lg:block lg:p-6">
        <div className="space-y-4">
          {priceHeader}
          <SelectionFields ctl={ctl} />

          <PaymentSplitBlock ctl={ctl} />

          <div>
            <button
              type="button"
              onClick={() => setShowPriceDetails((v) => !v)}
              aria-expanded={showPriceDetails}
              className="flex w-full items-center justify-between gap-2 py-0.5 text-[13px] font-semibold text-[#17221E] transition hover:text-[#164E3F]"
            >
              <span className="underline underline-offset-4">
                {isVi ? 'Xem chi tiết giá' : 'See price details'}
              </span>
              {showPriceDetails ? (
                <ChevronUp className="h-4 w-4 text-[#53635D]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#53635D]" />
              )}
            </button>
            {showPriceDetails && (
              <div className="mt-2.5">
                <PriceBreakdownBlock ctl={ctl} />
              </div>
            )}
          </div>

          {primaryCta}
          {policyLinks}
        </div>
      </aside>

      {/* Mobile: price bar → bottom sheet (selection only). */}
      {/* Bottom Price Bar (Fixed, safe area) */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E5DFD3] bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-[#17221E]">
              {formatMoney(quote.totalStayVnd)}
              <span className="ml-1 text-[12px] font-normal text-[#53635D]">
                / {nightsLabel}
              </span>
            </div>
            <div className="truncate text-[11px] text-[#53635D]">{dateRange}</div>
          </div>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E]"
          >
            {ctaLabel}
          </button>
        </div>
      </div>

      {/* Mobile Bottom Sheet Selection */}
      {sheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isVi ? 'Chọn kỳ lưu trú' : 'Choose your stay'}
          className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6"
        >
          <button
            type="button"
            aria-label={isVi ? 'Đóng' : 'Close'}
            onClick={() => setSheetOpen(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-black/50 backdrop-blur-sm"
          />
          <div className="relative z-10 flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-h-[88vh] sm:max-w-md sm:rounded-2xl">
            <div className="flex shrink-0 items-center justify-between px-5 pb-1 pt-3 sm:px-6 sm:pt-4">
              <div>
                <h2 className="text-sm font-semibold text-[#17221E]">
                  {isVi ? 'Chọn kỳ lưu trú' : 'Choose your stay'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label={isVi ? 'Đóng' : 'Close'}
                autoFocus
                className="rounded-full border border-[#E5DFD3] bg-white p-2 text-[#53635D] transition hover:text-[#17221E] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#164E3F]/40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-5 sm:px-6">
              {/* Price Header in Sheet (4:3 ratio context already in StayCard) */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-[22px] font-semibold leading-none tracking-tight text-[#17221E]">
                      {formatMoney(quote.totalStayVnd)}
                    </span>
                    <span className="text-sm text-[#53635D]">
                      {isVi ? `cho ${ctl.totalNights} đêm` : `for ${ctl.totalNights} nights`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#53635D]">
                    {formatMoney(quote.perNightDisplayVnd)} / {isVi ? 'đêm' : 'night'}
                  </p>
                </div>
                {quote.weeklySavingsPct > 0 && (
                  <span className="shrink-0 rounded-full bg-[#FAEDE5] px-2.5 py-1 text-[11px] font-semibold text-[#C25E28]">
                    {isVi ? `Tiết kiệm ${quote.weeklySavingsPct}%` : `Save ${quote.weeklySavingsPct}%`}
                  </span>
                )}
              </div>
              <SelectionFields ctl={ctl} dense />

              {/* Workspace / Wifi / Costs / Deposit / Extras / Conditions (Mobile Bottom Sheet sections) */}
              <div className="space-y-3 border-t border-[#E5DFD3] pt-3">
                {/* Workspace & Wifi */}
                {stay.hasWorkspace && (
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#53635D]">
                    <span className="shrink-0 rounded-full bg-[#E7F1EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#164E3F]">💻</span>
                    <span>
                      {isVi ? 'Không gian làm việc & Wi-Fi: ' : 'Workspace & Wi-Fi: '}
                      {isVi ? stay.workspaceSummaryVi : stay.workspaceSummaryEn}
                      {stay.wifiDownloadMbps && stay.wifiDownloadMbps > 0 && (
                        isVi
                          ? ` (${stay.wifiDownloadMbps} Mbps)`
                          : ` (${stay.wifiDownloadMbps} Mbps)`
                      )}
                    </span>
                  </div>
                )}
                {/* Costs / Deposit / Extras / Conditions */}
                <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#53635D]">
                  <span className="shrink-0 rounded-full bg-[#E7F1EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#164E3F]">💰</span>
                  <span>
                    {isVi
                      ? 'Chi phí, tiền đặt cọc, dịch vụ bổ sung và điều kiện được xem chi tiết ở trang thanh toán.'
                      : 'Costs, deposit, extras, and conditions are detailed on the checkout page.'}
                  </span>
                </div>
              </div>
            </div>
            <div className="shrink-0 border-t border-[#E5DFD3] px-5 py-3 sm:px-6">
              <button
                type="button"
                onClick={handleReserve}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E]"
              >
                {ctaLabel}
              </button>
              <p className="mt-2 text-center text-[11px] text-[#53635D]">
                {isVi
                  ? `${formatMoney(quote.totalStayVnd)} · ${nightsLabel} · chưa trừ tiền`
                  : `${formatMoney(quote.totalStayVnd)} · ${nightsLabel} · no charge yet`}
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
