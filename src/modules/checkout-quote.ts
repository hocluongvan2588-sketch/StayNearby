import type { SessionUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { priceStayBooking, type CreateBookingInput } from '@/modules/bookings';
import {
  normalizeSelection,
  selectionMatches,
  signQuoteToken,
  type QuoteSelection,
  type QuoteTokenPayload,
} from '@/lib/quote-token';

/**
 * P9A — checkout quote issuing/verification (server-side, signed, expiring).
 *
 * Both the review step (`POST /api/bookings/quote`) and the confirm step
 * (`POST /api/bookings`) go through here, so the price the guest ticks is
 * always produced by the server and travels back signed.
 */

export interface IssuedQuote {
  quote: Awaited<ReturnType<typeof priceStayBooking>>['quote'];
  quoteToken: string;
  expiresAt: string;
  fingerprint: string;
  policy: {
    livingCosts: unknown;
    deposit: unknown;
    houseRules: unknown;
    cancellationPolicy: string;
    checkinFrom: string;
    checkoutBefore: string;
    minNights: number;
    nights: number;
    guests: number;
    /** Who is coming, when the guest declared it. */
    party?: {
      adultsCount: number;
      childrenCount: number;
      infantsCount: number;
      petsCount: number;
    };
  };
  selection: QuoteSelection;
}

export function selectionFromInput(input: CreateBookingInput): QuoteSelection {
  return normalizeSelection({
    stayId: input.stayId,
    roomId: input.roomId,
    packageId: input.packageId,
    checkIn: input.checkIn,
    nights: input.nights,
    guestsCount: input.guestsCount,
    childrenCount: input.childrenCount ?? 0,
    infantsCount: input.infantsCount ?? 0,
    petsCount: input.petsCount ?? 0,
    promoCode: input.promotionCode ?? null,
    useRewardCredit: Boolean(input.useRewardCredit),
    applyVatFree: Boolean(input.applyVatFree),
    extras: (input.extrasSelection ?? []).map((item) => item.serviceId),
  });
}

export async function issueQuote(user: SessionUser, input: CreateBookingInput): Promise<IssuedQuote> {
  const ctx = await priceStayBooking(user, input);
  const selection = selectionFromInput(input);
  const { token, expiresAt } = signQuoteToken({
    uid: user.id,
    selection,
    fingerprint: ctx.fingerprint,
    totalVnd: ctx.quote.totalStayVnd,
    onlineVnd: ctx.quote.feeOnlineVnd,
    atCheckinVnd: ctx.quote.payAtCheckinVnd,
  });

  return {
    quote: ctx.quote,
    quoteToken: token,
    expiresAt,
    fingerprint: ctx.fingerprint,
    policy: {
      livingCosts: ctx.policySnapshot.livingCosts ?? null,
      deposit: ctx.policySnapshot.livingCosts?.deposit ?? null,
      houseRules: ctx.policySnapshot.houseRules,
      cancellationPolicy: ctx.policySnapshot.cancellationPolicy,
      checkinFrom: ctx.policySnapshot.checkinFrom,
      checkoutBefore: ctx.policySnapshot.checkoutBefore,
      minNights: ctx.policySnapshot.minNights,
      nights: ctx.policySnapshot.nights ?? input.nights,
      guests: ctx.policySnapshot.guests ?? input.guestsCount,
      ...(ctx.policySnapshot.party ? { party: ctx.policySnapshot.party } : {}),
    },
    selection,
  };
}


/**
 * The three checks `POST /api/bookings` must pass before anything is written.
 * Pulled out of the route so each refusal is unit-testable.
 */
export function assertQuoteUsable(params: {
  payload: QuoteTokenPayload | null;
  user: SessionUser;
  input: CreateBookingInput;
  freshFingerprint: string;
}): void {
  const { payload, user, input, freshFingerprint } = params;
  if (!payload || payload.uid !== user.id) {
    throw new AppError(
      'QUOTE_CHANGED',
      'Your price review expired. Please review the price and confirm again.',
      409,
    );
  }
  if (!selectionMatches(payload.selection, selectionFromInput(input))) {
    throw new AppError(
      'QUOTE_CHANGED',
      'Your booking selection changed since it was priced. Please review it again.',
      409,
    );
  }
  if (payload.fingerprint !== freshFingerprint) {
    throw new AppError(
      'QUOTE_CHANGED',
      'The price or terms changed while you were reviewing them.',
      409,
    );
  }
}
