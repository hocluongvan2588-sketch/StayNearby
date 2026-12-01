'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Loader2,
  Sparkles,
  Tag,
} from 'lucide-react';
import { captureClientAttribution, trackClientEvent } from '@/lib/attribution';
import type { SessionUser } from '@/lib/auth/session';
import { buildCheckoutHref, type CheckoutSelection } from '@/lib/checkout-selection';
import { localizeGuestError } from '@/lib/error-copy';
import {
  formatCancellationPolicyLabel,
  formatCountNoun,
  formatStayDateLabel,
  formatStayLocationLabel,
} from '@/lib/i18n';
import { formatPartyLabel, formatPartyShort } from '@/lib/party';
import type { StayDetail } from '@/modules/catalog';
import { buildPolicyGroups } from '@/lib/stay-policy';
import { GatewayCheckoutPanel } from './GatewayCheckoutPanel';
import { ScrollToTopOnMount } from './ScrollToTopOnMount';
import { useAuthedAction } from './AuthProvider';
import { usePreferences } from './PreferencesProvider';
import { StayPolicyButton } from './StayPolicyGroups';
import {
  PaymentSplitBlock,
  PriceBreakdownBlock,
  SelectionFields,
} from './booking/BookingPriceParts';
import { useBookingSelection } from './booking/useBookingSelection';

interface PendingBooking {
  stayId: string;
  bookingId: string;
  bookingCode: string;
  paymentIntentId: string | null;
  feeOnlineVnd: number;
  payAtCheckinVnd: number;
  createdAt: number;
}

interface ConfirmedBooking {
  bookingCode: string;
  feePaidOnlineVnd: number;
  payAtCheckinVnd: number;
}

interface QuoteMoved {
  totalVnd: number;
  onlineVnd: number;
  atCheckinVnd: number;
}

const PENDING_TTL_MS = 2 * 60 * 60 * 1000;

function pendingKey(slug: string) {
  return `checkout_pending:${slug}`;
}

/**
 * Checkout page body (client).
 *
 * Left column: guest details, offers, extras, policies, payment.
 * Right column: the stay, the dates and every number, plus consent + CTA.
 *
 * All selection/pricing logic lives in `useBookingSelection` — the same hook
 * the stay widget mounts — so there is exactly one implementation of the
 * quote, the policy snapshot and the booking payload.
 */
export function CheckoutClient({
  stay,
  user,
  initialSelection,
}: {
  stay: StayDetail;
  user: SessionUser | null;
  initialSelection: CheckoutSelection;
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';
  const runAuthed = useAuthedAction();
  const ctl = useBookingSelection({
    stay,
    user,
    initial: initialSelection,
    persistOptions: true,
  });

  const [policyAck, setPolicyAck] = useState(false);
  const [editingStay, setEditingStay] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [quoteMoved, setQuoteMoved] = useState<QuoteMoved | null>(null);
  const [pendingBooking, setPendingBooking] = useState<PendingBooking | null>(null);
  const [confirmed, setConfirmed] = useState<ConfirmedBooking | null>(null);
  const paymentRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // A booking created before a refresh must still be payable.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(pendingKey(stay.slug));
        if (!raw) return;
        const saved = JSON.parse(raw) as PendingBooking;
        if (
          saved?.stayId === stay.id &&
          saved.bookingId &&
          Date.now() - Number(saved.createdAt ?? 0) < PENDING_TTL_MS
        ) {
          setPendingBooking(saved);
        } else {
          window.sessionStorage.removeItem(pendingKey(stay.slug));
        }
      } catch {
        // ignore malformed state
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [stay.id, stay.slug]);

  useEffect(() => {
    try {
      if (pendingBooking) {
        window.sessionStorage.setItem(pendingKey(stay.slug), JSON.stringify(pendingBooking));
      } else {
        window.sessionStorage.removeItem(pendingKey(stay.slug));
      }
    } catch {
      // best effort
    }
  }, [pendingBooking, stay.slug]);

  useEffect(() => {
    void trackClientEvent({
      eventName: 'checkout_start',
      stayId: stay.id,
      landingPath: `/stays/${stay.slug}/checkout`,
      dedupeKey: `cs:${stay.id}:${initialSelection.checkIn}:${initialSelection.baseTier}`,
    });
  }, [stay.id, stay.slug, initialSelection.checkIn, initialSelection.baseTier]);

  // A new booking should be paid right away; a confirmed one starts over from
  // the top so the guest reads the receipt instead of the page footer.
  useEffect(() => {
    if (!pendingBooking && !confirmed) return;
    if (confirmed) {
      window.scrollTo({ top: 0 });
      return;
    }
    const timer = window.setTimeout(() => {
      paymentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pendingBooking, confirmed]);

  // The URL is the selection's source of truth: editing dates/guests here
  // rewrites it in place, so a refresh — or the browser Back button — restores
  // exactly what the guest last saw (no history spam, replaceState only).
  useEffect(() => {
    const href = buildCheckoutHref(stay.slug, ctl.selection);
    if (href.split('?')[1] !== window.location.search.replace(/^\?/, '')) {
      window.history.replaceState(null, '', href);
    }
  }, [stay.slug, ctl.selection]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [error]);

  if (!ctl.selectedRoom || !ctl.selectedPkg || !ctl.quote) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-sm text-[#53635D]">
        {isVi ? 'Hiện chưa có gói phòng mở đặt.' : 'No open packages available.'}
      </div>
    );
  }

  const quote = ctl.quote;
  const nightsLabel = formatCountNoun(ctl.totalNights, 'night', 'nights', 'đêm', locale);
  // Who is coming, short (summary rows) and full (the rows a host reads).
  const party = {
    adultsCount: ctl.adultsCount,
    childrenCount: ctl.childrenCount,
    infantsCount: ctl.infantsCount,
    petsCount: ctl.petsCount,
  };
  const partyShortLabel = formatPartyShort(party, locale);
  const partyLabel = formatPartyLabel(party, locale);
  const dateRange = `${formatStayDateLabel(ctl.checkIn, locale)} → ${formatStayDateLabel(ctl.checkOut, locale)}`;
  const location = formatStayLocationLabel([
    isVi ? stay.neighborhoodVi : stay.neighborhoodEn,
    isVi ? stay.destinationNameVi : stay.destinationNameEn,
  ]);
  const currentStep = confirmed ? 3 : pendingBooking ? 2 : 1;
  const policySummary = buildPolicyGroups(ctl.checkoutPolicy, locale);
  const reserveLabel = stay.isInstantBook
    ? isVi
      ? 'Đặt chỗ'
      : 'Reserve'
    : isVi
      ? 'Gửi yêu cầu đặt chỗ'
      : 'Request to book';

  function selectionBody() {
    return {
      stayId: stay.id,
      roomId: ctl.selectedRoom!.id,
      packageId: ctl.selectedPkg!.id,
      checkIn: ctl.checkIn,
      nights: ctl.totalNights,
      guestsCount: ctl.guestsCount,
      // Who is coming: the server re-derives the head count from these and the
      // signed quote covers them, so the party cannot change after pricing.
      adultsCount: ctl.adultsCount,
      childrenCount: ctl.childrenCount,
      infantsCount: ctl.infantsCount,
      petsCount: ctl.petsCount,
      applyVatFree: ctl.applyVatFree,
      useRewardCredit: ctl.useRewardCredit,
      promotionCode: ctl.options.promoCode || undefined,
      extrasSelection: ctl.options.serviceIds.map((serviceId) => ({ serviceId })),
    };
  }

  function numbersMoved(next: { totalStayVnd: number; feeOnlineVnd: number; payAtCheckinVnd: number }) {
    return (
      next.totalStayVnd !== quote.totalStayVnd ||
      next.feeOnlineVnd !== quote.feeOnlineVnd ||
      next.payAtCheckinVnd !== quote.payAtCheckinVnd
    );
  }

  async function startReservation() {
    if (!ctl.selectedRoom || !ctl.selectedPkg) return;
    if (!policyAck) {
      setError(
        isVi
          ? 'Vui lòng tích xác nhận nội quy, điều kiện thuê và các khoản chi phí.'
          : 'Please tick the box confirming the house rules, rental terms and fees.',
      );
      return;
    }
    setSubmitting(true);
    setError('');
    setQuoteMoved(null);
    try {
      const attr = captureClientAttribution();
      const body = selectionBody();

      // P9A — the browser never sends a price. The server prices this exact
      // selection right before the booking; if that moved, the guest must see
      // the new numbers and tick again.
      const quoteRes = await fetch('/api/bookings/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const quoteJson = await quoteRes.json();
      if (!quoteJson.ok) {
        setError(localizeGuestError(quoteJson.error?.message, locale));
        return;
      }
      if (numbersMoved(quoteJson.quote)) {
        setQuoteMoved({
          totalVnd: quoteJson.quote.totalStayVnd,
          onlineVnd: quoteJson.quote.feeOnlineVnd,
          atCheckinVnd: quoteJson.quote.payAtCheckinVnd,
        });
        setPolicyAck(false);
        setError(
          isVi
            ? 'Giá hoặc điều kiện vừa thay đổi. Vui lòng xem lại các con số mới và tích xác nhận lại.'
            : 'The price or terms just changed. Please review the new numbers and tick to confirm again.',
        );
        return;
      }

      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...body,
          guestNote: ctl.options.guestNote,
          acceptedPolicy: true,
          quoteToken: quoteJson.quoteToken,
          // Nothing due → the server confirms on the spot. Asking for 'intent'
          // here would open a payment panel for 0 ₫, which cannot be paid.
          checkoutMode: quote.feeOnlineVnd > 0 ? 'intent' : 'instant',
          attributionSessionKey: attr.sessionKey,
          utmSource: attr.utmSource,
          utmMedium: attr.utmMedium,
          utmCampaign: attr.utmCampaign,
          utmContent: attr.utmContent,
          utmTerm: attr.utmTerm,
          landingPath: attr.landingPath,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        if (json.error?.code === 'QUOTE_CHANGED') {
          const next = json.error?.details?.quote;
          if (next) {
            setQuoteMoved({
              totalVnd: next.totalStayVnd,
              onlineVnd: next.feeOnlineVnd,
              atCheckinVnd: next.payAtCheckinVnd,
            });
          }
          // Consent is per-price: the tick is cleared until the guest reviews.
          setPolicyAck(false);
          setError(
            isVi
              ? 'Giá hoặc điều kiện vừa thay đổi. Vui lòng xem lại các con số mới và tích xác nhận lại.'
              : 'The price or terms just changed. Please review the new numbers and tick to confirm again.',
          );
          return;
        }
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }

      // A booking with nothing to pay comes back already confirmed (or waiting
      // on the host) — never send it to the payment panel, which would ask the
      // guest to transfer 0 ₫.
      if (json.booking.status !== 'PENDING_PAYMENT') {
        setConfirmed({
          bookingCode: json.booking.bookingCode,
          feePaidOnlineVnd: json.booking.quote.feeOnlineVnd,
          payAtCheckinVnd: json.booking.quote.payAtCheckinVnd,
        });
        return;
      }

      setPendingBooking({
        stayId: stay.id,
        bookingId: json.booking.bookingId,
        bookingCode: json.booking.bookingCode,
        paymentIntentId: json.booking.paymentIntentId ?? null,
        feeOnlineVnd: json.booking.quote.feeOnlineVnd,
        payAtCheckinVnd: json.booking.quote.payAtCheckinVnd,
        createdAt: Date.now(),
      });
    } catch {
      setError(localizeGuestError(null, locale));
    } finally {
      setSubmitting(false);
    }
  }

  function handleReserve() {
    // Signed out → quick sign-in modal, then the same submit with every value
    // still in place (no navigation, no reload).
    runAuthed(startReservation);
  }

  const progress = (
    <ol className="flex items-center gap-1.5 text-[11px]" aria-label={isVi ? 'Tiến trình' : 'Progress'}>
      {(isVi ? ['Kỳ ở', 'Thanh toán', 'Hoàn tất'] : ['Dates', 'Payment', 'Done']).map((label, i) => {
        const stepNum = i + 1;
        const done = currentStep > stepNum;
        const active = currentStep === stepNum;
        return (
          <li key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                done || active
                  ? 'bg-[#164E3F] text-white'
                  : 'border border-[#D4CEC2] bg-white text-[#A39C90]'
              }`}
            >
              {done ? <CheckCircle2 className="h-3 w-3" /> : stepNum}
            </span>
            <span
              className={`truncate ${
                active ? 'font-semibold text-[#164E3F]' : done ? 'font-medium text-[#164E3F]' : 'text-[#A39C90]'
              }`}
            >
              {label}
            </span>
            {i < 2 && <span className="h-px min-w-2 flex-1 bg-[#E5DFD3]" />}
          </li>
        );
      })}
    </ol>
  );

  /* ---------------------------------------------------------------- */
  /* Success                                                           */
  /* ---------------------------------------------------------------- */
  if (confirmed) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <div className="w-full sm:w-[360px]">{progress}</div>
        <div className="mt-5 rounded-2xl border border-[#164E3F]/25 bg-white p-6 sm:p-8">
          <h1 className="flex items-center gap-2 text-lg font-semibold text-[#164E3F]">
            <CheckCircle2 className="h-5 w-5" />
            {isVi ? 'Đặt phòng thành công' : 'Booking confirmed'}
          </h1>
          <p className="mt-3 text-sm text-[#53635D]">
            {confirmed.feePaidOnlineVnd > 0
              ? isVi
                ? `Đã thanh toán ${formatMoney(confirmed.feePaidOnlineVnd)} khoản đặt cọc giữ chỗ. Bạn trả ${formatMoney(confirmed.payAtCheckinVnd)} cho chủ nhà khi nhận phòng.`
                : `Paid the ${formatMoney(confirmed.feePaidOnlineVnd)} hold deposit. Pay ${formatMoney(confirmed.payAtCheckinVnd)} to your host at check-in.`
              : // Reward credit or a promo covered the deposit: claiming a
                // payment that never happened would be a lie on the receipt.
                isVi
                ? `Hôm nay bạn không phải thanh toán — chỗ ở đã được giữ. Bạn trả ${formatMoney(confirmed.payAtCheckinVnd)} cho chủ nhà khi nhận phòng.`
                : `Nothing was due today — your stay is held. Pay ${formatMoney(confirmed.payAtCheckinVnd)} to your host at check-in.`}
          </p>
          <dl className="mt-4 space-y-1.5 border-t border-[#E5DFD3] pt-4 text-sm">
            <div className="flex justify-between gap-3 text-[#53635D]">
              <dt>{isVi ? 'Chỗ ở' : 'Stay'}</dt>
              <dd className="text-right font-medium text-[#17221E]">
                {isVi ? stay.titleVi : stay.titleEn}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-[#53635D]">
              <dt>{isVi ? 'Kỳ lưu trú' : 'Dates'}</dt>
              <dd className="text-right font-medium text-[#17221E]">{dateRange}</dd>
            </div>
            <div className="flex justify-between gap-3 text-[#53635D]">
              <dt>{isVi ? 'Mã đơn' : 'Booking'}</dt>
              <dd className="text-right font-medium tabular-nums text-[#17221E]">
                {confirmed.bookingCode}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-[#53635D]">
              <dt>{isVi ? 'Khách' : 'Guests'}</dt>
              <dd className="text-right font-medium text-[#17221E]">{partyLabel}</dd>
            </div>
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link
              href="/dashboard"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[#164E3F] px-4 text-sm font-semibold text-white hover:bg-[#0F392E]"
            >
              {isVi ? 'Xem địa chỉ & chi tiết nhận phòng' : 'View address & check-in details'}
            </Link>
            <Link
              href={`/stays/${stay.slug}`}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-[#D4CEC2] px-4 text-sm font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
            >
              {isVi ? 'Về trang chỗ ở' : 'Back to the stay'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const summaryCard = (
    <div className="space-y-4">
      <div className="flex gap-3">
        {stay.galleryImages[0] && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={stay.galleryImages[0]}
            alt=""
            className="h-20 w-24 shrink-0 rounded-xl border border-[#E5DFD3] object-cover"
          />
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#17221E]">
            {isVi ? stay.titleVi : stay.titleEn}
          </p>
          <p className="mt-0.5 text-[11px] text-[#53635D]">{location}</p>
          {stay.guestReviewsAvg !== null && stay.guestReviewsCount > 0 && (
            <p className="mt-1 text-[11px] text-[#53635D]">
              ★ {stay.guestReviewsAvg.toFixed(1)} · {stay.guestReviewsCount}{' '}
              {isVi ? 'đánh giá' : 'reviews'}
            </p>
          )}
        </div>
      </div>

      <dl className="space-y-3 border-t border-[#E5DFD3] pt-3 text-[13px]">
        <div className="flex items-start justify-between gap-3">
          <dt className="text-[#53635D]">{isVi ? 'Kỳ lưu trú' : 'Dates'}</dt>
          <dd className="text-right font-medium text-[#17221E]">
            {dateRange}
            <span className="block text-[11px] font-normal text-[#53635D]">{nightsLabel}</span>
          </dd>
        </div>
        <div className="flex items-start justify-between gap-3">
          <dt className="text-[#53635D]">{isVi ? 'Khách' : 'Guests'}</dt>
          <dd className="text-right font-medium text-[#17221E]">{partyShortLabel}</dd>
        </div>
      </dl>

      <div className="border-t border-[#E5DFD3] pt-3">
        {!pendingBooking && (
        <button
          type="button"
          onClick={() => setEditingStay((v) => !v)}
          aria-expanded={editingStay}
          className="text-[13px] font-semibold text-[#164E3F] underline underline-offset-4"
        >
          {editingStay
            ? isVi
              ? 'Xong'
              : 'Done'
            : isVi
              ? 'Chỉnh sửa kỳ ở'
              : 'Change dates'}
        </button>
        )}
        {editingStay && !pendingBooking && (
          <div className="mt-3">
            <SelectionFields ctl={ctl} dense />
          </div>
        )}
      </div>

      {pendingBooking && (
        <div className="rounded-xl border border-[#164E3F]/25 bg-[#E7F1EC] px-3.5 py-3 text-xs leading-relaxed text-[#164E3F]">
          <p className="font-semibold">
            {isVi
              ? `Đơn ${pendingBooking.bookingCode} đã giữ chỗ, đang chờ thanh toán`
              : `Reservation ${pendingBooking.bookingCode} is held, awaiting payment`}
          </p>
          <p className="mt-0.5 text-[#3C4A44]">
            {isVi
              ? 'Hoàn tất thanh toán ở mục Phương thức thanh toán để xác nhận kỳ ở.'
              : 'Finish payment in the Payment section to confirm your dates.'}
          </p>
        </div>
      )}

      <PaymentSplitBlock ctl={ctl} />

      {/* Mobile keeps the summary short: the itemised lines are one tap away.
          Desktop always renders them (same element, no duplicate markup). */}
      <div>
        <button
          type="button"
          onClick={() => setShowBreakdown((v) => !v)}
          aria-expanded={showBreakdown}
          className="flex w-full items-center justify-between gap-2 py-0.5 text-[13px] font-semibold text-[#17221E] lg:hidden"
        >
          <span className="underline underline-offset-4">
            {isVi ? 'Xem chi tiết giá' : 'See price details'}
          </span>
          <ChevronDown
            className={`h-4 w-4 text-[#53635D] transition ${showBreakdown ? 'rotate-180' : ''}`}
          />
        </button>
        <div className={`${showBreakdown ? 'mt-2.5' : 'mt-2.5 hidden'} lg:mt-0 lg:block`}>
          <PriceBreakdownBlock ctl={ctl} />
        </div>
      </div>

      {quoteMoved && (
        <div
          className="rounded-xl border border-[#E0A63C] bg-[#FFF8E8] px-3.5 py-3 text-xs leading-relaxed text-[#6B4A12]"
          data-testid="quote-changed"
        >
          <p className="font-semibold">
            {isVi ? 'Giá / điều kiện vừa được cập nhật' : 'The price or terms were just updated'}
          </p>
          <ul className="mt-1.5 space-y-0.5">
            <li>
              {isVi ? 'Tổng tiền thuê' : 'Rental total'}: {formatMoney(quoteMoved.totalVnd)}
            </li>
            <li>
              {isVi ? 'Đặt cọc giữ chỗ (phí nền tảng)' : 'Hold deposit (platform fee)'}:{' '}
              {formatMoney(quoteMoved.onlineVnd)}
            </li>
            <li>
              {isVi ? 'Trả chủ nhà khi nhận phòng' : 'Pay host at check-in'}:{' '}
              {formatMoney(quoteMoved.atCheckinVnd)}
            </li>
          </ul>
          <p className="mt-1.5">
            {isVi
              ? 'Vui lòng tích lại ô xác nhận để đặt với mức giá mới.'
              : 'Tick the confirmation box again to book at the new price.'}
          </p>
        </div>
      )}

      {!pendingBooking && (
        <>
          <label className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-3 text-xs leading-relaxed text-[#3C4A44]">
            <input
              type="checkbox"
              checked={policyAck}
              onChange={(event) => setPolicyAck(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#164E3F]"
              data-testid="checkout-policy-ack"
            />
            <span>
              {isVi
                ? 'Tôi đã đọc và đồng ý với nội quy chỗ ở, điều kiện thuê và các khoản chi phí nêu trên (gồm cả khoản theo mức sử dụng).'
                : 'I have read and agree to the house rules, rental terms and the costs shown above (including any usage-based charges).'}{' '}
              <StayPolicyButton
                policy={ctl.checkoutPolicy}
                locale={locale}
                label={isVi ? 'Xem lại' : 'Review'}
                className="inline-flex items-center gap-1 align-baseline font-semibold text-[#164E3F] underline underline-offset-2"
              />
            </span>
          </label>

          {error && (
            <div
              ref={errorRef}
              className="flex items-start gap-2 rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleReserve}
            disabled={submitting}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {reserveLabel}
          </button>

          <p className="text-center text-[11px] leading-relaxed text-[#53635D]">
            {isVi
              ? 'Giá được xác nhận lại từ máy chủ ngay trước khi đặt. Nếu chỗ ở đổi giá hoặc điều kiện, bạn sẽ thấy con số mới và phải xác nhận lại.'
              : 'The server re-prices this selection right before booking. If the stay moved, you see the new numbers and confirm again.'}
          </p>
          {!user && (
            <p className="text-center text-[11px] text-[#53635D]">
              {isVi
                ? 'Bạn sẽ đăng nhập nhanh một lần — kỳ ở và ghi chú vẫn được giữ.'
                : 'You’ll sign in once — dates and notes stay as they are.'}
            </p>
          )}
        </>
      )}
    </div>
  );

  const left = (
    <div className="space-y-5">
      {/* Guest */}
      <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#17221E]">
          {isVi ? 'Thông tin khách' : 'Guest details'}
        </h2>
        <dl className="mt-3 space-y-2 text-[13px]">
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">{isVi ? 'Họ tên' : 'Name'}</dt>
            <dd className="text-right font-medium text-[#17221E]">
              {user?.fullName || (isVi ? 'Đăng nhập để điền' : 'Sign in to fill in')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">Email</dt>
            <dd className="text-right font-medium text-[#17221E]">{user?.email ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">{isVi ? 'Số khách' : 'Guests'}</dt>
            <dd className="text-right font-medium text-[#17221E]">{partyLabel}</dd>
          </div>
        </dl>
        <label className="mt-4 block">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#53635D]">
            {isVi ? 'Ghi chú cho chủ nhà (tùy chọn)' : 'Note for the host (optional)'}
          </span>
          <textarea
            value={ctl.guestNote}
            onChange={(e) => ctl.setGuestNote(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder={
              isVi ? 'Giờ đến, yêu cầu thêm…' : 'Arrival time, preferences…'
            }
            className="mt-1 w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-[13px] outline-none focus:border-[#164E3F]"
          />
        </label>
      </section>

      {/* Extras */}
      {ctl.availableServices.length > 0 && (
        <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#17221E]">
            <Tag className="h-3.5 w-3.5 text-[#53635D]" />
            {isVi ? 'Dịch vụ bổ sung (tùy chọn)' : 'Additional services (optional)'}
          </h2>
          <div className="mt-3 space-y-2">
            {ctl.availableServices.map((s) => {
              const checked = ctl.serviceSelections.includes(s.id);
              const priceText = s.isIncluded
                ? isVi
                  ? 'Đã bao gồm'
                  : 'Included'
                : s.priceVnd === null
                  ? isVi
                    ? 'Theo yêu cầu'
                    : 'By quote'
                  : s.priceVnd === 0
                    ? isVi
                      ? 'Miễn phí'
                      : 'Free'
                    : `${s.priceVnd.toLocaleString(isVi ? 'vi-VN' : 'en-US')}₫/${
                        isVi
                          ? { day: 'ngày', week: 'tuần', month: 'tháng', trip: 'chuyến', visit: 'lần', quote: 'yêu cầu' }[s.priceUnit] ?? s.priceUnit
                          : { day: 'day', week: 'week', month: 'month', trip: 'trip', visit: 'visit', quote: 'quote' }[s.priceUnit] ?? s.priceUnit
                      }`;
              const desc = isVi ? s.descriptionVi : s.descriptionEn;
              return (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3 transition hover:border-[#FF5A1F]/40"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#FF5A1F]"
                    checked={checked}
                    onChange={() =>
                      ctl.setServiceSelections((prev) =>
                        checked ? prev.filter((id) => id !== s.id) : [...prev, s.id],
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="text-xs font-semibold text-[#17221E]">
                        {isVi ? s.nameVi : s.nameEn}
                      </span>
                      <span className="text-xs font-medium text-[#53635D]">{priceText}</span>
                    </span>
                    {desc && (
                      <span className="mt-0.5 block text-[11px] leading-snug text-[#53635D]">
                        {desc}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#53635D]">
            {isVi
              ? 'Chủ nhà xác nhận dịch vụ sau khi bạn đặt chỗ. Bạn thanh toán trực tiếp cho bên cung cấp; khoản này không nằm trong tổng online.'
              : 'The host confirms services after you book. You pay the provider directly; these are not part of the online total.'}
          </p>
        </section>
      )}

      {/* Offers */}
      <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#17221E]">{isVi ? 'Ưu đãi' : 'Offers'}</h2>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={ctl.promoInput}
            onChange={(e) => ctl.setPromoInput(e.target.value.toUpperCase())}
            placeholder={isVi ? 'Mã giảm giá (VD: NOMAD14)' : 'Promo code (e.g. NOMAD14)'}
            disabled={Boolean(ctl.appliedPromo) || ctl.promoLoading}
            className="min-h-[40px] flex-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-[#164E3F]"
          />
          {ctl.appliedPromo ? (
            <button
              type="button"
              onClick={ctl.removePromo}
              className="rounded-xl border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#53635D] hover:bg-[#FAF8F3]"
            >
              {isVi ? 'Gỡ' : 'Remove'}
            </button>
          ) : (
            <button
              type="button"
              onClick={ctl.applyPromo}
              disabled={ctl.promoLoading || !ctl.promoInput.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-[#164E3F] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-50"
            >
              {ctl.promoLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isVi ? 'Áp dụng' : 'Apply'}
            </button>
          )}
        </div>
        {ctl.appliedPromo && quote.promotionDiscountVnd > 0 && (
          <p className="mt-2 text-xs font-medium text-[#164E3F]">
            {isVi
              ? `Đã áp dụng ${ctl.appliedPromo.code}: giảm ${formatMoney(quote.promotionDiscountVnd)}.`
              : `Applied ${ctl.appliedPromo.code}: saving ${formatMoney(quote.promotionDiscountVnd)}.`}
          </p>
        )}
        {ctl.effectivePromoError && (
          <p className="mt-2 text-xs font-medium text-[#C25E28]">{ctl.effectivePromoError}</p>
        )}

        {user && (user.vatTaxId || user.rewardCreditVnd > 0) && (
          <div className="mt-4 space-y-2 border-t border-[#E5DFD3] pt-3 text-xs">
            {user.membershipTier === 'premium' && user.vatTaxId && (
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-[#164E3F]">
                  <Sparkles className="h-3.5 w-3.5 text-[#A67C2E]" />
                  {isVi ? `Miễn VAT (${user.vatTaxId})` : `VAT-free invoice (${user.vatTaxId})`}
                </span>
                <input
                  type="checkbox"
                  checked={ctl.applyVatFree}
                  onChange={(e) => ctl.setApplyVatFree(e.target.checked)}
                  className="accent-[#164E3F]"
                />
              </label>
            )}
            {user.rewardCreditVnd > 0 && (
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="font-medium text-[#17221E]">
                  {isVi
                    ? `Dùng tiền thưởng (${formatMoney(user.rewardCreditVnd)}) trả khoản cọc`
                    : `Use reward credit (${formatMoney(user.rewardCreditVnd)}) for the hold deposit`}
                </span>
                <input
                  type="checkbox"
                  checked={ctl.useRewardCredit}
                  onChange={(e) => ctl.setUseRewardCredit(e.target.checked)}
                  className="accent-[#164E3F]"
                />
              </label>
            )}
          </div>
        )}
      </section>

      {/* Policies */}
      <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#17221E]">
          {isVi ? 'Nội quy & chính sách' : 'House rules & policies'}
        </h2>
        <dl className="mt-3 space-y-2 text-[13px]">
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">{isVi ? 'Hủy' : 'Cancellation'}</dt>
            <dd className="text-right font-medium text-[#17221E]">
              {formatCancellationPolicyLabel(stay.cancellationPolicy, locale)}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">{isVi ? 'Nhận phòng' : 'Check-in'}</dt>
            <dd className="text-right font-medium text-[#17221E]">{stay.checkinFrom}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[#53635D]">{isVi ? 'Trả phòng' : 'Check-out'}</dt>
            <dd className="text-right font-medium text-[#17221E]">{stay.checkoutBefore}</dd>
          </div>
        </dl>
        <p className="mt-3 text-[11px] leading-relaxed text-[#53635D]">
          {policySummary.rules
            .slice(0, 3)
            .map((row) => row.label)
            .join(' · ')}
        </p>
        <div className="mt-3">
          <StayPolicyButton
            policy={ctl.checkoutPolicy}
            locale={locale}
            label={isVi ? 'Xem nội quy & điều kiện đầy đủ' : 'Read the full house rules'}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#164E3F] underline-offset-4 hover:underline"
          />
        </div>
      </section>

      {/* Payment */}
      <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#17221E]">
          {isVi ? 'Phương thức thanh toán' : 'Payment'}
        </h2>
        <div ref={paymentRef} className="mt-3">
          {pendingBooking ? (
            <GatewayCheckoutPanel
              purpose="booking_fee"
              bookingId={pendingBooking.bookingId}
              amountVnd={pendingBooking.feeOnlineVnd}
              title={
                isVi
                  ? `Thanh toán giữ chỗ (${pendingBooking.bookingCode})`
                  : `Pay reservation fee (${pendingBooking.bookingCode})`
              }
              subtitle={
                isVi
                  ? 'Số tiền trả hôm nay là khoản đặt cọc giữ chỗ. Phần còn lại bạn trả cho chủ nhà khi nhận phòng.'
                  : 'What you pay today is the hold deposit that keeps your dates. The rest goes to your host at check-in.'
              }
              onPaid={() => {
                setConfirmed({
                  bookingCode: pendingBooking.bookingCode,
                  feePaidOnlineVnd: pendingBooking.feeOnlineVnd,
                  payAtCheckinVnd: pendingBooking.payAtCheckinVnd,
                });
                setPendingBooking(null);
              }}
            />
          ) : (
            <p className="rounded-xl bg-[#FAF8F3] px-3.5 py-3 text-xs leading-relaxed text-[#53635D]">
              {isVi
                ? quote.feeOnlineVnd > 0
                  ? 'VietQR (chuyển khoản QR) hoặc thẻ qua Stripe. Hôm nay bạn chỉ trả khoản đặt cọc giữ chỗ; tiền thuê trả chủ nhà khi nhận phòng.'
                  : 'VietQR (chuyển khoản QR) hoặc thẻ qua Stripe. Hôm nay bạn không phải thanh toán; tiền thuê trả chủ nhà khi nhận phòng.'
                : quote.feeOnlineVnd > 0
                  ? 'VietQR bank transfer or card via Stripe. Today you pay only the hold deposit; rent goes to your host at check-in.'
                  : 'VietQR bank transfer or card via Stripe. Nothing is due today; rent goes to your host at check-in.'}
            </p>
          )}
        </div>
        {pendingBooking && error && (
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 pb-28 sm:px-6 lg:px-8 lg:pb-12">
      {/* Next keeps the stay page's scroll offset, so checkout used to paint one
          frame halfway down the guest form before jumping to the title. This
          scrolls before paint instead. */}
      <ScrollToTopOnMount />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/stays/${stay.slug}`}
          onClick={() => ctl.saveDraft()}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#53635D] hover:text-[#164E3F]"
        >
          <ChevronLeft className="h-4 w-4" />
          {isVi ? 'Quay lại chỗ ở' : 'Back to the stay'}
        </Link>
        <div className="w-full sm:w-[360px]">{progress}</div>
      </div>

      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[#17221E] sm:text-[28px]">
        {isVi ? 'Xác nhận và thanh toán' : 'Confirm and pay'}
      </h1>
      <p className="mt-1 text-sm text-[#53635D]">
        {isVi
          ? 'Kiểm tra kỳ ở, chi phí và điều kiện thuê trước khi giữ chỗ.'
          : 'Review your dates, costs and rental terms before reserving.'}
      </p>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8">
        <aside className="order-first space-y-4 rounded-2xl border border-[#E5DFD3] bg-white p-5 lg:order-none lg:sticky lg:top-24 lg:col-start-2">
          {summaryCard}
        </aside>
        <div className="lg:col-start-1 lg:row-start-1">{left}</div>
      </div>

      {/* Mobile: sticky total + primary action */}
      {!pendingBooking && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E5DFD3] bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[#17221E]">
                {formatMoney(ctl.predeterminedTotalVnd)}
              </div>
              <div className="truncate text-[11px] text-[#53635D]">
                {quote.feeOnlineVnd > 0 ? (
                  <>
                    {formatMoney(quote.feeOnlineVnd)}{' '}
                    {isVi ? 'đặt cọc giữ chỗ' : 'hold deposit'} ·{' '}
                  </>
                ) : (
                  // Reward credit or a VietNomad promo can cover the fee in
                  // full; "0 ₫ đặt cọc giữ chỗ" on the bar would read as a bug.
                  <>{isVi ? 'Không phải trả hôm nay' : 'Nothing due today'} ·{' '}</>
                )}
                {nightsLabel}
              </div>
            </div>
            <button
              type="button"
              onClick={handleReserve}
              disabled={submitting}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {reserveLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
