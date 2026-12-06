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
| Featured Stay | Shipped 2026-12-06: `stay_sponsorships` (0034), self-serve purchase in the listing editor, payment through the shared gateway, read-time expiry, paid label on every card, slot cap and quality gate in `src/modules/sponsorships.ts`. Admin pins (`stays.is_featured`, `featured_rank`) remain as the organic tier. | Live. Prices are owner-set constants in `src/lib/sponsorship-config.ts`. |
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
2. **Paid placement is always labeled and capped.** A paid boost ("Nổi bật ·
   tài trợ" / "Featured · sponsored") must be visibly distinct from organic
   results, must occupy a capped share of any list (proposal: at most one paid
   slot in four), and never replaces the organic quality gates — Wi-Fi
   verification and work-ready checks still decide who enters the pool.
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

## First line shipped: Featured Stay self-serve (2026-12-06)

Mechanics, all in `src/modules/sponsorships.ts` unless noted:

- A host opens an order for 7, 14 or 30 days on their own live listing
  (`PATCH /api/host/stays/[id]/sponsorship`), pays through the shared payment
  gateway (`purpose: stay_sponsorship`, VietQR or Stripe, sandbox until keys
  exist), and the placement activates for exactly the paid period. Expiry is
  read-time: no cron, no stale badges.
- Prices are owner-set constants in `src/lib/sponsorship-config.ts`
  (7 / 14 / 30 days). Changing them is one reviewed line.
- Quality gate: only live listings with verified Wi-Fi or a work-ready
  workspace can buy. Money enters the featured pool; it does not bypass it.
- Cap: at most one paid slot per four live listings
  (`PAID_SLOT_DENOMINATOR = 4`), enforced at purchase time.
- Guest surfaces: a running placement ranks at the top of the featured tier
  in search and home rails, and `StayCard` prints a plain labeled chip,
  "Nổi bật · tài trợ" / "Featured · sponsored". No icon, no badge theatre.
- Host surfaces: editor section 11, "Vị trí Nổi bật" / "Featured placement",
  states the price before purchase and the end date while running.

## Open questions for the owner (proposals, not decisions)

- Display Advertising: if it ever ships, where may a labeled slot live without
  touching editorial pages, stay detail, or checkout? Current recommendation:
  destination pages only, below the fold, or never.
- Featured cap ratio: shipped at one paid slot per four live listings, as
  proposed. The owner can change `PAID_SLOT_DENOMINATOR` at any time.
- Affiliate payouts: ledger mechanics (monthly statement vs per-booking
  credit) and who invoices whom — `local_partners.commission_terms` is free
  text today and will need structure.
