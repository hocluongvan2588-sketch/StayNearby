# Membership — Nomad Pass (doctrine, 2026-12-06)

The pass is sold as **twelve months for €99** (`NOMAD_PASS_PRICE_VND =
2_680_000`, `purpose = 'membership_pass'`). Everything below follows from that
one fact: a membership is a *period*, so every entitlement has to be read
through its dates. The bug this document closes was reading the period as a
flag — `users.membership_tier` was taken at face value, `membership_expires_at`
was written and displayed but never compared to the clock, and no job ever
lowered a tier, so a pass bought once earned its benefits forever.

## What a pass actually buys (audited, not aspirational)

| Benefit | Where it is decided | Premium only |
| --- | --- | --- |
| Reward credit on every completed stay (`premium_reward_rate`, 4% of the whole stay value) | `rewardCreditEarnedVnd` in `src/lib/pricing.ts`, credited when the booking is paid | yes |
| VAT-free online service fee for a guest with a VAT Tax ID (`vat_discount_rate`, 5% of the wholesale total, capped at the fee) | `eligibleVatFree` → `vatDiscountVnd` in `src/lib/pricing.ts` | yes |
| Spending earned credit against the online service fee (never against rent) | `rewardCreditUsedVnd` in `src/lib/pricing.ts` | no — the balance is the guest's |
| Save stays, compare Wi-Fi, e-Visa guide | storefront features | no — free for everyone |

Rates are admin-editable in `platform_settings` (`premium_reward_rate`,
`vat_discount_rate`), so `/membership` derives its copy from them instead of
hardcoding a number. The break-even line ("€2,475/year") is arithmetic on those
two settings and must stay that way.

**No benefit row may be written until the code exists.** "Early access to
monthly price drops" was published on `/membership` with nothing behind it: no
tier gate anywhere in `/deals` or `catalog.ts`, so every guest saw every deal.
It is gone. If early access is wanted later, it has to be built first — a real
window on the deal package (`valid_from`/`valid_to` already exist) that free
guests cannot see — and only then advertised.

## Entitlement is decided at read time

`src/lib/membership.ts` is the single answer, and it is pure (no database, no
React) so the server that prices a booking and the client that previews it
cannot disagree. Three states, because two are not enough to be honest on
screen:

- `free` — never had a pass.
- `active` — has a pass that has not run out.
- `lapsed` — had a pass that ran out. Told so, with the date, and offered
  renewal, instead of being shown the copy written for someone who never bought
  one.

Applied in two places that must never disagree:

- `loadUserById` (`src/lib/auth/session.ts`) — `SessionUser.membershipTier` is
  the *effective* tier, so a lapsed pass reads `free` on every screen, plus
  `membershipLapsed` for the copy that names the expiry.
- `loadBookingQuoteContext` (`src/modules/bookings.ts`) — the quote re-reads the
  user row and prices from its dates, because this is the row that decides the
  money. A session cookie issued while the pass was still valid cannot carry a
  discount past midnight on its expiry date.
- `listGuestsCrm` / `getGuestDetail360` (`src/modules/admin-bos/crm.ts`) — the
  owner's member list is who gets emailed, so it filters and reports on the same
  rule through `EFFECTIVE_MEMBERSHIP_TIER_SQL`, and the CRM badge says
  `pass expired` rather than showing a lapsed guest as a member.

Two deliberate choices:

- **A premium row with no expiry stays active.** Every paid pass writes one, so
  a null means a membership granted by hand with no end date chosen. Taking that
  away on a technicality would be worse than the ambiguity.
- **Credit already earned survives the pass.** It was paid for with a completed
  stay, so it keeps working against the service fee; only *earning* stops.

## The stored row is kept honest by a sweep

`downgradeExpiredMemberships()` (`src/modules/membership-lifecycle.ts`) lowers
expired passes to `free` and runs on the existing daily cron
(`/api/cron/extras-reminders`). It is not what protects revenue — read-time
entitlement does that, so nothing is over-granted even if the job never runs —
it is what keeps the stored column from contradicting the product for anything
that reads it directly, including queries nobody has converted yet. It never
touches `reward_credit_vnd`.

Adding a new read of `users.membership_tier` means choosing one of the two:
`effectiveMembershipTier(...)` in TypeScript, or `EFFECTIVE_MEMBERSHIP_TIER_SQL`
in a query that filters or groups. Reading the column bare is how the pass
became permanent in the first place.

## There is no grant-without-payment path

`POST /api/membership/upgrade` used to set `membership_tier = 'premium'` and an
expiry for any logged-in user, and it was only switched off when a live gateway
was configured — which production does not have. Nothing referenced it: no UI,
no doc, no script, no test. It is deleted. A membership now has exactly one
origin: a settled `membership_pass` payment in
`finalizeTransactionPaid` (`src/modules/payments.ts`). If a complimentary pass
is ever needed, it belongs behind an admin permission with an `admin_audit_logs`
row and a reason — not behind a public route.

## Sandbox is only sandbox while the platform takes no real money

Payment mode depends on provider keys, not on `NODE_ENV`
(`docs/DEPLOY_PRELAUNCH.md` §4), and that is still true. What changed is the
consequence of configuring one gateway:

- `createGatewayCheckoutSession` refuses a provider that has no credentials once
  any gateway is live. Before, choosing the unconfigured provider silently
  produced a `sandbox` obligation the guest could confirm themselves — a free
  stay or a free membership sitting next to a flow that was taking real money.
- `confirmSandboxTransaction` refuses every sandbox transaction once any gateway
  is live, including obligations created before the switch.

Operational consequence: setting `VIETQR_*` or `STRIPE_SECRET_KEY` in production
turns the demo off for the whole money flow. That is the intended behaviour;
delete the variables to demo again.
