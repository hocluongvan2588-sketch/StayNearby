/**
 * Featured Stay self-serve business terms (owner decision 2026-12-06).
 * Kept free of server imports so host-facing client components can read the
 * same numbers the API enforces.
 */
export const FEATURED_SPONSORSHIP_DAYS = [7, 14, 30] as const;
export type SponsorshipDays = (typeof FEATURED_SPONSORSHIP_DAYS)[number];

/** Owner-set prices. One reviewed line to change. */
export const FEATURED_SPONSORSHIP_PRICES_VND: Record<SponsorshipDays, number> = {
  7: 990_000,
  14: 1_790_000,
  30: 2_990_000,
};

/** Doctrine cap: at most one paid slot per four live listings. */
export const PAID_SLOT_DENOMINATOR = 4;
