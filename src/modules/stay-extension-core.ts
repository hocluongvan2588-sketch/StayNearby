/**
 * Stay Extension — pure domain rules (P5B).
 *
 * No database access here so the quote maths and the state machine can be unit
 * tested directly. The service layer (`stay-extensions.ts`) owns persistence,
 * inventory locks and notifications.
 *
 * Policy (product requirements, P5B §2):
 * - New bookings still require 7+ nights. Extensions are allowed from 1 night.
 * - The platform fee (12% by default, from Platform Settings) applies ONLY to the
 *   incremental rent of the extension nights — the original booking is never
 *   re-priced and never re-fee'd.
 * - The guest pays only that platform fee online. The incremental rent is paid
 *   directly to the host at the property, like the rest of the stay.
 * - Nothing is charged automatically: the guest confirms the final price and then
 *   pays. No auto-extend, no auto-charge.
 */

import { MAX_NIGHTS } from '@/lib/business-rules';

export type StayExtensionStatus =
  | 'pending_host'
  | 'awaiting_payment'
  | 'confirmed'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export const STAY_EXTENSION_STATUSES: StayExtensionStatus[] = [
  'pending_host',
  'awaiting_payment',
  'confirmed',
  'rejected',
  'cancelled',
  'expired',
];

/** Statuses that still occupy (or may occupy) the room. */
export const ACTIVE_EXTENSION_STATUSES: StayExtensionStatus[] = ['pending_host', 'awaiting_payment'];

/** Minimum extension length. New bookings keep their own 7-night minimum. */
export const EXTENSION_MIN_NIGHTS = 1;

/** How long the host has to decide before the request expires. */
export const EXTENSION_HOST_RESPONSE_HOURS = 48;

/** How long the room is held for the guest while they pay the platform fee. */
export const EXTENSION_HOLD_HOURS = 24;

/** Hard cap on total stay length after the extension (same as a new booking). */
export const EXTENSION_MAX_TOTAL_NIGHTS = MAX_NIGHTS;

export function isActiveExtensionStatus(status: string): boolean {
  return (ACTIVE_EXTENSION_STATUSES as string[]).includes(status);
}

export function isStayExtensionStatus(value: unknown): value is StayExtensionStatus {
  return typeof value === 'string' && (STAY_EXTENSION_STATUSES as string[]).includes(value);
}

/** Why an extension request stopped. Surfaced to guest/host/admin copy. */
export type ExtensionCloseReason =
  | 'host_rejected'
  | 'no_availability'
  | 'guest_cancelled'
  | 'host_unresponsive'
  | 'hold_expired'
  | 'booking_changed'
  | 'admin_cancelled';

export interface ExtensionQuoteInput {
  /** Nightly rent for each extension night, in VND (holiday overrides already applied). */
  nightlyRatesVnd: number[];
  /** Platform fee rate applied to the incremental rent only (0.12 default). */
  feeRate: number;
  /** Nights already booked, used for the total-stay cap. */
  existingNights: number;
}

export interface ExtensionQuote {
  nights: number;
  rentVnd: number;
  feeVnd: number;
  /** Guest-visible total = rent + fee. */
  totalVnd: number;
  /** Rent per night (average when nights have different rates). */
  nightlyRateVnd: number;
  /** Rent due directly to the host at the property. */
  rentDueToHostVnd: number;
  /** Amount the guest pays online now (the platform fee). */
  feeDueOnlineVnd: number;
  totalNightsAfter: number;
  appliedFeeRate: number;
}

/**
 * Compute the price of an extension. Rounds per line, then the fee, so the
 * arithmetic is reproducible in the UI, in the DB row and in tests.
 */
export function computeExtensionQuote(input: ExtensionQuoteInput): ExtensionQuote {
  const nights = input.nightlyRatesVnd.length;
  if (nights < EXTENSION_MIN_NIGHTS) {
    throw new Error(`An extension needs at least ${EXTENSION_MIN_NIGHTS} night.`);
  }
  if (!nightlyRatesVndAreValid(input.nightlyRatesVnd)) {
    throw new Error('Nightly rates must be positive integers.');
  }
  const feeRate = Number.isFinite(input.feeRate) && input.feeRate >= 0 ? input.feeRate : 0.12;

  const rentVnd = input.nightlyRatesVnd.reduce((sum, rate) => sum + Math.round(rate), 0);
  const feeVnd = Math.max(0, Math.round(rentVnd * feeRate));
  const totalNightsAfter = input.existingNights + nights;

  return {
    nights,
    rentVnd,
    feeVnd,
    totalVnd: rentVnd + feeVnd,
    nightlyRateVnd: Math.round(rentVnd / nights),
    rentDueToHostVnd: rentVnd,
    feeDueOnlineVnd: feeVnd,
    totalNightsAfter,
    appliedFeeRate: feeRate,
  };
}

function nightlyRatesVndAreValid(rates: number[]): boolean {
  return rates.every((r) => Number.isFinite(r) && r > 0);
}

/** Allowed transitions of the extension state machine (P5B §4). */
export const EXTENSION_TRANSITIONS: Record<StayExtensionStatus, StayExtensionStatus[]> = {
  pending_host: ['awaiting_payment', 'rejected', 'cancelled', 'expired'],
  awaiting_payment: ['confirmed', 'cancelled', 'expired'],
  confirmed: [],
  rejected: [],
  cancelled: [],
  expired: [],
};

export function canTransitionExtension(from: StayExtensionStatus, to: StayExtensionStatus): boolean {
  return EXTENSION_TRANSITIONS[from].includes(to);
}

/** Booking stay states in which a guest may request / complete an extension. */
export const EXTENDABLE_STAY_STATUSES = ['upcoming', 'checked_in', 'in_house'] as const;

export function isStayExtendable(stayStatus: string): boolean {
  return (EXTENDABLE_STAY_STATUSES as readonly string[]).includes(stayStatus);
}
