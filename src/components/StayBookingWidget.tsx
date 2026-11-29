'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Loader2,
  MessageCircle,
  Minus,
  Plus,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { captureClientAttribution, trackClientEvent } from '@/lib/attribution';
import type { SessionUser } from '@/lib/auth/session';
import {
  POLICY_MIN_NIGHTS,
  STAY_PACKAGE_TIERS,
  resolveEffectiveMinNights,
  type StayPackageTier,
} from '@/lib/business-rules';
import { addDaysIso, enumerateStayNights, getTodayIsoVietnam } from '@/lib/dates';
import { localizeGuestError } from '@/lib/error-copy';
import { formatCancellationPolicyLabel, formatCountNoun, formatStayDateLabel } from '@/lib/i18n';
import { calculateStayQuote, type PromotionAdjustmentInput } from '@/lib/pricing';
import type { StayDetail } from '@/modules/catalog';
import { computeLivingCostSummary } from '@/lib/living-costs';
import { StayPolicyButton as StayPolicyDialogButton } from './StayPolicyGroups';
import { GatewayCheckoutPanel } from './GatewayCheckoutPanel';
import { usePreferences } from './PreferencesProvider';
import { useAuth, useAuthedAction } from './AuthProvider';

interface AppliedPromoPreview {
  code: string;
  name: string;
  discountType: 'percent' | 'fixed_vnd';
  discountValue: number;
  fundingSource: 'vietnomad' | 'host' | 'shared';
  minNights: number;
  validTo: string;
}

function buildClientWhatsappHref(
  whatsappDigits: string,
  stayName: string,
  checkIn: string,
  nights: number,
  isVi: boolean
) {
  const digits = whatsappDigits.replace(/\D/g, '');
  // P9B P1-09 — unset number => caller hides the button (no invented contact).
  if (!digits) return '';
  const msg = isVi
    ? `Chào đội hỗ trợ VietNomad, mình muốn hỏi thêm về căn "${stayName}", nhận phòng ${checkIn} (${nights} đêm). Nhờ bạn kiểm tra giúp tình trạng phòng nhé.`
    : `Hi VietNomad Support, I have a question about "${stayName}" starting ${checkIn} for ${nights} nights. Could you confirm availability and booking terms?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}

export function StayBookingWidget({
  stay,
  user,
  conciergeWhatsapp = '',
}: {
  stay: StayDetail;
  user: SessionUser | null;
  conciergeWhatsapp?: string;
}) {
  const { locale, platformConfig, premiumRewardPct, formatMoney } =
    usePreferences();
  const isVi = locale === 'vi';

  const defaultRoom = stay.rooms[0];
  const defaultPkg = defaultRoom?.packages[0];

  const [roomId, setRoomId] = useState(defaultRoom?.id ?? '');
  const [checkIn, setCheckIn] = useState(addDaysIso(getTodayIsoVietnam(), 7));
  const [baseTier, setBaseTier] = useState<StayPackageTier>(30);
  const [extraNights, setExtraNights] = useState(0);
  const [guestsCount, setGuestsCount] = useState(1);
  const [applyVatFree, setApplyVatFree] = useState(
    Boolean(user?.membershipTier === 'premium' && user?.vatTaxId)
  );
  const [useRewardCredit, setUseRewardCredit] = useState(
    Boolean((user?.rewardCreditVnd ?? 0) > 0)
  );
  const [policyAck, setPolicyAck] = useState(false);
  // P9A — set when the server refuses a booking because the price or terms
  // moved while the guest was reviewing them.
  const [quoteChanged, setQuoteChanged] = useState<{
    totalVnd: number;
    onlineVnd: number;
    atCheckinVnd: number;
  } | null>(null);
  const [guestNote, setGuestNote] = useState('');

  // Stay Extras (spec §6): optional service selections. Kept in component
  // state (not payment state) so choices survive payment-method switches and
  // back navigation. Default off. Selections never change the online total —
  // guests pay providers directly after the host confirms.
  const [availableServices, setAvailableServices] = useState<
    Array<{
      id: string;
      nameVi: string;
      nameEn: string;
      priceVnd: number | null;
      priceUnit: string;
      isIncluded: boolean;
      descriptionVi: string;
      descriptionEn: string;
    }>
  >([]);
  const [serviceSelections, setServiceSelections] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/stays/${stay.id}/services`);
        const json = await res.json();
        if (!cancelled && res.ok) {
          setAvailableServices(json?.services ?? []);
        }
      } catch {
        // Optional list — the booking flow must not depend on it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [stay.id]);
  const [showExtras, setShowExtras] = useState(false);

  // Persist the guest's in-progress selection across the login round-trip so
  // nothing is lost when auth starts from the booking CTA.
  const draftKey = `booking_draft:${stay.slug}`;
  useEffect(() => {
    // Deferred so the restore never blocks hydration; runs right after mount.
    const timer = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(draftKey);
        if (!raw) return;
        window.sessionStorage.removeItem(draftKey);
        const draft = JSON.parse(raw) as {
          roomId?: string;
          checkIn?: string;
          baseTier?: number;
          extraNights?: number;
          guestsCount?: number;
          serviceSelections?: string[];
        };
        if (draft.roomId && stay.rooms.some((r) => r.id === draft.roomId)) {
          setRoomId(draft.roomId);
        }
        if (draft.checkIn && draft.checkIn >= getTodayIsoVietnam()) {
          setCheckIn(draft.checkIn);
        }
        if ([7, 14, 21, 30].includes(draft.baseTier ?? 0)) {
          setBaseTier(draft.baseTier as StayPackageTier);
        }
        if (typeof draft.extraNights === 'number' && draft.extraNights >= 0) {
          setExtraNights(draft.extraNights);
        }
        if (typeof draft.guestsCount === 'number' && draft.guestsCount >= 1) {
          setGuestsCount(draft.guestsCount);
        }
        if (Array.isArray(draft.serviceSelections)) {
          setServiceSelections(
            draft.serviceSelections.filter((s): s is string => typeof s === 'string')
          );
        }
      } catch {
        // Ignore malformed drafts
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [draftKey, stay.rooms]);

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromoPreview | null>(null);

  useEffect(() => {
    const attr = captureClientAttribution();
    void trackClientEvent({
      eventName: 'stay_view',
      stayId: stay.id,
      landingPath: `/stays/${stay.slug}`,
      dedupeKey: `sv:${attr.sessionKey}:${stay.id}`,
    });
  }, [stay.id, stay.slug]);

  const [submitting, setSubmitting] = useState(false);
  const runAuthed = useAuthedAction();
  // Same in-page quick sign-in dialog on every breakpoint (mobile sheet and
  // desktop dialog share one AuthModal), so no surface sends guests to /login.
  const { openAuth } = useAuth();
  const [error, setError] = useState('');
  const [pendingBooking, setPendingBooking] = useState<{
    bookingId: string;
    bookingCode: string;
    paymentIntentId: string | null;
    feeOnlineVnd: number;
    payAtCheckinVnd: number;
  } | null>(null);
  const [confirmed, setConfirmed] = useState<{
    bookingCode: string;
    status: string;
    feePaidOnlineVnd: number;
    payAtCheckinVnd: number;
  } | null>(null);

  // App-standard checkout progress:1 choose stay →2 pay →3 done.
  const currentStep = confirmed ? 3 : pendingBooking ? 2 : 1;
  const paymentPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pendingBooking) return;
    const timer = window.setTimeout(() => {
      paymentPanelRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pendingBooking]);

  // Presentation-only state: the compact card never grows into a long form.
  // Choosing dates/guests happens in the card (desktop) or the bottom sheet
  // (mobile); promo code, host note, member perks and payment live in the
  // checkout step, which opens in the same responsive overlay on both.
  const [bookingOverlayOpen, setBookingOverlayOpen] = useState(false);
  const [overlayStage, setOverlayStage] = useState<'select' | 'checkout'>('select');
  const [showPriceDetails, setShowPriceDetails] = useState(false);

  // Lock the page behind the overlay and let Escape close it.
  useEffect(() => {
    if (!bookingOverlayOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBookingOverlayOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [bookingOverlayOpen]);

  const selectedRoom = stay.rooms.find((r) => r.id === roomId) ?? defaultRoom;
  const selectedPkg = selectedRoom?.packages[0] ?? defaultPkg;

  // Effective minimum = strictest of platform setting × listing default.
  // Date-level room locks are re-checked server-side at booking time.
  const minNights = useMemo(
    () =>
      resolveEffectiveMinNights({
        platformMinNights: platformConfig.defaultMinNights,
        stayMinNights: stay.defaultMinNights,
      }),
    [platformConfig.defaultMinNights, stay.defaultMinNights]
  );
  const extraNightsFloor = Math.max(0, minNights - baseTier);
  const effectiveExtraNights = Math.max(extraNights, extraNightsFloor);
  const totalNights = baseTier + effectiveExtraNights;
  const checkOut = addDaysIso(checkIn, totalNights);

  const nightOverridesVnd = useMemo(() => {
    if (!selectedRoom) return [];
    const nights = enumerateStayNights(checkIn, checkOut);
    return nights.map((d) => selectedRoom.customPricesByDate?.[d] ?? null);
  }, [selectedRoom, checkIn, checkOut]);

  const promoAdjustment: PromotionAdjustmentInput | null = useMemo(() => {
    if (!appliedPromo) return null;
    if (totalNights < appliedPromo.minNights) return null;
    return {
      code: appliedPromo.code,
      discountType: appliedPromo.discountType,
      discountValue: appliedPromo.discountValue,
      fundingSource: appliedPromo.fundingSource,
    };
  }, [appliedPromo, totalNights]);

  const effectivePromoError =
    appliedPromo && totalNights < appliedPromo.minNights
      ? isVi
        ? `Mã ${appliedPromo.code} áp dụng cho đơn từ ${appliedPromo.minNights} đêm trở lên.`
        : `Code ${appliedPromo.code} requires at least ${appliedPromo.minNights} nights.`
      : promoError;

  const quote = useMemo(() => {
    if (!selectedPkg) return null;
    return calculateStayQuote({
      pkg: selectedPkg,
      nights: totalNights,
      isPremiumMember: user?.membershipTier === 'premium',
      applyVatFree,
      vatTaxId: user?.vatTaxId,
      availableRewardCreditVnd: user?.rewardCreditVnd ?? 0,
      useRewardCredit,
      nightOverridesVnd,
      serviceFeeRate: platformConfig.serviceFeeRate,
      vatDiscountRate: platformConfig.vatDiscountRate,
      premiumRewardRate: platformConfig.premiumRewardRate,
      promotion: promoAdjustment,
    });
  }, [
    selectedPkg,
    totalNights,
    user,
    applyVatFree,
    useRewardCredit,
    nightOverridesVnd,
    platformConfig,
    promoAdjustment,
  ]);

  // P7 — the exact policy object that will be snapshotted into the booking.
  const checkoutPolicy = useMemo(
    () => ({
      houseRules: stay.houseRules,
      petFriendly: stay.petFriendly,
      checkinFrom: stay.checkinFrom,
      checkoutBefore: stay.checkoutBefore,
      minNights,
      cancellationPolicy: stay.cancellationPolicy,
      // P8 — the same declaration, computed for THIS selection.
      livingCosts: stay.livingCosts,
      nights: totalNights,
      guests: guestsCount,
      ...(quote
        ? { payment: { onlineVnd: quote.feeOnlineVnd, atCheckinVnd: quote.payAtCheckinVnd } }
        : {}),
    }),
    [stay, minNights, quote, totalNights, guestsCount]
  );
  // P8 — every mandatory figure the guest can know before booking. Usage-based
  // lines are listed but never added to a total we cannot guarantee.
  const costSummary = useMemo(
    () => computeLivingCostSummary(stay.livingCosts, { nights: totalNights, guests: guestsCount }, locale),
    [stay.livingCosts, totalNights, guestsCount, locale]
  );
  const predeterminedTotalVnd = quote ? quote.totalStayVnd + costSummary.fixedTotalVnd : 0;
  const dueAtCheckinTotalVnd = quote
    ? quote.payAtCheckinVnd + costSummary.dueAtCheckinExtrasVnd
    : 0;
  const prepareAtCheckinVnd =
    dueAtCheckinTotalVnd +
    (costSummary.deposit && costSummary.deposit.payWhen === 'at_checkin'
      ? costSummary.deposit.amountVnd
      : 0);

  async function handleApplyPromo() {
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned || !selectedRoom || !selectedPkg) return;
    setPromoLoading(true);
    setPromoError('');
    try {
      const res = await fetch('/api/promotions/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleaned,
          stayId: stay.id,
          roomId: selectedRoom.id,
          packageId: selectedPkg.id,
          checkIn,
          nights: totalNights,
          applyVatFree,
          useRewardCredit,
        }),
      });
      const json = await res.json();
      if (!json.ok || !json.promotion) {
        setAppliedPromo(null);
        setPromoError(localizeGuestError(json.error?.message, locale));
        return;
      }
      setAppliedPromo({
        code: json.promotion.code,
        name: json.promotion.name,
        discountType: json.promotion.discountType,
        discountValue: json.promotion.discountValue,
        fundingSource: json.promotion.fundingSource,
        minNights: json.promotion.minNights,
        validTo: json.promotion.validTo,
      });
      setPromoInput(json.promotion.code);
      setPromoError('');
    } catch {
      setPromoError(
        isVi ? 'Không thể kiểm tra mã lúc này.' : 'Could not validate promo code.'
      );
    } finally {
      setPromoLoading(false);
    }
  }

  function handleRemovePromo() {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError('');
  }

  function saveBookingDraft() {
    // Persist the selection so even a reload mid-auth can restore it.
    // No booking or inventory lock happens at login.
    try {
      window.sessionStorage.setItem(
        draftKey,
        JSON.stringify({ roomId, checkIn, baseTier, extraNights, guestsCount, serviceSelections })
      );
    } catch {
      // Storage unavailable — best effort
    }
  }

  // P8 — the guest must tick the acknowledgement themselves; never pre-filled.
  function handleStartReservation() {
    // Signed out → open the in-page auth modal; the same submit resumes
    // after login with every selection and typed value intact.
    runAuthed(startReservation, saveBookingDraft);
  }

  async function startReservation() {
    if (!selectedRoom || !selectedPkg) return;
    if (!policyAck) {
      setError(
        isVi
          ? 'Vui lòng đọc và tích xác nhận nội quy, điều kiện thuê và các khoản chi phí.'
          : 'Please tick the box confirming the house rules, rental terms and fees.'
      );
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const attr = captureClientAttribution();
      void trackClientEvent({
        eventName: 'checkout_start',
        stayId: stay.id,
        landingPath: `/stays/${stay.slug}`,
        dedupeKey: `cs:${attr.sessionKey}:${stay.id}:${checkIn}:${totalNights}`,
      });

      const selectionBody = {
        stayId: stay.id,
        roomId: selectedRoom.id,
        packageId: selectedPkg.id,
        checkIn,
        nights: totalNights,
        guestsCount,
        applyVatFree,
        useRewardCredit,
        promotionCode: promoAdjustment?.code,
        extrasSelection: serviceSelections.map((serviceId) => ({ serviceId })),
      };

      // P9A — the price is signed on the server; the browser never sends an
      // amount it made up. If the listing moved, this returns a fresh quote
      // and the booking is refused until the guest re-confirms.
      const quoteRes = await fetch('/api/bookings/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selectionBody),
      });
      const quoteJson = await quoteRes.json();
      if (!quoteJson.ok) {
        setError(localizeGuestError(quoteJson.error?.message, locale));
        return;
      }

      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...selectionBody,
          guestNote,
          acceptedPolicy: true,
          quoteToken: quoteJson.quoteToken,
          checkoutMode: 'intent',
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
            setQuoteChanged({
              totalVnd: next.totalStayVnd,
              onlineVnd: next.feeOnlineVnd,
              atCheckinVnd: next.payAtCheckinVnd,
            });
          }
          // Consent is per-price: the tick is cleared so the guest must
          // acknowledge the new numbers explicitly.
          setPolicyAck(false);
          setError(
            isVi
              ? 'Giá hoặc điều kiện vừa thay đổi. Vui lòng xem lại các con số mới và tích xác nhận lại.'
              : 'The price or terms just changed. Please review the new numbers and tick to confirm again.'
          );
          return;
        }
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }

      setPendingBooking({
        bookingId: json.booking.bookingId,
        bookingCode: json.booking.bookingCode,
        paymentIntentId: json.booking.paymentIntentId,
        feeOnlineVnd: json.booking.quote.feeOnlineVnd,
        payAtCheckinVnd: json.booking.quote.payAtCheckinVnd,
      });
    } catch {
      setError(localizeGuestError(null, locale));
    } finally {
      setSubmitting(false);
    }
  }

  if (!selectedRoom || !selectedPkg || !quote) {
    return (
      <div className="rounded-2xl border border-[#E5DFD3] bg-white p-6 text-sm text-[#53635D]">
        {isVi ? 'Hiện chưa có gói phòng mở đặt.' : 'No open packages available.'}
      </div>
    );
  }

  const conciergeHref = buildClientWhatsappHref(
    conciergeWhatsapp,
    isVi ? stay.titleVi : stay.titleEn,
    checkIn,
    totalNights,
    isVi
  );

  const nightsLabel = formatCountNoun(totalNights, 'night', 'nights', 'đêm', locale);
  const guestsLabel = formatCountNoun(guestsCount, 'guest', 'guests', 'khách', locale);
  const dateRange = `${formatStayDateLabel(checkIn, locale)} → ${formatStayDateLabel(checkOut, locale)}`;
  const fieldLabel =
    'block text-[10px] font-semibold uppercase tracking-wider text-[#53635D]';

  function openBookingOverlay(nextStage: 'select' | 'checkout') {
    setOverlayStage(nextStage);
    setBookingOverlayOpen(true);
  }

  function closeBookingOverlay() {
    setBookingOverlayOpen(false);
  }

  const reserveLabel = confirmed
    ? isVi
      ? 'Đã đặt chỗ'
      : 'Booked'
    : pendingBooking
      ? isVi
        ? 'Tiếp tục thanh toán'
        : 'Continue to payment'
      : stay.isInstantBook
        ? isVi
          ? 'Đặt chỗ'
          : 'Reserve'
        : isVi
          ? 'Gửi yêu cầu đặt chỗ'
          : 'Request to book';

  /* ---------------------------------------------------------------- */
  /* Price header                                                      */
  /* ---------------------------------------------------------------- */
  const priceHeader = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[28px] font-semibold leading-none tracking-tight text-[#17221E]">
            {formatMoney(quote.totalStayVnd)}
          </span>
          <span className="text-sm text-[#53635D]">
            {isVi ? `cho ${totalNights} đêm` : `for ${totalNights} nights`}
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

  /* ---------------------------------------------------------------- */
  /* Dates, length, guests (the only chooser left in the card)         */
  /* ---------------------------------------------------------------- */
  const selectionGrid = (
    <div className="space-y-2.5">
      {stay.rooms.length > 1 && (
        <label className="block">
          <span className={fieldLabel}>{isVi ? 'Loại phòng' : 'Room option'}</span>
          <select
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4CEC2] bg-white px-3 text-[13px] font-medium text-[#17221E] outline-none focus:border-[#164E3F]"
          >
            {stay.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {isVi ? r.nameVi : r.nameEn} (
                {formatCountNoun(r.maxGuests, 'guest', 'guests', 'khách', locale)})
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-[#D4CEC2] bg-white">
        <label className="block border-b border-r border-[#D4CEC2] px-3.5 py-2.5">
          <span className={fieldLabel}>{isVi ? 'Nhận phòng' : 'Check-in'}</span>
          <input
            type="date"
            min={getTodayIsoVietnam()}
            value={checkIn}
            onChange={(e) => setCheckIn(e.target.value)}
            className="mt-0.5 w-full bg-transparent text-[13px] font-semibold text-[#17221E] outline-none"
          />
        </label>

        <div className="border-b border-[#D4CEC2] px-3.5 py-2.5">
          <span className={fieldLabel}>{isVi ? 'Trả phòng' : 'Check-out'}</span>
          <p className="mt-0.5 truncate text-[13px] font-semibold text-[#17221E]">
            {formatStayDateLabel(checkOut, locale)}
          </p>
          <p className="text-[11px] text-[#53635D]">{nightsLabel}</p>
        </div>

        <label className="block border-r border-[#D4CEC2] px-3.5 py-2.5">
          <span className={fieldLabel}>{isVi ? 'Kỳ lưu trú' : 'Stay length'}</span>
          <select
            value={baseTier}
            onChange={(e) => setBaseTier(Number(e.target.value) as StayPackageTier)}
            className="mt-0.5 w-full bg-transparent text-[13px] font-semibold text-[#17221E] outline-none"
          >
            {STAY_PACKAGE_TIERS.map((tier) => {
              const tierQ = calculateStayQuote({
                pkg: selectedPkg,
                nights: Math.max(tier, minNights),
                serviceFeeRate: platformConfig.serviceFeeRate,
                vatDiscountRate: platformConfig.vatDiscountRate,
                premiumRewardRate: platformConfig.premiumRewardRate,
              });
              return (
                <option key={tier} value={tier}>
                  {isVi ? `${tier} đêm` : `${tier} nights`} · {formatMoney(tierQ.totalStayVnd)}
                </option>
              );
            })}
          </select>
          {minNights > POLICY_MIN_NIGHTS && (
            <p className="text-[11px] text-[#164E3F]">
              {isVi ? `Tối thiểu ${minNights} đêm` : `Minimum ${minNights} nights`}
            </p>
          )}
        </label>

        <label className="block px-3.5 py-2.5">
          <span className={fieldLabel}>{isVi ? 'Số khách' : 'Guests'}</span>
          <select
            value={guestsCount}
            onChange={(e) => setGuestsCount(Number(e.target.value))}
            className="mt-0.5 w-full bg-transparent text-[13px] font-semibold text-[#17221E] outline-none"
          >
            {Array.from({ length: selectedRoom.maxGuests }, (_, i) => i + 1).map((g) => (
              <option key={g} value={g}>
                {formatCountNoun(g, 'guest', 'guests', 'khách', locale)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF8F3] px-3.5 py-2">
        <span className="text-xs font-medium text-[#53635D]">
          {isVi ? 'Thêm đêm lẻ' : 'Extra nights'}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExtraNights((n) => Math.max(extraNightsFloor, n - 1))}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#D4CEC2] bg-white text-[#53635D] transition hover:text-[#17221E]"
            aria-label={isVi ? 'Giảm đêm lẻ' : 'Decrease extra nights'}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="w-8 text-center text-[13px] font-semibold tabular-nums text-[#17221E]">
            +{effectiveExtraNights}
          </span>
          <button
            type="button"
            onClick={() => setExtraNights((n) => Math.min(60, n + 1))}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#D4CEC2] bg-white text-[#53635D] transition hover:text-[#17221E]"
            aria-label={isVi ? 'Tăng đêm lẻ' : 'Increase extra nights'}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  /* ---------------------------------------------------------------- */
  /* The one place that states the payment split (never repeated)      */
  /* ---------------------------------------------------------------- */
  const paymentSplit = (
    <div className="space-y-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-3 text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[#53635D]">
          {isVi ? 'Thanh toán online hôm nay' : 'Due online today'}
        </span>
        <strong className="font-semibold text-[#164E3F]">{formatMoney(quote.feeOnlineVnd)}</strong>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[#53635D]">
          {isVi ? 'Trả chủ nhà khi nhận phòng' : 'Pay host at check-in'}
        </span>
        <span className="font-semibold text-[#17221E]">
          {formatMoney(dueAtCheckinTotalVnd)}
        </span>
      </div>
      {costSummary.fixedTotalVnd > 0 && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? `Đã gồm ${formatMoney(costSummary.fixedTotalVnd)} phí bắt buộc.`
            : `Includes ${formatMoney(costSummary.fixedTotalVnd)} of mandatory fees.`}
        </p>
      )}
      {costSummary.hasUsage && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? 'Điện, nước… tính theo đồng hồ thực tế khi trả phòng.'
            : 'Electricity, water… metered at check-out.'}
        </p>
      )}
      {costSummary.deposit && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? `Cọc hoàn lại ${formatMoney(costSummary.deposit.amountVnd)}, không nằm trong tổng trên.`
            : `Refundable deposit ${formatMoney(costSummary.deposit.amountVnd)}, not part of the totals above.`}
        </p>
      )}
    </div>
  );

  /* ---------------------------------------------------------------- */
  /* Full breakdown — disclosure, no duplicate payment split           */
  /* ---------------------------------------------------------------- */
  const priceBreakdown = (
    <div className="space-y-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3.5 text-[13px]">
      <div className="flex items-center justify-between gap-3 text-[#53635D]">
        <span>
          {isVi ? `Tiền thuê (${totalNights} đêm)` : `Rent (${totalNights} nights)`}
        </span>
        <span className="text-[#17221E]">{formatMoney(quote.wholesaleTotalVnd)}</span>
      </div>

      <div className="flex items-center justify-between gap-3 text-[#53635D]">
        <span>{isVi ? 'Phí dịch vụ VietNomad' : 'VietNomad service fee'}</span>
        <span className="text-[#17221E]">{formatMoney(quote.serviceFeeVnd)}</span>
      </div>

      {quote.promotionDiscountVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#164E3F]">
          <span>
            {isVi ? `Mã ưu đãi ${quote.promotionCode}` : `Promo ${quote.promotionCode}`}
          </span>
          <span>-{formatMoney(quote.promotionDiscountVnd)}</span>
        </div>
      )}

      {quote.vatDiscountVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#164E3F]">
          <span>{isVi ? 'Giảm VAT hội viên' : 'VAT-free savings'}</span>
          <span>-{formatMoney(quote.vatDiscountVnd)}</span>
        </div>
      )}

      {quote.rewardCreditUsedVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#C25E28]">
          <span>{isVi ? 'Dùng tiền thưởng' : 'Reward credit'}</span>
          <span>-{formatMoney(quote.rewardCreditUsedVnd)}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] pt-2 font-semibold text-[#17221E]">
        <span>{isVi ? 'Tiền thuê + phí VietNomad' : 'Rent + VietNomad fee'}</span>
        <span>{formatMoney(quote.totalStayVnd)}</span>
      </div>

      {costSummary.lines
        .filter((line) => line.kind === 'fixed' && line.amountVnd && line.amountVnd > 0)
        .map((line) => (
          <div key={line.key} className="flex items-start justify-between gap-3 text-[#53635D]">
            <span>
              {isVi ? line.labelVi : line.labelEn}
              <span className="block text-[11px] text-[#6B7A73]">
                {isVi ? line.detailVi : line.detailEn}
              </span>
            </span>
            <span className="shrink-0">{formatMoney(line.amountVnd ?? 0)}</span>
          </div>
        ))}

      <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] pt-2 font-semibold text-[#17221E]">
        <span>
          {costSummary.hasUsage
            ? isVi
              ? 'Tổng xác định trước'
              : 'Predetermined total'
            : isVi
              ? 'Tổng chi phí kỳ lưu trú'
              : 'Total stay cost'}
        </span>
        <span>{formatMoney(predeterminedTotalVnd)}</span>
      </div>

      {costSummary.hasUsage && (
        <p className="text-[11px] leading-relaxed text-[#53635D]">
          {isVi
            ? 'Chưa gồm các khoản theo mức sử dụng (điện, nước…). Bạn trả theo đồng hồ thực tế khi trả phòng.'
            : 'Excludes usage-based charges (electricity, water…). You pay those on the actual meter reading at check-out.'}
        </p>
      )}

      {costSummary.usageLines.length > 0 && (
        <div className="rounded-lg border border-[#E5DFD3] bg-white p-2.5 text-[11px]">
          <div className="font-semibold text-[#17221E]">
            {isVi ? 'Khoản theo mức sử dụng' : 'Usage-based charges'}
          </div>
          <ul className="mt-1 space-y-0.5 text-[#53635D]">
            {costSummary.usageLines.map((line) => (
              <li key={line.key}>
                <span className="font-medium text-[#17221E]">
                  {isVi ? line.labelVi : line.labelEn}
                </span>
                {' · '}
                {isVi ? line.detailVi : line.detailEn}
              </li>
            ))}
          </ul>
        </div>
      )}

      {costSummary.deposit && (
        <div className="rounded-lg border border-[#E5DFD3] bg-white p-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-3 font-semibold text-[#17221E]">
            <span>{isVi ? 'Cọc hoàn lại' : 'Refundable deposit'}</span>
            <span>{formatMoney(costSummary.deposit.amountVnd)}</span>
          </div>
          <p className="mt-0.5 text-[#53635D]">
            {isVi
              ? 'Không nằm trong tổng trên, được hoàn lại sau khi trả phòng.'
              : 'Not part of the totals above; refunded after check-out.'}
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#E7F1EC] px-3 py-2 font-semibold text-[#164E3F]">
        <span>{isVi ? 'Chuẩn bị khi nhận phòng' : 'Prepare at check-in'}</span>
        <span>{formatMoney(prepareAtCheckinVnd)}</span>
      </div>

      <p className="text-[11px] leading-relaxed text-[#53635D]">
        {isVi
          ? 'Phí online giữ chỗ cho bạn. Đây không phải tiền đặt cọc và không được trừ vào tiền thuê.'
          : 'The online fee reserves your dates. It is not a deposit and is not deducted from your rent.'}
      </p>

      {quote.rewardCreditEarnedVnd > 0 && (
        <p className="text-[11px] font-medium text-[#A67C2E]">
          + {formatMoney(quote.rewardCreditEarnedVnd)}{' '}
          {isVi
            ? `tiền thưởng (${premiumRewardPct}%) sau khi xác nhận`
            : `earned in ${premiumRewardPct}% reward credit`}
        </p>
      )}
    </div>
  );

  const priceDisclosure = (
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
      {showPriceDetails && <div className="mt-2.5">{priceBreakdown}</div>}
    </div>
  );

  /* ---------------------------------------------------------------- */
  /* Policy links (cancellation + house rules collapse into dialogs)   */
  /* ---------------------------------------------------------------- */
  const policyLinks = (
    <div className="space-y-2 border-t border-[#E5DFD3] pt-3 text-[11px] leading-relaxed text-[#53635D]">
      <p>
        {isVi ? 'Hủy: ' : 'Cancellation: '}
        <span className="font-medium text-[#17221E]">
          {formatCancellationPolicyLabel(stay.cancellationPolicy, locale)}
        </span>
      </p>
      <StayPolicyDialogButton
        policy={checkoutPolicy}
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

  /* ---------------------------------------------------------------- */
  /* Primary CTA                                                       */
  /* ---------------------------------------------------------------- */
  const primaryCta = (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => openBookingOverlay('checkout')}
        className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E]"
      >
        {reserveLabel}
      </button>
      <p className="text-center text-[11px] text-[#53635D]">
        {confirmed
          ? isVi
            ? 'Xem chi tiết đặt chỗ và địa chỉ nhận phòng trong mục Chuyến đi.'
            : 'See your booking details and check-in address under Trips.'
          : pendingBooking
            ? isVi
              ? 'Đơn đang chờ thanh toán — mở lại để hoàn tất.'
              : 'Your reservation is awaiting payment — reopen to finish.'
            : isVi
              ? 'Bạn chưa bị trừ tiền ở bước này.'
              : 'You won’t be charged yet.'}
      </p>
      {!user && !confirmed && !pendingBooking && (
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

  // The payment split is stated exactly once per surface: inside the checkout
  // step. The desktop card keeps it as the pre-booking answer to "what do I pay
  // today?"; on mobile the sheet opens straight into checkout, so it is skipped
  // there and the amounts appear a single time.
  const renderSelectionPanel = (showPaymentSplit: boolean) => (
    <div className="space-y-4">
      {priceHeader}
      {selectionGrid}
      {showPaymentSplit && paymentSplit}
      {priceDisclosure}
      {primaryCta}
      {policyLinks}
    </div>
  );

  /* ---------------------------------------------------------------- */
  /* Checkout step: progress, options, consent, payment                */
  /* ---------------------------------------------------------------- */
  const progressBar = (
    <div className="flex items-center gap-1.5" aria-hidden="true">
      {(isVi ? ['Kỳ ở', 'Thanh toán', 'Hoàn tất'] : ['Dates', 'Payment', 'Done']).map(
        (label, i) => {
          const stepNum = i + 1;
          const done = currentStep > stepNum;
          const active = currentStep === stepNum;
          return (
            <div key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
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
                className={`truncate text-[11px] ${
                  active
                    ? 'font-semibold text-[#164E3F]'
                    : done
                      ? 'font-medium text-[#164E3F]'
                      : 'text-[#A39C90]'
                }`}
              >
                {label}
              </span>
              {i < 2 && <span className="h-px min-w-2 flex-1 bg-[#E5DFD3]" />}
            </div>
          );
        }
      )}
    </div>
  );

  const checkoutOptions = (
    <div className="space-y-3 rounded-xl border border-[#E5DFD3] bg-white p-3.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#53635D]">
        {isVi ? 'Ưu đãi & ghi chú' : 'Offers & notes'}
      </p>
      <div className="flex gap-2">
        <input
          type="text"
          value={promoInput}
          onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
          placeholder={isVi ? 'Mã giảm giá (VD: NOMAD14)' : 'Promo code (e.g. NOMAD14)'}
          disabled={Boolean(appliedPromo) || promoLoading}
          className="min-h-[38px] flex-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-[#164E3F]"
        />
        {appliedPromo ? (
          <button
            type="button"
            onClick={handleRemovePromo}
            className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#53635D] hover:bg-[#FAF8F3]"
          >
            <X className="h-3.5 w-3.5" />
            {isVi ? 'Gỡ' : 'Remove'}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleApplyPromo}
            disabled={promoLoading || !promoInput.trim()}
            className="inline-flex items-center gap-1 rounded-xl bg-[#164E3F] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-50"
          >
            {promoLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {isVi ? 'Áp dụng' : 'Apply'}
          </button>
        )}
      </div>
      {appliedPromo && quote.promotionDiscountVnd > 0 && (
        <p className="text-xs font-medium text-[#164E3F]">
          {isVi
            ? `Đã áp dụng ${appliedPromo.code}: giảm ${formatMoney(quote.promotionDiscountVnd)}.`
            : `Applied ${appliedPromo.code}: saving ${formatMoney(quote.promotionDiscountVnd)}.`}
        </p>
      )}
      {effectivePromoError && (
        <p className="text-xs font-medium text-[#C25E28]">{effectivePromoError}</p>
      )}

      <input
        type="text"
        value={guestNote}
        onChange={(e) => setGuestNote(e.target.value)}
        placeholder={
          isVi
            ? 'Ghi chú cho chủ nhà (giờ bay, yêu cầu thêm...)'
            : 'Note for host (arrival time, preferences...)'
        }
        className="min-h-[38px] w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-1.5 text-xs outline-none focus:border-[#164E3F]"
      />

      {user && (user.vatTaxId || user.rewardCreditVnd > 0) && (
        <div className="space-y-2 pt-1 text-xs">
          {user.membershipTier === 'premium' && user.vatTaxId && (
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-[#164E3F]">
                <Sparkles className="h-3.5 w-3.5 text-[#A67C2E]" />
                {isVi
                  ? `Miễn VAT (${user.vatTaxId})`
                  : `VAT-free invoice (${user.vatTaxId})`}
              </span>
              <input
                type="checkbox"
                checked={applyVatFree}
                onChange={(e) => setApplyVatFree(e.target.checked)}
                className="accent-[#164E3F]"
              />
            </label>
          )}
          {user.rewardCreditVnd > 0 && (
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="font-medium text-[#17221E]">
                {isVi
                  ? `Dùng tiền thưởng (${formatMoney(user.rewardCreditVnd)})`
                  : `Use reward credit (${formatMoney(user.rewardCreditVnd)})`}
              </span>
              <input
                type="checkbox"
                checked={useRewardCredit}
                onChange={(e) => setUseRewardCredit(e.target.checked)}
                className="accent-[#164E3F]"
              />
            </label>
          )}
        </div>
      )}
    </div>
  );

  const extrasBlock = availableServices.length > 0 && !confirmed && !pendingBooking && (
    <div className="rounded-xl border border-[#E5DFD3] bg-white p-3.5">
      <button
        type="button"
        onClick={() => setShowExtras((v) => !v)}
        aria-expanded={showExtras}
        className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-[#17221E]"
      >
        <span className="inline-flex items-center gap-1.5">
          <Tag className="h-3.5 w-3.5 text-[#53635D]" />
          {isVi ? 'Dịch vụ bổ sung (tùy chọn)' : 'Additional services (optional)'}
          {serviceSelections.length > 0 && (
            <span className="rounded-full bg-[#E7F1EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#164E3F]">
              {serviceSelections.length}
            </span>
          )}
        </span>
        {showExtras ? (
          <ChevronUp className="h-4 w-4 text-[#53635D]" />
        ) : (
          <ChevronDown className="h-4 w-4 text-[#53635D]" />
        )}
      </button>

      {showExtras && (
        <div className="mt-3 space-y-2">
          {availableServices.map((s) => {
            const checked = serviceSelections.includes(s.id);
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
                    setServiceSelections((prev) =>
                      checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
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
          <p className="text-[11px] leading-relaxed text-[#53635D]">
            {isVi
              ? 'Chủ nhà sẽ xác nhận dịch vụ sau khi bạn đặt chỗ. Thanh toán trực tiếp cho bên cung cấp.'
              : 'The host confirms services after you book. Pay the provider directly.'}
          </p>
        </div>
      )}
    </div>
  );

  const checkoutPanel = (
    <div className="space-y-4">
      <div className="pr-8">
        <button
          type="button"
          onClick={() => setOverlayStage('select')}
          className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#53635D] transition hover:text-[#164E3F]"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          {isVi ? 'Chỉnh sửa kỳ ở' : 'Edit dates'}
        </button>
        <h2 className="text-base font-semibold text-[#17221E]">
          {isVi ? 'Xác nhận & thanh toán' : 'Confirm and pay'}
        </h2>
      </div>

      {/* App-standard checkout progress: 1 choose stay → 2 pay → 3 done.
          Only the checkout step shows it. */}
      {progressBar}

      <div className="rounded-xl bg-[#FAF8F3] px-3.5 py-2.5 text-[13px] text-[#53635D]">
        <span className="font-semibold text-[#17221E]">{dateRange}</span>
        {' · '}
        {nightsLabel}
        {' · '}
        {guestsLabel}
        {stay.rooms.length > 1 && (
          <>
            {' · '}
            {isVi ? selectedRoom.nameVi : selectedRoom.nameEn}
          </>
        )}
      </div>

      {/* Once the payment panel is on screen it owns the amounts — the split
          is never repeated next to it. */}
      {!pendingBooking && !confirmed && paymentSplit}

      {priceBreakdown}

      {checkoutOptions}

      {extrasBlock}

      {quoteChanged && (
        <div
          className="rounded-xl border border-[#E0A63C] bg-[#FFF8E8] px-3.5 py-3 text-xs leading-relaxed text-[#6B4A12]"
          data-testid="quote-changed"
        >
          <p className="font-semibold">
            {isVi ? 'Giá / điều kiện vừa được cập nhật' : 'The price or terms were just updated'}
          </p>
          <ul className="mt-1.5 space-y-0.5">
            <li>
              {isVi ? 'Tổng tiền thuê' : 'Rental total'}: {formatMoney(quoteChanged.totalVnd)}
            </li>
            <li>
              {isVi ? 'Phí nền tảng trả online' : 'Platform fee paid online'}:{' '}
              {formatMoney(quoteChanged.onlineVnd)}
            </li>
            <li>
              {isVi ? 'Trả chủ nhà khi nhận phòng' : 'Pay host at check-in'}:{' '}
              {formatMoney(quoteChanged.atCheckinVnd)}
            </li>
          </ul>
          <p className="mt-1.5">
            {isVi
              ? 'Vui lòng tích lại ô xác nhận để đặt với mức giá mới.'
              : 'Tick the confirmation box again to book at the new price.'}
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl bg-[#FAEDE5] p-3 text-xs font-medium text-[#C25E28]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {pendingBooking ? (
        <div ref={paymentPanelRef}>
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
                ? 'Số tiền trả hôm nay là phí dịch vụ để giữ chỗ. Phần còn lại bạn trả cho chủ nhà khi nhận phòng.'
                : 'You pay the service fee today to reserve your dates. The rest is paid to your host at check-in.'
            }
            onPaid={() => {
              setConfirmed({
                bookingCode: pendingBooking.bookingCode,
                status: 'RESERVED_LOCKED',
                feePaidOnlineVnd: pendingBooking.feeOnlineVnd,
                payAtCheckinVnd: pendingBooking.payAtCheckinVnd,
              });
              setPendingBooking(null);
            }}
          />
        </div>
      ) : confirmed ? (
        <div className="space-y-3 rounded-xl border border-[#164E3F]/30 bg-[#E7F1EC] p-4 text-xs text-[#17221E]">
          <div className="flex items-center gap-2 font-semibold text-[#164E3F]">
            <CheckCircle2 className="h-4 w-4" />
            {isVi
              ? `Đặt phòng thành công (${confirmed.bookingCode})`
              : `Booking confirmed (${confirmed.bookingCode})`}
          </div>
          <p className="text-[#53635D]">
            {isVi
              ? `Đã thanh toán ${formatMoney(confirmed.feePaidOnlineVnd)} phí dịch vụ online. Trả ${formatMoney(confirmed.payAtCheckinVnd)} cho chủ nhà khi nhận phòng.`
              : `Paid the ${formatMoney(confirmed.feePaidOnlineVnd)} service fee online. Pay ${formatMoney(confirmed.payAtCheckinVnd)} to your host at check-in.`}
          </p>
          <Link
            href="/dashboard"
            className="inline-flex min-h-[40px] items-center rounded-lg bg-[#164E3F] px-3.5 py-2 font-semibold text-white"
          >
            {isVi ? 'Xem địa chỉ & chi tiết nhận phòng' : 'View address & check-in details'}
          </Link>
        </div>
      ) : (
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
              <StayPolicyDialogButton
                policy={checkoutPolicy}
                locale={locale}
                label={isVi ? 'Xem lại' : 'Review'}
                className="inline-flex items-center gap-1 align-baseline font-semibold text-[#164E3F] underline underline-offset-2"
              />
            </span>
          </label>
          <button
            type="button"
            onClick={handleStartReservation}
            disabled={submitting || !policyAck}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#0F392E] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {stay.isInstantBook
              ? isVi
                ? 'Đặt chỗ'
                : 'Reserve'
              : isVi
                ? 'Gửi yêu cầu đặt chỗ'
                : 'Request to book'}
          </button>
          {!user && (
            <p className="text-center text-[11px] text-[#53635D]">
              {isVi
                ? 'Bạn sẽ đăng nhập nhanh một lần — lựa chọn và ghi chú được giữ nguyên.'
                : 'You’ll sign in once — your selection and notes are kept.'}
            </p>
          )}
          <p className="text-center text-[11px] text-[#53635D]">
            {isVi
              ? 'Phí online giữ chỗ cho bạn; tiền thuê trả trực tiếp chủ nhà khi nhận phòng.'
              : 'The online fee holds your dates; rent is paid to the host at check-in.'}
          </p>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop: compact sticky card. Mobile: bottom bar opens the sheet. */}
      <aside
        className="hidden rounded-2xl border border-[#E5DFD3] bg-white p-5 shadow-[0_18px_44px_-34px_rgba(23,34,30,0.55)] lg:sticky lg:top-24 lg:block lg:p-6"
      >
        {renderSelectionPanel(true)}
      </aside>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E5DFD3] bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden">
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
            onClick={() =>
              openBookingOverlay(pendingBooking || confirmed ? 'checkout' : 'select')
            }
            className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl bg-[#164E3F] px-5 text-sm font-semibold text-white transition hover:bg-[#0F392E]"
          >
            {reserveLabel}
          </button>
        </div>
      </div>

      {bookingOverlayOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            overlayStage === 'checkout'
              ? isVi
                ? 'Xác nhận & thanh toán'
                : 'Confirm and pay'
              : isVi
                ? 'Đặt chỗ'
                : 'Reserve'
          }
          className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6"
        >
          <button
            type="button"
            aria-label={isVi ? 'Đóng' : 'Close'}
            onClick={closeBookingOverlay}
            className="absolute inset-0 h-full w-full cursor-default bg-black/50 backdrop-blur-sm"
          />
          <div className="relative z-10 flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-h-[88vh] sm:max-w-lg sm:rounded-2xl">
            <div className="flex shrink-0 items-center justify-end px-3 pb-1 pt-3 sm:px-4 sm:pt-4">
              <button
                type="button"
                onClick={closeBookingOverlay}
                aria-label={isVi ? 'Đóng' : 'Close'}
                autoFocus
                className="rounded-full border border-[#E5DFD3] bg-white p-2 text-[#53635D] transition hover:text-[#17221E] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#164E3F]/40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 sm:px-6">
              {overlayStage === 'checkout' ? checkoutPanel : renderSelectionPanel(false)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
