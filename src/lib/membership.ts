/**
 * Membership entitlement (2026-12-06).
 *
 * A Nomad Pass is sold for twelve months, so "is this guest a member?" is a
 * question about a date, not about a column. Until now the column was the whole
 * answer: `users.membership_tier` was read as-is everywhere, nothing compared
 * `membership_expires_at`, and no job ever lowered a tier — a pass bought once
 * earned its 4% and its VAT-free invoices forever.
 *
 * This module is the single place that answers the question, and it is pure (no
 * database, no React) so the server that prices a booking and the client that
 * previews it cannot disagree.
 *
 * Three states, because two are not enough to be honest on screen:
 *   free    never had a pass
 *   active  has a pass that has not run out
 *   lapsed  had a pass that ran out — the guest is told, and offered renewal,
 *           instead of quietly being treated as someone who never bought one
 *
 * A premium row with no expiry recorded stays active. Every paid pass writes an
 * expiry, so a null means a membership granted by hand (an admin comp, seeded
 * data) with no end date chosen — taking that away on a technicality would be
 * worse than the ambiguity.
 */

export type MembershipTier = 'free' | 'premium';

export type MembershipState = 'free' | 'active' | 'lapsed';

/**
 * What a stored tier and expiry mean right now.
 *
 * `expiresAt` accepts the shapes the database drivers actually hand back:
 * an ISO string, a `Date`, or null.
 */
export function membershipState(
  tier: MembershipTier | string | null | undefined,
  expiresAt: string | Date | null | undefined,
  now: Date = new Date()
): MembershipState {
  if (tier !== 'premium') return 'free';
  if (expiresAt === null || expiresAt === undefined || expiresAt === '') return 'active';
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(String(expiresAt));
  if (Number.isNaN(expiry.getTime())) {
    // An unreadable date is not a reason to take a paid benefit away, and it is
    // not a reason to grant one either: treat the row as the member it claims
    // to be and let the expiry sweep repair the value.
    return 'active';
  }
  return expiry.getTime() > now.getTime() ? 'active' : 'lapsed';
}

/**
 * The same rule expressed for SQL, for the queries that filter or group members
 * in the database (an admin's "premium members" list must not include a guest
 * whose pass ran out this morning, before the nightly sweep lowers the row).
 *
 * Pass the table alias — never build an unaliased fragment that two queries
 * share — and alias the column when you select it:
 *
 *   SELECT ${EFFECTIVE_MEMBERSHIP_TIER_SQL('u')} AS membership_tier …
 *   WHERE  ${EFFECTIVE_MEMBERSHIP_TIER_SQL('u')} = $1
 *
 * If this expression and `effectiveMembershipTier` ever disagree, the TypeScript
 * one is the doctrine and this one is the bug.
 */
export function EFFECTIVE_MEMBERSHIP_TIER_SQL(alias = 'u'): string {
  return `CASE
            WHEN ${alias}.membership_tier = 'premium'
             AND (${alias}.membership_expires_at IS NULL OR ${alias}.membership_expires_at > NOW())
            THEN 'premium'
            ELSE 'free'
          END`;
}

/** True only while a pass is inside its twelve months. */
export function isPremiumActive(
  tier: MembershipTier | string | null | undefined,
  expiresAt: string | Date | null | undefined,
  now: Date = new Date()
): boolean {
  return membershipState(tier, expiresAt, now) === 'active';
}

/**
 * The tier the rest of the application may act on: a lapsed pass reads as free,
 * so no discount, no reward credit and no VAT-free invoice survives the expiry.
 */
export function effectiveMembershipTier(
  tier: MembershipTier | string | null | undefined,
  expiresAt: string | Date | null | undefined,
  now: Date = new Date()
): MembershipTier {
  return membershipState(tier, expiresAt, now) === 'active' ? 'premium' : 'free';
}
