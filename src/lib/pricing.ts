import { AppError } from './errors';
import { MAX_NIGHTS, MIN_NIGHTS_TECHNICAL, STAY_PACKAGE_TIERS } from './business-rules';

export type PackageDuration = 7 | 14 | 21 | 30;

export interface PackagePricingInput {
  wholesale7Vnd: number;
  wholesale14Vnd: number;
  wholesale21Vnd: number;
  wholesale30Vnd: number;
  compare30Vnd?: number | null;
  extraNightVnd: number;
}

export interface PromotionAdjustmentInput {
  code: string;
  discountType: 'percent' | 'fixed_vnd';
  discountValue: number;
  fundingSource: 'vietnomad' | 'host' | 'shared';
}

export interface QuoteBreakdown {
  nights: number;
  baseTier: PackageDuration;
  extraNights: number;
  businessModel: 'booking_flow';
  wholesaleTotalVnd: number;
  baseBookingFeeVnd: number;
  serviceFeeVnd: number;
  vatDiscountVnd: number;
  rewardCreditUsedVnd: number;
  promotionCode: string | null;
  promotionFundingSource: 'vietnomad' | 'host' | 'shared' | null;
  promotionDiscountVnd: number;
  promoFeeDiscountVnd: number;
  promoHostDiscountVnd: number;
  feeOnlineVnd: number;
  payAtCheckinVnd: number;
  totalStayVnd: number;
  guestTotalVnd: number;
  perNightDisplayVnd: number;
  weeklySavingsPct: number;
  rewardCreditEarnedVnd: number;
  appliedServiceFeeRate: number;
  appliedVatDiscountRate: number;
  appliedPremiumRewardRate: number;
}

export function calculateWholesaleForNights(
  pkg: PackagePricingInput,
  nights: number
): { baseTier: PackageDuration; extraNights: number; wholesaleTotalVnd: number } {
  // Technical bounds only (1–180 nights). Policy minimums (platform/stay/locks)
  // are enforced by business rules at booking time — see resolveEffectiveMinNights.
  if (!Number.isInteger(nights) || nights < MIN_NIGHTS_TECHNICAL || nights > MAX_NIGHTS) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Stay must be between ${MIN_NIGHTS_TECHNICAL} and ${MAX_NIGHTS} nights.`
    );
  }

  // Sub-week stays (below the first package tier): pro-rate the 7-night package.
  if (nights < STAY_PACKAGE_TIERS[0]) {
    return {
      baseTier: STAY_PACKAGE_TIERS[0],
      extraNights: 0,
      wholesaleTotalVnd: Math.round((pkg.wholesale7Vnd * nights) / STAY_PACKAGE_TIERS[0]),
    };
  }

  let baseTier: PackageDuration = 7;
  let baseTotal = pkg.wholesale7Vnd;

  if (nights >= 30) {
    baseTier = 30;
    baseTotal = pkg.wholesale30Vnd;
  } else if (nights >= 21) {
    baseTier = 21;
    baseTotal = pkg.wholesale21Vnd;
  } else if (nights >= 14) {
    baseTier = 14;
    baseTotal = pkg.wholesale14Vnd;
  }

  const extraNights = nights - baseTier;
  const wholesaleTotalVnd = baseTotal + extraNights * pkg.extraNightVnd;

  return { baseTier, extraNights, wholesaleTotalVnd };
}

export function calculateStayQuote(params: {
  pkg: PackagePricingInput;
  nights: number;
  businessModel?: 'booking_flow';
  isPremiumMember?: boolean;
  applyVatFree?: boolean;
  vatTaxId?: string | null;
  availableRewardCreditVnd?: number;
  useRewardCredit?: boolean;
  nightOverridesVnd?: Array<number | null>;
  serviceFeeRate?: number;
  vatDiscountRate?: number;
  premiumRewardRate?: number;
  promotion?: PromotionAdjustmentInput | null;
}): QuoteBreakdown {
  const feeRate =
    typeof params.serviceFeeRate === 'number' && params.serviceFeeRate >= 0
      ? params.serviceFeeRate
      : 0.12;
  const vatRate =
    typeof params.vatDiscountRate === 'number' && params.vatDiscountRate >= 0
      ? params.vatDiscountRate
      : 0.05;
  const rewardRate =
    typeof params.premiumRewardRate === 'number' && params.premiumRewardRate >= 0
      ? params.premiumRewardRate
      : 0.04;

  const {
    baseTier,
    extraNights,
    wholesaleTotalVnd: baseWholesaleTotalVnd,
  } = calculateWholesaleForNights(params.pkg, params.nights);

  const overrides = params.nightOverridesVnd ?? [];
  const hasAnyOverride = overrides.some(
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const wholesaleTotalVnd = hasAnyOverride
    ? Math.round(
        Array.from({ length: params.nights }, (_, idx) => {
          const custom = overrides[idx];
          if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) {
            return custom;
          }
          return baseWholesaleTotalVnd / params.nights;
        }).reduce((sum, n) => sum + n, 0)
      )
    : baseWholesaleTotalVnd;

  // Unified BookingFlow (P_host + configurable serviceFeeRate):
  const baseBookingFeeVnd = Math.round(wholesaleTotalVnd * feeRate);

  const eligibleVatFree =
    Boolean(params.isPremiumMember) &&
    Boolean(params.applyVatFree) &&
    Boolean(params.vatTaxId?.trim());

  // Eligible Premium Business Nomads receive VAT discount off the online booking fee
  const vatDiscountVnd = eligibleVatFree ? Math.round(wholesaleTotalVnd * vatRate) : 0;
  const feeAfterVat = Math.max(0, baseBookingFeeVnd - vatDiscountVnd);

  // Promotion adjustment strictly respects funding source so Host payout is never wrongly deducted
  let promoFeeDiscountVnd = 0;
  let promoHostDiscountVnd = 0;
  let promotionDiscountVnd = 0;
  let promotionCode: string | null = null;
  let promotionFundingSource: 'vietnomad' | 'host' | 'shared' | null = null;

  if (params.promotion && params.promotion.discountValue > 0) {
    promotionCode = params.promotion.code.trim().toUpperCase();
    promotionFundingSource = params.promotion.fundingSource;
    const val = params.promotion.discountValue;

    if (promotionFundingSource === 'vietnomad') {
      promoFeeDiscountVnd =
        params.promotion.discountType === 'percent'
          ? Math.min(feeAfterVat, Math.round(feeAfterVat * (val / 100)))
          : Math.min(feeAfterVat, Math.round(val));
    } else if (promotionFundingSource === 'host') {
      promoHostDiscountVnd =
        params.promotion.discountType === 'percent'
          ? Math.min(wholesaleTotalVnd, Math.round(wholesaleTotalVnd * (val / 100)))
          : Math.min(wholesaleTotalVnd, Math.round(val));
    } else {
      const combinedCap = feeAfterVat + wholesaleTotalVnd;
      const targetTotal =
        params.promotion.discountType === 'percent'
          ? Math.min(combinedCap, Math.round(combinedCap * (val / 100)))
          : Math.min(combinedCap, Math.round(val));
      const half = Math.round(targetTotal / 2);
      promoFeeDiscountVnd = Math.min(feeAfterVat, half);
      promoHostDiscountVnd = Math.min(wholesaleTotalVnd, targetTotal - promoFeeDiscountVnd);
    }
    promotionDiscountVnd = promoFeeDiscountVnd + promoHostDiscountVnd;
  }

  const serviceFeeVnd = Math.max(0, feeAfterVat - promoFeeDiscountVnd);

  // Reward credit applies directly against the remaining online booking fee
  const rewardCreditUsedVnd =
    params.useRewardCredit && (params.availableRewardCreditVnd ?? 0) > 0
      ? Math.min(serviceFeeVnd, Math.round(params.availableRewardCreditVnd ?? 0))
      : 0;

  const feeOnlineVnd = Math.max(0, serviceFeeVnd - rewardCreditUsedVnd);
  const payAtCheckinVnd = Math.max(0, wholesaleTotalVnd - promoHostDiscountVnd);
  const totalStayVnd = payAtCheckinVnd + feeOnlineVnd;
  const guestTotalVnd = totalStayVnd;
  const perNightDisplayVnd = Math.round((payAtCheckinVnd + serviceFeeVnd) / params.nights);

  // Compute monthly vs weekly per-night saving percentage ("Stay longer, pay less")
  const weekNight = params.pkg.wholesale7Vnd / 7;
  const monthNight = params.pkg.wholesale30Vnd / 30;
  const weeklySavingsPct =
    weekNight > 0 ? Math.max(0, Math.round(((weekNight - monthNight) / weekNight) * 100)) : 0;

  // Premium members earn reward credit calculated against the all-inclusive booking value
  const rewardCreditEarnedVnd = params.isPremiumMember
    ? Math.round(totalStayVnd * rewardRate)
    : 0;

  return {
    nights: params.nights,
    baseTier,
    extraNights,
    businessModel: 'booking_flow',
    wholesaleTotalVnd,
    baseBookingFeeVnd,
    serviceFeeVnd,
    vatDiscountVnd,
    rewardCreditUsedVnd,
    promotionCode,
    promotionFundingSource,
    promotionDiscountVnd,
    promoFeeDiscountVnd,
    promoHostDiscountVnd,
    feeOnlineVnd,
    payAtCheckinVnd,
    totalStayVnd,
    guestTotalVnd,
    perNightDisplayVnd,
    weeklySavingsPct,
    rewardCreditEarnedVnd,
    appliedServiceFeeRate: feeRate,
    appliedVatDiscountRate: vatRate,
    appliedPremiumRewardRate: rewardRate,
  };
}

export function calculateCancellationOutcome(params: {
  policy: 'flexible' | 'moderate' | 'strict';
  guestTotalVnd: number;
  paidOnlineVnd?: number;
  /**
   * Reward credit the guest burned on this booking's online fee. It is part of
   * what they paid, so a window that gives the online payment back has to give
   * this back too — otherwise "full refund" is only true for the cash half.
   */
  rewardCreditUsedVnd?: number;
  nights: number;
  checkInIso: string;
  bookedAt: Date;
  now?: Date;
}): {
  tier: 'cooling_off' | 'adequate_notice' | 'restricted';
  /** Cash that goes back through the payment provider. */
  refundAmountVnd: number;
  /** New reward credit granted in place of cash (adequate notice). */
  creditIssuedVnd: number;
  /** Reward credit the guest spent on this fee that returns to their wallet. */
  creditRestoredVnd: number;
} {
  const refundableBase =
    typeof params.paidOnlineVnd === 'number' && params.paidOnlineVnd >= 0
      ? params.paidOnlineVnd
      : params.guestTotalVnd;
  const creditUsed = Math.max(0, Math.round(params.rewardCreditUsedVnd ?? 0));
  const now = params.now ?? new Date();
  const hoursSinceBooking = (now.getTime() - params.bookedAt.getTime()) / (1000 * 60 * 60);

  if (hoursSinceBooking <= 48 && params.policy !== 'strict') {
    return {
      tier: 'cooling_off',
      refundAmountVnd: refundableBase,
      creditIssuedVnd: 0,
      creditRestoredVnd: creditUsed,
    };
  }

  const checkInMs = Date.parse(`${params.checkInIso}T14:00:00+07:00`);
  const hoursBeforeCheckIn = (checkInMs - now.getTime()) / (1000 * 60 * 60);

  const requiredNoticeHours =
    params.policy === 'flexible'
      ? 48
      : params.policy === 'moderate'
        ? params.nights * 24
        : Number.POSITIVE_INFINITY;

  if (hoursBeforeCheckIn >= requiredNoticeHours) {
    return {
      tier: 'adequate_notice',
      refundAmountVnd: 0,
      creditIssuedVnd: refundableBase,
      creditRestoredVnd: creditUsed,
    };
  }

  // Restricted window: the online fee is forfeit, so the reward credit that paid
  // it is forfeit with it — the guest is treated the same whichever they used.
  return {
    tier: 'restricted',
    refundAmountVnd: 0,
    creditIssuedVnd: 0,
    creditRestoredVnd: 0,
  };
}
