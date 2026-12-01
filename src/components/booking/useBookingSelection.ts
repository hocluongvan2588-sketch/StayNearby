'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SessionUser } from '@/lib/auth/session';
import {
  READINESS_HORIZON_DAYS,
  canHostStay,
  freeRunNights,
  propertyTypeMinNights,
} from '@/lib/availability-window';
import {
  DEFAULT_STAY_PACKAGE_TIER,
  POLICY_MIN_NIGHTS,
  resolveEffectiveMinNights,
  type StayPackageTier,
} from '@/lib/business-rules';
import type { CheckoutSelection } from '@/lib/checkout-selection';
import { clampParty, partyGuestsCount, type PartyComposition } from '@/lib/party';
import { addDaysIso, enumerateStayNights, getTodayIsoVietnam } from '@/lib/dates';
import { formatStayDateLabel } from '@/lib/i18n';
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
  /**
   * Reward credit is a *payment-step* decision — its only control is the tick
   * in checkout's Offers section. The stay page must not spend the member's
   * balance before they reach that step, or its headline silently reads 0 ₫
   * with no visible cause. With this off, the widget quotes the true deposit
   * and merely points at the credit; checkout keeps the single control.
   */
  applyRewardCreditByDefault?: boolean;
}

export function useBookingSelection({
  stay,
  user,
  initial,
  restoreDraft = false,
  persistOptions = false,
  applyRewardCreditByDefault = true,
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
  // What the guest asked for. The date the rest of the hook works with is
  // derived from it (see `checkIn` below), so an unusable request can never
  // leak into pricing, the policy snapshot or the booking payload.
  const [checkInRequested, setCheckInRequested] = useState(() => {
    const requested = initial?.checkIn;
    return requested && requested >= getTodayIsoVietnam() ? requested : fallbackCheckIn;
  });
  // Opens on the week tier (see DEFAULT_STAY_PACKAGE_TIER). A stay whose own
  // minimum is longer stays honest: `extraNightsFloor` below lifts the total to
  // that minimum and the field prints it.
  const [baseTier, setBaseTier] = useState<StayPackageTier>(
    initial?.baseTier ?? DEFAULT_STAY_PACKAGE_TIER,
  );
  const [extraNights, setExtraNights] = useState(() =>
    Math.min(60, Math.max(0, initial?.extraNights ?? 0)),
  );
  // Who is coming (Airbnb's panel): adults and children occupy beds, infants do
  // not, and pets are only offered where the stay allows them. Stored raw and
  // clamped by derivation below, exactly like the check-in date — a room switch
  // or a hand-edited URL heals here instead of in an effect.
  const [party, setParty] = useState<PartyComposition>(() => {
    const wanted = stay.rooms.find((r) => r.id === initial?.roomId) ?? defaultRoom;
    const children = Math.max(0, initial?.childrenCount ?? 0);
    return clampParty(
      {
        adultsCount: Math.max(1, (initial?.guestsCount ?? 1) - children),
        childrenCount: children,
        infantsCount: initial?.infantsCount ?? 0,
        petsCount: initial?.petsCount ?? 0,
      },
      { maxGuests: wanted?.maxGuests ?? 1, petsAllowed: Boolean(stay.petFriendly) }
    );
  });

  const [applyVatFree, setApplyVatFree] = useState(
    Boolean(user?.membershipTier === 'premium' && user?.vatTaxId),
  );
  const [useRewardCredit, setUseRewardCredit] = useState(
    Boolean(applyRewardCreditByDefault && (user?.rewardCreditVnd ?? 0) > 0),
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
          childrenCount?: number;
          infantsCount?: number;
          petsCount?: number;
        };
        if (draft.roomId && stay.rooms.some((r) => r.id === draft.roomId)) {
          setRoomId(draft.roomId);
        }
        if (draft.checkIn && draft.checkIn >= getTodayIsoVietnam()) {
          // Raw on purpose: the derivation below snaps it when the restored
          // date no longer has a bookable window behind it.
          setCheckInRequested(draft.checkIn);
        }
        if ([7, 14, 21, 30].includes(draft.baseTier ?? 0)) {
          setBaseTier(draft.baseTier as StayPackageTier);
        }
        if (typeof draft.extraNights === 'number' && draft.extraNights >= 0) {
          setExtraNights(draft.extraNights);
        }
        if (typeof draft.guestsCount === 'number' && draft.guestsCount >= 1) {
          const children = Math.max(0, draft.childrenCount ?? 0);
          setParty({
            adultsCount: Math.max(1, draft.guestsCount - children),
            childrenCount: children,
            infantsCount: Math.max(0, draft.infantsCount ?? 0),
            petsCount: Math.max(0, draft.petsCount ?? 0),
          });
        }
      } catch {
        // Ignore malformed drafts
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [draftKey, restoreDraft, stay.rooms]);

  const selectedRoom = stay.rooms.find((r) => r.id === roomId) ?? defaultRoom;
  const selectedPkg = selectedRoom?.packages[0] ?? defaultPkg;

  /** Beds this room has, and whether the stay takes pets at all. */
  const maxGuests = Math.max(1, selectedRoom?.maxGuests ?? 1);
  const petsAllowed = Boolean(stay.petFriendly);
  const effectiveParty = useMemo(
    () => clampParty(party, { maxGuests, petsAllowed }),
    [party, maxGuests, petsAllowed]
  );
  /** The capacity number everything downstream already speaks. */
  const guestsCount = Math.min(maxGuests, Math.max(1, partyGuestsCount(effectiveParty)));

  const setAdultsCount = useCallback((value: number) => {
    setParty((prev) => ({ ...prev, adultsCount: Math.round(value) }));
  }, []);
  const setChildrenCount = useCallback((value: number) => {
    setParty((prev) => ({ ...prev, childrenCount: Math.max(0, Math.round(value)) }));
  }, []);
  const setInfantsCount = useCallback((value: number) => {
    setParty((prev) => ({ ...prev, infantsCount: Math.max(0, Math.round(value)) }));
  }, []);
  const setPetsCount = useCallback((value: number) => {
    setParty((prev) => ({ ...prev, petsCount: Math.max(0, Math.round(value)) }));
  }, []);
  /** The head count the old one-field picker set: adults absorb the difference. */
  const setGuestsCount = useCallback((value: number) => {
    setParty((prev) => ({
      ...prev,
      adultsCount: Math.max(1, Math.round(value) - prev.childrenCount),
    }));
  }, []);

  // Effective minimum = strictest of platform setting × listing default ×
  // property-type floor — the same rule the catalogue card measures with.
  const minNights = useMemo(
    () =>
      Math.max(
        propertyTypeMinNights(stay.propertyType),
        resolveEffectiveMinNights({
          platformMinNights: platformConfig.defaultMinNights,
          stayMinNights: stay.defaultMinNights,
        }),
      ),
    [platformConfig.defaultMinNights, stay.defaultMinNights, stay.propertyType],
  );

  // --- Bookable check-in dates ------------------------------------------------
  // The server already loaded this room's blocked nights for the next
  // READINESS_HORIZON_DAYS days, so the picker judges dates with the very same
  // helpers as the card. A gap shorter than the minimum is a leftover between
  // bookings: it is never offered, and picking one lands the guest on the
  // nearest date that can host a full stay.
  const horizonEndIso = useMemo(
    () => addDaysIso(getTodayIsoVietnam(), READINESS_HORIZON_DAYS),
    []
  );
  const blockedNights = useMemo(
    () => new Set(selectedRoom?.unavailableDates ?? []),
    [selectedRoom]
  );

  /** Selectable only when a full minimum stay fits behind this check-in. */
  const isValidCheckIn = useCallback(
    (dateIso: string): boolean => {
      if (!dateIso || dateIso < getTodayIsoVietnam()) return false;
      return canHostStay({ fromIso: dateIso, horizonEndIso, nights: minNights, blockedNights });
    },
    [blockedNights, horizonEndIso, minNights]
  );

  /** Soonest check-in at or after `fromIso` that can host `nights` nights. */
  const nextValidCheckIn = useCallback(
    (fromIso: string, nights: number): string | null => {
      const todayIso = getTodayIsoVietnam();
      let cursor = fromIso < todayIso ? todayIso : fromIso;
      while (cursor < horizonEndIso) {
        if (canHostStay({ fromIso: cursor, horizonEndIso, nights, blockedNights })) return cursor;
        cursor = addDaysIso(cursor, 1);
      }
      return null;
    },
    [blockedNights, horizonEndIso]
  );

  // Derived, never stored: whatever was requested, the selection the rest of the
  // hook sees is a date the calendar can honour. A restored draft, a room switch
  // or a lock that landed after render all heal here without an effect, and the
  // request survives so a room where it does work keeps it.
  const snappedCheckIn = useMemo(() => {
    if (!checkInRequested || isValidCheckIn(checkInRequested)) return null;
    return nextValidCheckIn(checkInRequested, minNights);
  }, [checkInRequested, isValidCheckIn, minNights, nextValidCheckIn]);

  const checkIn = snappedCheckIn ?? checkInRequested;

  /** Why the date moved — or why nothing is bookable — in the guest's language. */
  const dateNotice = useMemo(() => {
    if (!checkInRequested || isValidCheckIn(checkInRequested)) return null;
    if (snappedCheckIn) {
      return isVi
        ? `Khoảng trống sau ngày bạn chọn ngắn hơn ${minNights} đêm tối thiểu, nên lịch đã chuyển sang ngày gần nhất đặt được trọn kỳ: ${formatStayDateLabel(snappedCheckIn, locale)}.`
        : `That date only has a gap shorter than the ${minNights}-night minimum, so the calendar moved to the nearest date that can host a full stay: ${formatStayDateLabel(snappedCheckIn, locale)}.`;
    }
    return isVi
      ? `Phòng này không còn chuỗi trống liền mạch nào đủ ${minNights} đêm trong ${READINESS_HORIZON_DAYS} ngày tới.`
      : `This room has no contiguous ${minNights}-night window left in the next ${READINESS_HORIZON_DAYS} days.`;
  }, [checkInRequested, isVi, isValidCheckIn, locale, minNights, snappedCheckIn]);

  /** The setter the UI calls — an unusable date is snapped by the derivation. */
  const setCheckIn = useCallback((value: string) => {
    if (value) setCheckInRequested(value);
  }, []);

  const extraNightsFloor = Math.max(0, minNights - baseTier);
  const effectiveExtraNights = Math.max(extraNights, extraNightsFloor);
  const totalNights = baseTier + effectiveExtraNights;
  const checkOut = addDaysIso(checkIn, totalNights);

  /** Free nights still contiguous behind the chosen check-in. */
  const freeNightsFromCheckIn = useMemo(
    () => freeRunNights({ fromIso: checkIn, horizonEndIso, blockedNights }),
    [blockedNights, checkIn, horizonEndIso]
  );

  /**
   * Soonest date that fits the length the guest actually selected — the minimum
   * rule above keeps short gaps unselectable, this covers a longer stay that
   * does not fit behind the current check-in. Null when it already fits.
   */
  const suggestedCheckIn = useMemo(() => {
    if (canHostStay({ fromIso: checkIn, horizonEndIso, nights: totalNights, blockedNights })) {
      return null;
    }
    return nextValidCheckIn(checkIn, totalNights);
  }, [blockedNights, checkIn, horizonEndIso, nextValidCheckIn, totalNights]);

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
      // The policy the guest reads must price the pet fee against the pets they
      // declared, exactly like the snapshot the server freezes on the booking.
      party: effectiveParty,
      ...(quote
        ? { payment: { onlineVnd: quote.feeOnlineVnd, atCheckinVnd: quote.payAtCheckinVnd } }
        : {}),
    }),
    [stay, minNights, quote, totalNights, guestsCount, effectiveParty],
  );

  // P8 — every mandatory figure the guest can know before booking.
  const costSummary = useMemo(
    () =>
      computeLivingCostSummary(
        stay.livingCosts,
        { nights: totalNights, guests: guestsCount, pets: effectiveParty.petsCount },
        locale,
      ),
    [stay.livingCosts, totalNights, guestsCount, effectiveParty.petsCount, locale],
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
    ...effectiveParty,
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
          childrenCount: effectiveParty.childrenCount,
          infantsCount: effectiveParty.infantsCount,
          petsCount: effectiveParty.petsCount,
        }),
      );
    } catch {
      // Storage unavailable — best effort
    }
  }, [stay.slug, roomId, checkIn, baseTier, effectiveExtraNights, guestsCount, effectiveParty]);

  return {
    stay,
    // selection + setters
    roomId,
    setRoomId,
    checkIn,
    setCheckIn,
    isValidCheckIn,
    dateNotice,
    suggestedCheckIn,
    freeNightsFromCheckIn,
    baseTier,
    setBaseTier,
    extraNights,
    setExtraNights,
    guestsCount,
    setGuestsCount,
    // who is coming
    adultsCount: effectiveParty.adultsCount,
    childrenCount: effectiveParty.childrenCount,
    infantsCount: effectiveParty.infantsCount,
    petsCount: effectiveParty.petsCount,
    setAdultsCount,
    setChildrenCount,
    setInfantsCount,
    setPetsCount,
    maxGuests,
    petsAllowed,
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
