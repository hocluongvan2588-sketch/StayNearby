'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SessionUser } from '@/lib/auth/session';
import {
  POLICY_MIN_NIGHTS,
  resolveEffectiveMinNights,
  type StayPackageTier,
} from '@/lib/business-rules';
import type { CheckoutSelection } from '@/lib/checkout-selection';
import { addDaysIso, enumerateStayNights, getTodayIsoVietnam } from '@/lib/dates';
import { computeLivingCostSummary } from '@/lib/living-costs';
import { calculateStayQuote, type PromotionAdjustmentInput } from '@/lib/pricing';
import type { StayDetail } from '@/modules/catalog';
import { usePreferences } from '../PreferencesProvider';

/**
 * Single source of truth for a booking selection.
 *
 * The stay page (card + mobile sheet) and the checkout page both mount this
 * hook, so pricing, promo validation, living-cost maths, the policy snapshot
 * and the booking payload are defined exactly once. Neither page keeps its own
 * copy: the selection travels in the URL, the checkout-only options travel in
 * sessionStorage, and everything money-related is computed here with the same
 * `calculateStayQuote` the server re-runs.
 */

export interface AppliedPromoPreview {
  code: string;
  name: string;
  discountType: 'percent' | 'fixed_vnd';
  discountValue: number;
  fundingSource: 'vietnomad' | 'host' | 'shared';
  minNights: number;
  validTo: string;
}

export interface BookingOptionState {
  promoCode: string;
  guestNote: string;
  serviceIds: string[];
  applyVatFree: boolean;
  useRewardCredit: boolean;
}

export interface BookingServiceOption {
  id: string;
  nameVi: string;
  nameEn: string;
  priceVnd: number | null;
  priceUnit: string;
  isIncluded: boolean;
  descriptionVi: string;
  descriptionEn: string;
}

export function bookingDraftKey(slug: string) {
  return `booking_draft:${slug}`;
}

export function bookingOptionsKey(slug: string) {
  return `booking_options:${slug}`;
}

export interface UseBookingSelectionArgs {
  stay: StayDetail;
  user: SessionUser | null;
  /** Selection restored from the checkout URL (checkout page only). */
  initial?: Partial<CheckoutSelection>;
  /** The stay page restores its last in-progress selection after auth/reload. */
  restoreDraft?: boolean;
  /** The checkout page persists promo/note/extras across refreshes. */
  persistOptions?: boolean;
}

export function useBookingSelection({
  stay,
  user,
  initial,
  restoreDraft = false,
  persistOptions = false,
}: UseBookingSelectionArgs) {
  const { locale, platformConfig, premiumRewardPct, formatMoney } = usePreferences();
  const isVi = locale === 'vi';

  const defaultRoom = stay.rooms[0];
  const defaultPkg = defaultRoom?.packages[0];
  const fallbackCheckIn = addDaysIso(getTodayIsoVietnam(), 7);

  const [roomId, setRoomId] = useState(() => {
    const requested = initial?.roomId;
    return stay.rooms.some((r) => r.id === requested) ? (requested as string) : defaultRoom?.id ?? '';
  });
  const [checkIn, setCheckIn] = useState(() => {
    const requested = initial?.checkIn;
    return requested && requested >= getTodayIsoVietnam() ? requested : fallbackCheckIn;
  });
  const [baseTier, setBaseTier] = useState<StayPackageTier>(initial?.baseTier ?? 30);
  const [extraNights, setExtraNights] = useState(() =>
    Math.min(60, Math.max(0, initial?.extraNights ?? 0)),
  );
  const [guestsCount, setGuestsCount] = useState(() => Math.max(1, initial?.guestsCount ?? 1));

  const [applyVatFree, setApplyVatFree] = useState(
    Boolean(user?.membershipTier === 'premium' && user?.vatTaxId),
  );
  const [useRewardCredit, setUseRewardCredit] = useState(
    Boolean((user?.rewardCreditVnd ?? 0) > 0),
  );

  const [promoInput, setPromoInput] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromoPreview | null>(null);
  const [guestNote, setGuestNote] = useState('');
  const [serviceSelections, setServiceSelections] = useState<string[]>([]);
  const [availableServices, setAvailableServices] = useState<BookingServiceOption[]>([]);
  const [optionsLoaded, setOptionsLoaded] = useState(!persistOptions);

  // Optional host services (spec §6). The booking flow never depends on them.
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
        // Optional list — ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [stay.id]);

  // Restore (checkout) or clear (stay page) the checkout-only options.
  useEffect(() => {
    if (!persistOptions) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        const raw = window.sessionStorage.getItem(bookingOptionsKey(stay.slug));
        if (raw) {
          const saved = JSON.parse(raw) as Partial<BookingOptionState> & {
            promo?: AppliedPromoPreview | null;
          };
          if (saved.promo && typeof saved.promo === 'object') {
            setAppliedPromo(saved.promo);
            setPromoInput(saved.promo.code ?? '');
          }
          if (typeof saved.guestNote === 'string') setGuestNote(saved.guestNote);
          if (Array.isArray(saved.serviceIds)) {
            setServiceSelections(
              saved.serviceIds.filter((id): id is string => typeof id === 'string'),
            );
          }
          if (typeof saved.applyVatFree === 'boolean') setApplyVatFree(saved.applyVatFree);
          if (typeof saved.useRewardCredit === 'boolean') {
            setUseRewardCredit(saved.useRewardCredit);
          }
        }
      } catch {
        // Storage unavailable — start clean
      }
      setOptionsLoaded(true);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [persistOptions, stay.slug]);

  useEffect(() => {
    if (!persistOptions || !optionsLoaded) return;
    try {
      window.sessionStorage.setItem(
        bookingOptionsKey(stay.slug),
        JSON.stringify({
          promo: appliedPromo,
          guestNote,
          serviceIds: serviceSelections,
          applyVatFree,
          useRewardCredit,
        }),
      );
    } catch {
      // Best effort
    }
  }, [
    persistOptions,
    optionsLoaded,
    stay.slug,
    appliedPromo,
    guestNote,
    serviceSelections,
    applyVatFree,
    useRewardCredit,
  ]);

  // The stay page restores the last selection after a login round-trip.
  const draftKey = bookingDraftKey(stay.slug);
  useEffect(() => {
    if (!restoreDraft) return;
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
      } catch {
        // Ignore malformed drafts
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [draftKey, restoreDraft, stay.rooms]);

  const selectedRoom = stay.rooms.find((r) => r.id === roomId) ?? defaultRoom;
  const selectedPkg = selectedRoom?.packages[0] ?? defaultPkg;

  // Effective minimum = strictest of platform setting × listing default.
  const minNights = useMemo(
    () =>
      resolveEffectiveMinNights({
        platformMinNights: platformConfig.defaultMinNights,
        stayMinNights: stay.defaultMinNights,
      }),
    [platformConfig.defaultMinNights, stay.defaultMinNights],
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
      livingCosts: stay.livingCosts,
      nights: totalNights,
      guests: guestsCount,
      ...(quote
        ? { payment: { onlineVnd: quote.feeOnlineVnd, atCheckinVnd: quote.payAtCheckinVnd } }
        : {}),
    }),
    [stay, minNights, quote, totalNights, guestsCount],
  );

  // P8 — every mandatory figure the guest can know before booking.
  const costSummary = useMemo(
    () =>
      computeLivingCostSummary(
        stay.livingCosts,
        { nights: totalNights, guests: guestsCount },
        locale,
      ),
    [stay.livingCosts, totalNights, guestsCount, locale],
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

  const selection: CheckoutSelection = {
    roomId: selectedRoom?.id ?? null,
    checkIn,
    baseTier,
    extraNights: effectiveExtraNights,
    guestsCount,
  };

  const options: BookingOptionState = {
    promoCode: appliedPromo?.code ?? '',
    guestNote,
    serviceIds: serviceSelections,
    applyVatFree,
    useRewardCredit,
  };

  const applyPromo = useCallback(async () => {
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
        setPromoError(json.error?.message ?? '');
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
      setPromoError(isVi ? 'Không thể kiểm tra mã lúc này.' : 'Could not validate promo code.');
    } finally {
      setPromoLoading(false);
    }
  }, [promoInput, selectedRoom, selectedPkg, stay.id, checkIn, totalNights, applyVatFree, useRewardCredit, isVi]);

  const removePromo = useCallback(() => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError('');
  }, []);

  const saveDraft = useCallback(() => {
    try {
      window.sessionStorage.setItem(
        bookingDraftKey(stay.slug),
        JSON.stringify({
          roomId,
          checkIn,
          baseTier,
          extraNights: effectiveExtraNights,
          guestsCount,
        }),
      );
    } catch {
      // Storage unavailable — best effort
    }
  }, [stay.slug, roomId, checkIn, baseTier, effectiveExtraNights, guestsCount]);

  return {
    stay,
    // selection + setters
    roomId,
    setRoomId,
    checkIn,
    setCheckIn,
    baseTier,
    setBaseTier,
    extraNights,
    setExtraNights,
    guestsCount,
    setGuestsCount,
    applyVatFree,
    setApplyVatFree,
    useRewardCredit,
    setUseRewardCredit,
    selectedRoom,
    selectedPkg,
    selection,
    options,
    // derived pricing
    minNights,
    extraNightsFloor,
    effectiveExtraNights,
    totalNights,
    checkOut,
    quote,
    costSummary,
    predeterminedTotalVnd,
    dueAtCheckinTotalVnd,
    prepareAtCheckinVnd,
    checkoutPolicy,
    premiumRewardPct,
    // checkout options
    promoInput,
    setPromoInput,
    promoLoading,
    appliedPromo,
    effectivePromoError,
    applyPromo,
    removePromo,
    guestNote,
    setGuestNote,
    availableServices,
    serviceSelections,
    setServiceSelections,
    optionsLoaded,
    // helpers
    saveDraft,
    locale,
    isVi,
    formatMoney,
  };
}

export type BookingSelectionController = ReturnType<typeof useBookingSelection>;

export const BOOKING_POLICY_MIN_NIGHTS = POLICY_MIN_NIGHTS;
