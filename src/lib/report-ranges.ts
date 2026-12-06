/**
 * The reporting periods both consoles offer.
 *
 * This lives outside the advertising module on purpose: the vocabulary of a
 * report period is needed by client components, and a client component must
 * never pull in the module that queries the database. Anything here is pure
 * data — no imports at all.
 */

/** The periods the consoles can ask for. */
export const REPORT_RANGES = ['7d', '30d', '90d', 'all'] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];
