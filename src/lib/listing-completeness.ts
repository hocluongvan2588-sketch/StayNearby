/**
 * One policy, one predicate: a listing is bookable — and therefore also
 * promotable — once it has declared the private area and the living costs that
 * guests are asked to pay. P9B P1-12 introduced this as a booking gate; the
 * promotion module asks the same question and must not invent a stricter or
 * looser one, so both read this file.
 *
 * Enforced by default in production/launch targets. `LISTING_COMPLETENESS_
 * ENFORCED=0` exists for scripted demos and shows up as a preflight WARN, and
 * when it is off the gate is off everywhere at once.
 */
import { getConfig } from '@/lib/config';

/** Whether the platform currently enforces declared area + living costs. */
export function listingCompletenessEnforced(): boolean {
  return getConfig().listingCompletenessRequired;
}

/**
 * True when the listing has declared both its private area and its living
 * costs. Accepts the raw database row shape so callers can decide from a list
 * query without another round trip.
 */
export function isListingDeclarationComplete(row: {
  area_sqm?: unknown;
  living_costs?: unknown;
}): boolean {
  const hasArea = row.area_sqm !== null && row.area_sqm !== undefined;
  const costs = row.living_costs;
  const hasCosts =
    costs !== null &&
    costs !== undefined &&
    typeof costs === 'object' &&
    Object.keys(costs as Record<string, unknown>).length > 0;
  return hasArea && hasCosts;
}

/**
 * The gate itself: when the platform enforces completeness, an incomplete
 * listing cannot take bookings (and cannot be promoted). When enforcement is
 * off, nothing is blocked.
 */
export function listingDeclarationsSatisfied(row: {
  area_sqm?: unknown;
  living_costs?: unknown;
}): boolean {
  if (!listingCompletenessEnforced()) return true;
  return isListingDeclarationComplete(row);
}
