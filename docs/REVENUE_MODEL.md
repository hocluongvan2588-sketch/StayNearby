# Revenue model — nine lines, one promise

Recorded 2026-12-06 from the owner's model: *"Xây dựng hệ sinh thái doanh thu
thay vì phụ thuộc vào booking."* Booking is one revenue line out of nine, not
the business. This document records the model, which rails already exist in
this codebase, the order we build the missing money switches in, and the
labeling doctrine that keeps all of it honest.

## The model (owner, 2026-12-06)

| Revenue line | Who pays | Form |
|---|---|---|
| Booking | Khách lưu trú (guests) | Phí dịch vụ (service fee) |
| Featured Stay | Chủ nhà (hosts) | Quảng bá chỗ ở nổi bật |
| Sponsored Content | Chủ nhà, doanh nghiệp | Bài viết giới thiệu thương hiệu |
| SEO Marketing | Cơ sở lưu trú | Tiếp cận khách quốc tế qua Google |
| Display Advertising | Doanh nghiệp địa phương | Quảng cáo trên nền tảng |
| Website Development | Cơ sở lưu trú | Xây dựng website riêng |
| Local Discovery | Nhà hàng, coworking, spa | Quảng bá địa điểm |
| Community | Đơn vị tổ chức sự kiện | Truyền thông sự kiện |
| Affiliate | Đối tác dịch vụ | Hoa hồng giới thiệu |

Four payer groups: guests, hosts, local businesses, service partners. The
guest-side service fee is the only line a guest ever sees as a fee; the host
commission stays **0%, absolutely** — every host-facing line below is an
optional marketing purchase, never a condition of being listed or ranked.

## Rail status in this codebase (audited 2026-12-06)

| Line | Rail that already exists | Missing to switch money on |
|---|---|---|
| Booking | Guest service fee collected online; host collects rent at check-in; the platform holds no rent. Rate lives in the quote module, never in copy. | — |
| Membership (Nomad Pass) | €99/year, `purpose = membership_pass` through the shared gateway; settled by `finalizeTransactionPaid` into `membership_tier` + a twelve-month `membership_expires_at`. What it buys: 4% reward credit on the stay value (`premium_reward_rate`) and a VAT-free online service fee with a Tax ID (`vat_discount_rate`), both admin-editable in `platform_settings` and derived into the copy, never hardcoded. | Live, and entitlement now follows the period rather than the flag (2026-12-06): `src/lib/membership.ts` is the single read, an expired pass prices as `free` in the session *and* in the booking quote, credit already earned survives it, a daily sweep lowers the stored row for the reports, and the grant-without-payment route is deleted. Doctrine in `docs/MEMBERSHIP.md`. |
| Property Promotion | Shipped 2026-12-06, reworked the same day: `stay_sponsorships` (0034, extended by 0035 and 0036), a promotion module in the host console (`/host/promotion`: overview, create, active, history), three advertising placements (`homepage`, `search`, `destination`) with per-placement slots, rotation and city scope, payment through the shared gateway, scheduled starts, read-time expiry, rotating sponsored tier and a `Tài trợ` / `Sponsored` label on every card, caps and eligibility gate in `src/modules/sponsorships.ts`. Admin control room at `/admin/growth/promotion-sales`. Admin pins (`stays.is_featured`, `featured_rank`) remain the organic tier. | Live. Periods, prices, slots, rotation and city scope are commercial terms in `platform_settings` key `promotion`; nothing is hardcoded in the storefront or the console. Ad impressions, ad clicks, click-through to a host's own website and the stay views an ad brought are recorded per campaign and per placement (0037), and a period that reaches back before measurement says so instead of printing zero. Every running campaign is also checked daily for whether it can really be delivered on the placement bought (0039); what to do about one that cannot — pause, extend, credit, refund — is a policy proposal in `docs/PROMOTION_LIFECYCLE_PROPOSAL.md`, not implemented. A Local Guides mention and a Similar Stays rail have no ranking code and are not sold. |
| Sponsored Content | `cms_contents` with nine content types and the draft → in_review → approved → published workflow (0008). | `is_sponsored` flag, a disclosure line, brief and pricing flow. |
| SEO Marketing | `sitemap.ts`, `robots.ts`, `/guides`, `/destinations/*`, EN+VI stay pages; `attribution_events` already ties utm → `stay_view` → `booking_completed` (0006). | A packaged offer, and a host-facing report built from the host's own attribution rows. |
| Display Advertising | Nothing. | Labeled slots that live outside editorial content and outside checkout. Deferred; see open questions. |
| Website Development | Nothing yet — but `stays.host_website_url` (0033) is the handshake: we build the site, the listing publishes it, and the disclosure line keeps it honest. | Service package; the published link already exists. |
| Local Discovery | `places` + `stay_nearby_places` + `place_suggestions` (0013) and `local_partners` with `partnership_status`, `perk_offer`, `commission_terms`, `contract_ref` (0006). | A paid promotion surface for places, labeled. |
| Community | `nomad_events` with `price_type` / `price_amount` (0015), `/community`, events surfaced on stay pages. | A paid pin/feature tier for organizers, labeled. |
| Affiliate | `marketing_campaigns` (utm, budget) + `attribution_events` (funnel with `booking_id`) + `local_partners.commission_terms`. | A commission ledger and partner-facing reporting. |

## Build order

Two groups, and they must not be sold at the same time.

1. **Services — sellable at zero liquidity.** Website Development, SEO
   Marketing, Sponsored Content. These are agency work with the platform as
   the showcase; they earn before marketplace traffic exists. The transparency
   link (0033) makes Website Development compound: every site we build becomes
   a published, disclosed link on a listing.
2. **Marketplace rent — sellable only with traffic.** Featured Stay, Display
   Advertising, paid Local Discovery, paid Community pins, volume Affiliate.
   Selling these before guests arrive is selling empty shelves. Gate them per
   city on the same graduation metrics used everywhere else: host activation
   rate, share of listings with a first booking, share of nights booked via
   the platform, guest return rate.
3. **The booking fee is not a line to grow by squeezing.** If direct-booking
   share moves, the answer is to make platform booking more valuable — never
   to hide information or trap the guest (see `docs/UI_PRINCIPLES.md`, host
   transparency link, decision 2026-12-06).

## Doctrine (decision 2026-12-06)

1. **Host commission stays 0%.** No revenue line may become a condition of
   being listed, ranked, or searchable. Host-facing lines are purchases, not
   tolls.
2. **Paid placement is always labeled and capped.** A paid boost ("Tài trợ" /
   "Sponsored") must be visibly distinct from organic
   results, must occupy a capped share of any list (proposal: at most one paid
   slot in four), and never replaces the conditions for receiving guests: the
   pool is the set of listings a guest could already book. Quality signals
   such as Wi-Fi verification and the work-ready workspace stay on the card as
   information — they are never a toll on a purchase, because neither is
   mandatory for a listing (decision 2026-12-06).
3. **One disclosure grammar for every paid surface.** The same voice as the
   transparency link: one plain line, no badge theatre. "Nội dung tài trợ" /
   "Sponsored content", "Quảng cáo" / "Advertisement", "Đối tác trả phí" /
   "Paid partner". Guests can always tell money from judgment.
4. **Never remove honest information to sell attention.** The transparency
   link rule generalizes: no paid line may suppress, bury, or reorder factual
   content (prices, the host's own website, verified measurements) on
   guest-facing surfaces.
5. **No invented numbers, ever.** Packages and reports show a partner their
   own attribution rows from `attribution_events`; we never publish market
   averages, promised traffic, or projected revenue we did not measure.

## First line shipped: property promotion (reworked 2026-12-06)

Owner review of the first shape moved promotion out of the listing editor and
into a console service. Mechanics, all in `src/modules/sponsorships.ts` unless
noted:

- A host registers from `/host/promotion` (`Quảng bá` in the console nav),
  never from listing creation or editing. Registration is voluntary and does
  not touch moderation or organic ranking. The module has four views —
  overview (`/host/promotion`), create (`/new`), active campaigns
  (`/campaigns`) and history (`/history`) — behind one nav item, so later
  promotion services join as siblings rather than as listing-editor steps.
- Eligibility (audited 2026-12-06): the stay must be approved and published
  (`status = 'live'`), have at least one room, and carry the declarations a
  guest needs in order to book — private area and living costs. That last
  condition is the booking policy itself, read from one shared predicate
  (`src/lib/listing-completeness.ts`, the same one
  `assertListingDeclarationsComplete` in `src/modules/bookings.ts` uses) and
  gated by `listingCompletenessRequired`, so promotion can never be stricter
  or looser than booking. The first shape of this module required verified
  Wi-Fi or a work-ready workspace; that requirement was removed, because
  neither flag is mandatory for a listing to receive guests and a purchase may
  not carry a condition a booking does not. The console states how many of the
  host's stays cannot register yet and, on request, each one with its reason
  and a link to update it.
- Advertising placements (0036). Three exist, because three surfaces rank
  sponsored stays in code: `homepage` (featured-stays area of the home page),
  `search` (the stays list) and `destination` (the stays area of a destination
  page). Each campaign is bought for one placement and only appears there —
  `searchStays({ surface })` filters campaigns by placement, start time and
  city scope. A stay mention inside Local Guides articles and a Similar Stays
  rail are **not** placements: no ranking code exists for either, so they are
  an expansion direction and are not sold anywhere in the product.
- Commercial terms come from `platform_settings` key `promotion`
  (`getPromotionConfig`), per placement: `enabled`, `slots`, `rotation`
  (`daily` or `hourly`), `cityScope` (empty = every city) and `packages`
  (`days` + `priceVnd`), plus a platform-wide `maxConcurrentCampaigns`. The
  terms already in force are carried over unchanged as the fallback for every
  placement: 7 days 990,000 / 14 days 1,790,000 / 30 days 2,990,000 VND. The
  console prints the package price, the average cost per day and the total. No
  price is written into the storefront or the console.
- Payment through the shared gateway (`purpose: stay_sponsorship`, VietQR or
  Stripe, sandbox until keys exist). A paid campaign activates only when the
  gateway confirms the payment. A host may pick a start date up to 90 days
  ahead; the clock then starts on that date, and until it does the campaign is
  `scheduled` — paid for, recorded, and not shown to guests. Repeated
  registration reuses the unpaid order instead of stacking orders.
- Admin control room `/admin/growth/promotion-sales`: open or close sales
  platform-wide or per placement, edit each placement's periods and prices,
  slot count, rotation and city scope, set `maxConcurrentCampaigns`, grant a
  free campaign (costs nothing, runs from its start date, and has to fit the
  placement's slots, city scope and open/closed state just like a sold one),
  cancel a running or scheduled campaign, and read each campaign's effect from
  recorded `attribution_events` and bookings inside its window. No projections.
- Caps, both enforced at registration and reported to the admin as headroom:
  per placement, at most `slots` campaigns hold a position (granted campaigns
  occupy slots too, so a free campaign cannot push a paying host off a
  surface); platform-wide, at most one **paid** slot per four live listings
  (`PAID_SLOT_DENOMINATOR = 4`) and at most `maxConcurrentCampaigns`. Granted
  campaigns consume slots but no paid capacity, since nothing was sold.
- Create screen (`/host/promotion/new`): two columns, choices on the left and
  a preview on the right that stays put while the form scrolls. Each placement
  is offered with a wireframe of the surface it buys (no stock image standing
  in for the layout), and the preview models that surface — home page, search
  results or destination page — at the width the storefront really lays out
  at, scaled down to the column, built from the storefront's own components
  and from the real result set of that surface in its real order, with the
  host's own listing placed where the sponsored tier really puts it. When the
  catalogue has fewer listings than the section shows, the empty cells are
  neutral skeletons; nothing is invented. The frame around the host's listing
  exists only in the preview — the storefront never draws it — and the preview
  says so, along with the fact that concurrent campaigns rotate.
- Guest surfaces: a running campaign ranks inside the sponsored tier of the
  recommended ordering — after the guest's own filters, dates, availability and
  any explicit sort — and `StayCard` prints a plain label, `Tài trợ` /
  `Sponsored`. Campaigns on the same placement rotate (order keyed by
  `md5(campaign id || interval)`, the interval being the placement's
  `rotation`), so no fixed position is sold or promised. No icon, no badge
  theatre, no promise of views, bookings or revenue.
- Measurement is honest by construction. The console reports stay detail views
  and bookings recorded inside a campaign window, and states plainly that ad
  impressions, click-through rate and clicks to the host's own website are not
  recorded anywhere in this codebase yet ("Chưa ghi nhận" / "Not recorded"),
  rather than estimating them. Building those events is backend work: an
  impression event on card render, a click event on the card, and a track call
  on the host-website anchor in `StayHostSection`.
- The section is the entry point for later promotion services (SEO articles,
  the host's own website, media-effectiveness reports). They are not built;
  the page and the API are organised so they can be added without rebuilding.

## Open questions for the owner (proposals, not decisions)

- Display Advertising: if it ever ships, where may a labeled slot live without
  touching editorial pages, stay detail, or checkout? Current recommendation:
  destination pages only, below the fold, or never.
- Featured cap ratio: shipped at one paid slot per four live listings, as
  proposed. The owner can change `PAID_SLOT_DENOMINATOR` at any time.
- Affiliate payouts: ledger mechanics (monthly statement vs per-booking
  credit) and who invoices whom — `local_partners.commission_terms` is free
  text today and will need structure.
