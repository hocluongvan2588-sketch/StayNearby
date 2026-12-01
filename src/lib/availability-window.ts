import { POLICY_MIN_NIGHTS } from './business-rules';
import { addDaysIso } from './dates';

/**
 * Availability windows — the one definition of "can this stay still take a
 * guest?".
 *
 * A night is blocked when every unit of the room is gone
 * (`booked_units + blocked_units + held_units >= units_total`). A stay is
 * bookable only when one of its rooms that are still open for sale has a
 * CONTIGUOUS run of free nights at least as long as its effective minimum
 * stay. Shorter gaps are leftovers between bookings, not availability: they
 * must never be offered, never ranked as ready, and never selected in the
 * date picker.
 *
 * Pure and dependency-free on purpose: the catalogue (server) and the booking
 * selection hook (client) both measure with these functions, so a card can
 * never promise a window the picker refuses.
 */

/** How far ahead the catalogue proves a stay is bookable, in nights from today. */
export const READINESS_HORIZON_DAYS = 90;

/** "Ready now" = a full minimum stay can still START within this many days. */
export const READY_NOW_DAYS = 14;

/** Property type that is let by the month rather than by the week. */
export const COMMERCIAL_APARTMENT_PROPERTY_TYPE = 'commercial_apartment';
export const COMMERCIAL_APARTMENT_MIN_NIGHTS = 30;

/**
 * Minimum nights implied by the property type alone.
 *
 * NOTE: `commercial_apartment` is not in the `property_type` CHECK constraint
 * yet (supabase/migrations/0001_initial.sql:75 lists apartment, coliving,
 * boutique_hotel, villa, eco_lodge), so no live row matches it today and the
 * 30-night branch stays dormant until that type is added. Everything else
 * falls back to the platform policy floor.
 */
export function propertyTypeMinNights(propertyType: string | null | undefined): number {
  return propertyType === COMMERCIAL_APARTMENT_PROPERTY_TYPE
    ? COMMERCIAL_APARTMENT_MIN_NIGHTS
    : POLICY_MIN_NIGHTS;
}

/**
 * Contiguous free nights starting at `fromIso`.
 *
 * `openEnded` means the run reached the end of the loaded data: what happens
 * after the horizon is unknown, so a run that is shorter than required cannot
 * be judged — callers decide what to do with that.
 */
export function freeRunNights(params: {
  fromIso: string;
  /** Exclusive end of the loaded data window. */
  horizonEndIso: string;
  blockedNights: ReadonlySet<string>;
}): { nights: number; openEnded: boolean } {
  let nights = 0;
  let cursor = params.fromIso;
  while (cursor < params.horizonEndIso) {
    if (params.blockedNights.has(cursor)) break;
    nights += 1;
    cursor = addDaysIso(cursor, 1);
  }
  return { nights, openEnded: cursor >= params.horizonEndIso };
}

/** Can a stay of exactly `nights` nights start on `fromIso`? */
export function canHostStay(params: {
  fromIso: string;
  horizonEndIso: string;
  nights: number;
  blockedNights: ReadonlySet<string>;
}): boolean {
  const run = freeRunNights(params);
  return run.openEnded || run.nights >= params.nights;
}

/** ISO dates compare lexicographically, so "within N days" needs no parsing. */
export function isWithinDays(
  dateIso: string | null | undefined,
  todayIso: string,
  days: number = READY_NOW_DAYS
): boolean {
  if (!dateIso) return false;
  return dateIso <= addDaysIso(todayIso, days);
}

/**
 * Earliest check-in that can host `minNights` uninterrupted nights, scanning
 * `horizonDays` ahead of `todayIso` across every room still open for sale.
 *
 * A run must be provable INSIDE the loaded horizon: nights beyond it are
 * unknown, so a run that only reaches the horizon counts when it is already
 * long enough, and is skipped otherwise.
 */
export function findEarliestBookableDate(params: {
  todayIso: string;
  minNights: number;
  /** One blocked-night set per room that is still open for sale. */
  openRoomsBlockedNights: ReadonlyArray<ReadonlySet<string>>;
  horizonDays?: number;
}): string | null {
  const horizonDays = params.horizonDays ?? READINESS_HORIZON_DAYS;
  const horizonEndIso = addDaysIso(params.todayIso, horizonDays);
  let earliest: string | null = null;

  for (const blockedNights of params.openRoomsBlockedNights) {
    let cursor = params.todayIso;
    while (cursor < horizonEndIso) {
      const run = freeRunNights({
        fromIso: cursor,
        horizonEndIso,
        blockedNights,
      });
      if (run.nights >= params.minNights) {
        if (earliest === null || cursor < earliest) earliest = cursor;
        break;
      }
      // Jump past the blocked night that ended this run (or past the horizon).
      cursor = addDaysIso(cursor, run.nights + 1);
    }
  }

  return earliest;
}

/** What a card may claim about a stay's readiness. */
export interface StayReadiness {
  /** A full minimum stay can start within `READY_NOW_DAYS` days. */
  isReadyNow: boolean;
  /** Nearest check-in that can host the full minimum stay; null = none. */
  earliestAvailableDate: string | null;
  /** Any bookable minimum-length window at all inside the horizon. */
  hasValidWindow: boolean;
}

/** Measure one stay across the rooms it still has open for sale. */
export function resolveStayReadiness(params: {
  todayIso: string;
  minNights: number;
  openRoomsBlockedNights: ReadonlyArray<ReadonlySet<string>>;
  horizonDays?: number;
}): StayReadiness {
  const horizonDays = params.horizonDays ?? READINESS_HORIZON_DAYS;
  const earliestAvailableDate = findEarliestBookableDate({
    todayIso: params.todayIso,
    minNights: params.minNights,
    openRoomsBlockedNights: params.openRoomsBlockedNights,
    horizonDays,
  });
  return {
    earliestAvailableDate,
    isReadyNow: isWithinDays(earliestAvailableDate, params.todayIso, READY_NOW_DAYS),
    hasValidWindow: earliestAvailableDate !== null,
  };
}
