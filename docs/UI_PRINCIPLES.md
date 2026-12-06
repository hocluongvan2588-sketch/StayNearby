# VietNomad Guest Platform — UI Principles (StayCard & Listing Detail)

Long-lived rules agreed in the2026-11 UI/UX refinement. New UI work must follow
these; if a change conflicts with them, report before implementing.

## Marketplace layout (homepage & shared guest sections)

Agreed in the2026-11-28 homepage redesign. The target is a professional travel
marketplace (Airbnb / Booking.com), never an AI-generated SaaS landing page:

- **Images lead.** Stays, destinations, and categories are carried by real
  photography; text supports the image, not the other way around.
- **Whitespace and typography over containers.** Do not wrap sections or
  content groups in cards, borders, shadows, or background bands by default.
  No card inside a card without a business reason.
- **Subtitles are optional, not default.** A section heading stands alone
  unless a subtitle adds information the heading does not already carry.
- **No decorative AI tells.** No sparkle icons, emoji, gradient glows, or
  decorative icon rows. Marketing bullet lists ("pillars") do not belong in
  the hero.
- **One system across sections.** Same container (`max-w-7xl px-4 sm:px-6
  lg:px-8`), section rhythm, heading style (via `SectionHeader`), image ratio
  (`aspect-[4/3]`), and radius (`rounded-2xl`) on every guest section.
- **Sentence case for Vietnamese category names** — never title-case every
  word (`Nhịp sống đô thị`, not `Nhịp Sống Đô Thị`). Proper nouns stay as-is.
- **No SVG-drawn geography.** Never ship a hand-drawn Vietnam/region map as
  a destination browser. If a map is needed elsewhere, use accurate geodata.
- **No chatbot frames on the homepage.** Natural-language search may only
  appear embedded in the existing search experience, never as a standalone
  AI box with sample prompts.
- **Homepage section inventory (order):** hero + search → Chỗ ở nổi bật →
  Ưu đãi lưu trú dài ngày (StayCard only) → Điểm đến phổ biến → Tìm chỗ ở
  theo sở thích → Cẩm nang. Comparison tables, membership/community/host
  promo cards, fee/commission advertising, unlaunched benefits, and FAQ
  blocks are homepage-excluded (they live on their own routes).
- **Category tiles:** image + short name only — no per-image marketing copy,
  no heavy dark overlays, never the same image for two categories, and only
  categories that map to real searchable data (existing lifestyles/filters).
- **Deal/rating badges render only with valid data** (already true for
  StayCard: `dealSavingsPct > 0`, rating only when reviews exist).

## Fee display (decision2026-11-28)

- The service-fee **rate is never displayed as a percentage anywhere in the
  product UI** — guest, host, transactional email, proof images, checkout
  line items. Show absolute amounts only ("Phí dịch vụ VietNomad" + amount).
- Rate values still drive pricing math via `platform_settings`; only the
  display is amount-only. Admin config screens may show the raw rate because
  they ARE the rate editor.

## Host transparency link (decision 2026-12-06)

- A host may publish their own website on the listing (`stays.host_website_url`,
  optional, http(s) only, validated at the API edge; empty clears). It renders
  in the host section of the stay detail as a plain underlined link with one
  line of disclosure ("Stayora does not operate this site"), new tab,
  `rel="noopener noreferrer"`. No badge, no icon, no card around it.
- It never appears on checkout or inside any booking step: the link is proof
  for the research phase, not an exit door at the moment of payment.
- The platform booking rail stays beside it. Both channels are described
  honestly; if the direct-booking share moves, the answer is to make platform
  booking more valuable - never to hide the link, which is the trust asset.

## Community & events (2026-11-28)

- `/community` is an event discovery page, not a promo page: title
  ("Cộng đồng"), filter bar (city / when / price / language / category —
  all read from `platform_settings.event_taxonomy` + destinations, never
  hardcoded), upcoming events, category chips, city tiles, submit link.
  No Visa block, no marketplace/services block, no filler sections.
- **Event Card** is image-first and StayCard-aligned: `aspect-[4/3]
  rounded-2xl` photo, date/time line formatted with `formatEventDateTimeLabel`,
  title, venue · city, price, attendance **only for internal registrations
  with a real RSVP count**. No border box, no nested cards, no badges/pills,
  no big CTA — the whole card links to `/community/[slug]` (keyboard
  accessible). Never illustrate an event with a stay photo.
- **Event detail** is an open layout (hero image, facts as a definition
  list, prose content) — information groups are not boxed into cards.
  Registration split is strict: internal events reuse the RSVP API (login,
  duplicate, capacity, cancel); external events show a plain link to the
  organizer's official page, never a VietNomad login wall or a VietNomad
  attendance count. Ended/cancelled events disappear from lists; the detail
  page stays with a status label.
- **Honesty:** no fabricated attendance, capacity, organizer, or visa rules.
  Attendance = `COUNT(event_rsvps)`; NULL capacity = no published limit;
  per-nationality visa rules are not published — link official sources
  (`/guides/visa`) instead. Public submission form lands in `pending` and
  publishes only through Admin BOS review (`event_moderation_log` keeps the
  trail).

## Brand & visual

- Keep the existing identity: colors (`#164E3F` brand green, `#17221E` ink,
  `#53635D` secondary text, `#E5DFD3` hairlines), typography, and spacing.
- Hospitality feel: image-led, generous whitespace, hairline separators.
- Do NOT wrap every group in cards/badges/borders/shadows; guest UI must never
  look like an admin dashboard.
- Reuse the existing icon set (lucide) — no emoji, no decorative icons, no
  "AI-style" flourish components.

## StayCard (home, search, category, favorites, recommendations)

Content architecture settled 2026-12-04 against Airbnb, Booking.com and Trip.com.
All three keep the same skeleton — photo, area, social proof, price **with its
basis**, property facts — and all three lay exactly one differentiating badge on
the photo. VietNomad's difference is what those cards never have to answer: the
stay is let by the week or month and it is verified for working. So the card must
settle "can I work here, and what does a week cost?" and never show a bare
number.

- Image: square, generous radius, no outer card/border/shadow around the whole
  component; 3-column desktop grid on home; existing gallery behavior kept.
- On-image component positions (check every breakpoint for overlap):
  - top-left — **the badge stack**, one `flex-col` column (`gap-1.5`): the
    Wi-Fi speed badge first (Wifi icon + download Mbps, brand green, solid, no
    gradient/glow; verify shield only when independently verified; only real
    declared/measured speeds >0 — never "0 Mbps", never defaults, never "host
    reported" copy), and the deal badge directly beneath it (clay, only with a
    real discount vs a valid reference). Owner decision 2026-12-05 moved the
    deal chip up from bottom-left: it reads as one trust cluster with the
    speed, and the whole bottom edge is left to the dots. Both chips share one
    metric (11px semibold, `px-2.5 py-1`) so the stack reads as one family;
    the column is capped at `calc(100%-4.25rem)` and `pointer-events-none` so
    the heart stays the only control over the photo. With the dot collision
    gone the deal label is always worded (`Giảm 39%` / `Save 39%`) — the
    compact `−39%` form and its `16rem`/`19rem` steps are retired.
  - top-right — favorite button (the only interactive overlay).
  - bottom-center — gallery navigation dots (when the card has a gallery);
    nothing else lives on the bottom edge.
- Body, four rows — nothing else, no hairline rules, no furniture:
  1. **title** (host's own title, prominent, one clamped line);
  2. **area** via `formatCardLocation()` (city or the broadest allowlisted area,
     never the ward or street) + readiness chip when the calendar proves it;
  3. **type · capacity · work setup** — `Căn hộ · 4 khách` always; the sleeping
     configuration (`2 PN` when bedrooms are declared, `2 giường` from
     `beds_count` otherwise — production fills beds on 11/11 live stays and
     bedrooms on 0/11) and the icons for work amenities the stay really declares
     from `17rem` and the work-ready verdict chip from `23rem`. Declared data or
     nothing: never an invented count, never an icon for a missing amenity.
     **Floor area is not a card fact**: row 3 already measures 357px (Jakarta) /
     366px (DejaVu) on a 384px surface, no competitor prints m² on a search
     result, and the detail page shows the declared area per room — so `78 m²`
     stays there. Beyond the work setup, amenities belong to the detail page.
  4. **price + rating star on ONE non-wrapping row.**
- Never repeat the Wi-Fi speed below the image (the badge owns it).
- Price: total stay cost from the pricing engine (fees included). With dates
  selected show that stay's total; otherwise 7-night and 30-night totals.
  Labels are always "N đêm / N nights" — never "1 tháng" for a 30-night tier.
  **The basis is content, never droppable**: below `17rem` the label shortens to
  `/7 đêm`, it does not disappear (a bare total reads as a nightly rate). The
  30-night total appears from `24rem` and truncates rather than pushing the star
  off the row — at `23rem` (368px) the row measures 371px on the DejaVu bound
  and ate its own `/30 đêm` basis, which is the one thing this rule forbids. No payment-split lines on cards (split belongs to detail +
  checkout).
- Ratings: internal VietNomad guest reviews first; Google only as fallback and
  always labelled "Google". Never render a default score for a listing with no
  reviews — no star at all is honest, a fake one is not. Review count shows from
  `17rem`; the star sits on the price row, right-aligned, `shrink-0`.
- Never expose the exact street address on cards or before the address-privacy
  rule allows it.
- Widths are the CARD's own (container queries), not the viewport, and the two
  thresholds are **measured on the surfaces that render the card**, not guessed:

  | surface | card width | tier |
  | --- | --- | --- |
  | phone rail (`w-[44%]`, `px-4`) | ~158-182px | A |
  | tablet rail (`md:w-[31%]`) | ~231px | A |
  | desktop rail (`lg:w-[23%]`) and 4-column destination grid | ~286-287px | B — `17rem` |
  | 2-column grid at `md` | ~344px | B |
  | 3-column home/destination grid at `lg` | ~384-392px | C — `23rem` + `24rem` |

  Tier A: title, area, type · capacity, price + compact basis, star. Tier B adds
  the readiness chip, sleeping configuration, work icons, review count, the wide
  basis and the 16px price (287px holds that with ~50px spare; 231px does not —
  that is why the line sits at `17rem` and not lower). Tier C adds the work-ready
  verdict at `23rem` and the monthly total at `24rem`. The deal badge rides in
  the top-left stack since the 2026-12-05 decision, so its label no longer
  negotiates with the carousel dots and the old `16rem`/`19rem` deal lines are
  retired. Re-measure these numbers whenever the rail percentages or the grid
  columns change, or the tiers silently stop matching the surfaces.

  **The card is full — the width budget of the widest surface (384px), measured
  on both faces:** row 2 `288px / 311px`, row 3 `357px / 366px`, row 4
  `367px / 371px`. That is why the two facts the pricing engine and the host
  forms already produce are *not* card facts: `% tiết kiệm` costs 42-67px and
  `Coworking 2,3 km` costs 102-119px, and neither fits in the 13-18px of air
  left. They are printed where a sentence can carry their basis instead — the
  saving under the price on the detail page, the nearest coworking distance in
  its workspace section.



## Listing Detail

- Section order: header (title/location/rating) → gallery → overview → host →
  about → amenities → workspace & Internet → explore nearby → guest reviews →
  neighborhood → things to know → similar stays (only if a component exists).
- Booking widget stays right on desktop as a short card; mobile gets a compact
  fixed bottom bar that opens the same booking flow as a bottom sheet. Both
  surfaces host one flow — the card is never a second, longer copy of it.
- Overview separates **property type** from **space rented**: a private room
  inside a co-living is "Phòng riêng trong …", never "Toàn bộ nhà ở chung".
- Host block shows the public display name (`formatHostDisplayName()` strips
  internal handles like `Admin (username)`) and a localized country
  (`formatCountryLabel()`). Never admin usernames, emails, or system accounts.
- Descriptions are host copy only — no auto-inserted fee/commission/promo
  text; payment terms live in the widget and policies.
- Amenities: deduplicated (`formatAmenities` normalization), two columns on
  desktop, plain "Wi-Fi" only — speed figures belong to Workspace & Internet.

## Wi-Fi display tiers (never conflate them)

1. **Host-declared** — speed badge on card + plain "Wi-Fi X Mbps" line in the
   detail section. Source ("Chủ nhà cung cấp") and test date appear only inside
   "Xem chi tiết kết nối", together with the variability disclaimer.
2. **Guest-rated** — Internet quality average + rating count when enough
   eligible reviews exist; always captioned as experience, not Mbps
   verification.
3. **VietNomad verified** — "Wi-Fi Verified" badge only from the platform
   verification process (`is_wifi_verified`), never from host data.

Jitter ≠ Ping; missing parameters stay missing (never defaulted, never
"today's date" as a test date). Guide content lives in CMS
(`/guides/wifi-speed-test-guide`), linked from the host editor — not inlined.

## Booking widget & checkout

- The flow has three surfaces, and each one owns exactly one job:
  **stay card / mobile sheet → checkout page → payment panel.**
- **Stay page (booking card):** total stay cost → per-night average → check-in /
  check-out dates → stay-length package (7/14/21/30 "đêm") → guests → extra
  nights → payment split → "Xem chi tiết giá" (disclosure) → CTA → cancellation
  + house-rules links + support. Nothing else lives here.
- The CTA saves the draft and navigates to `/stays/<slug>/checkout`; it never
  creates a booking. Signed out → the same quick sign-in modal on desktop and
  mobile, then the same navigation with every value intact.
- Payment split (`Thanh toán online hôm nay` / `Trả chủ nhà khi nhận phòng`) is
  stated **once per surface**: once on the desktop card, once inside checkout,
  and never again next to the payment panel. Total is always stated before the
  split.
- The itemised price breakdown is a disclosure, not body copy. Mandatory fees,
  usage-based charges and the refundable deposit stay public before booking —
  one compact line each next to the split, with the itemised lines inside
  "Xem chi tiết giá".
- Cancellation policy and house rules are links that open the shared policy
  dialog; the widget never reprints the rule paragraphs.
- **Mobile sheet:** selection only — price for the chosen dates, check-in /
  check-out, stay length, extra nights, guests, and the CTA that opens the
  checkout page. No promo, note, policy or payment controls.
- **Checkout page (`/stays/<slug>/checkout`):** the 3-step progress bar
  (Kỳ ở → Thanh toán → Hoàn tất) appears only here. Two columns on desktop —
  left: guest details, extras, offers, house rules, payment; right: the stay,
  the dates and every number, the consent tick and the CTA. On mobile the right
  column leads, the itemised breakdown is one tap away, and the CTA sits in a
  fixed bottom bar.
- The selection travels in the URL (`?in=&n=&x=&g=&room=`); promo, note,
  extras and member toggles travel in sessionStorage, and an unpaid booking is
  restored after a refresh. Editing dates on the checkout page rewrites the URL
  in place, so Back and refresh always restore what the guest last saw.
- Consent is per price. The server re-prices right before booking; if the price
  or terms moved (or the quote expired), the page shows the new numbers, clears
  the tick and asks again. Sold-out or out-of-window dates show the localized
  server message instead of a dead end.
- The quick sign-in modal (`AuthModal`) is the only auth surface — bottom sheet
  on mobile, centred dialog on desktop; no surface sends the guest to `/login`.
- One implementation only: the stay widget and the checkout page mount the same
  selection hook (`useBookingSelection`), and the price split, itemised
  breakdown and selection fields are shared components.
- CTA copy follows the real flow: Instant Book → "Đặt chỗ"; Request to Book →
  "Gửi yêu cầu đặt chỗ". Never "Đăng nhập để giữ phòng". Auth starts from the
  CTA, saves the in-progress selection to sessionStorage, restores it after
  login, and never creates a booking or inventory lock at login time.
- Service fee comes from `platform_settings` via the pricing engine, computed
  on the rent — never hardcode percentages in UI, and never render the rate
  as a percentage at all (amount-only display, see §Fee display).

## Stay extras (additional services)

- Host-declared extras (motorbike, airport pick-up/drop-off, monitor, cleaning,
  laundry, coworking) are **informational flows**: the guest selects them at
  checkout with a **default-off checkbox**, and the selection never changes the
  online total, the room price, or the 12% service-fee inputs.
- Always show the standing note: the host confirms services after booking and
  the guest **pays the provider directly** — VietNomad never collects service
  money and charges no commission on extras.
- Stay Detail renders the section (post-Amenities/Workspace, pre-Neighborhood)
  only when the stay has enabled services; a compact `Name · Price/Unit` list
  with an expand toggle past four items. Never render extras on StayCard or
  search results.
- Quotes always require an explicit guest accept for the **current**
  `quoteVersion`; a host price edit returns the request to `awaiting_guest`
  and must never look like guest approval. Status set is
  pending/awaiting_guest/confirmed/preparing/completed/declined/cancelled —
  there is **no "Paid"** state and no auto-Completed.
- No trust labels (Verified/Trusted/Insured/Guaranteed) on services, and no
  identity documents (passport/ID/licence) in any extras form — trip details
  only.

## Local Discovery

- The whole place card is clickable (image, name, body) and opens a detail
  overlay: bottom sheet on mobile, modal on desktop; Escape + close button +
  focus management; body scroll locked while open (scroll position preserved);
  no login wall; booking selections untouched.
- Inner CTAs (maps link) stop propagation.
- Distance/time labels are localized via `formatDistanceLabel()` — "4 phút đi
  bộ" in VI, "4 min walk" in EN; walk times only when the data provides them;
  "0 km" renders as "Ngay tại chỗ ở". No shared stock images across different
  places; no invented hours, prices, ratings, or perks. Perks render only when
  an active partnership exists.
- Taxonomy: reuse `normalizePlaceExploreGroup()`; do not add duplicate tabs.

## Data honesty (all components)

- Never display values that were not provided: Wi-Fi, ratings, amenities,
  prices, distances, hours.
- No default/fake numbers (schema-level defaults like `google_rating = 4.8`
  are a known data issue — do not compound it in UI; label sources instead).
- No promised feature that the code does not implement (2026-12-06): a paid
  benefit row must point at a rule that runs. `/membership` published "early
  access to monthly price drops" while `/deals` showed every deal to every
  guest; the row was removed rather than the feature faked. Build it, then
  advertise it — see `docs/MEMBERSHIP.md`.
- Localize dates, money, decimals, and units through `src/lib/i18n.ts`
  helpers; no per-component hardcoded bilingual strings when the dictionary
  exists.

## Local Discovery (contribution, moderation, ranking)

- **One shared `places` database.** Hosts and the VietNomad team both contribute;
  never build parallel place stores. Hosts propose via the Listing Editor
  ("6. Giới thiệu khu vực"); proposals land in `place_suggestions` as `pending`
  and are **never public before moderation**.
- **Hosts never edit shared place data** and can only edit/unlink their own
  stay's `host_suggested` links. Unlinking removes the listing relationship
  only — the shared place row always survives.
- **Ranking on stay detail** (spec §7, `src/lib/discovery-ranking.ts`):
  onsite → host-approved links → VietNomad curated links → category radius
  (only when stay AND place have coordinates) → featured/fill. Radii live in
  `platform_settings` key `local_discovery` via `getLocalDiscoveryConfig()` —
  never hardcoded in components.
- **Distances are honest:** curated `distance_label` first; otherwise a
  privacy-rounded haversine (`≈800 m` / `≈1,2 km`) computed server-side.
  Never invent walk times. Stay coordinates never leave the server — the
  neighborhood maps link searches by neighborhood/city NAME, not lat/lng.
- **No fabricated fields:** `opening_hours` / `price_range` default to empty;
  blank values are simply not rendered. Host forms never ask for hours, price,
  ratings, commissions or commercial relationships.
- **Taxonomy is shared:** `src/lib/place-categories.ts` (11 categories) maps to
  `normalizePlaceExploreGroup` tabs — do not add parallel category lists.
- **Tracking:** `place_detail_view` / `place_map_click` / `place_website_click`
  via `/api/track` (`attribution_events.place_id`) — basic counts only, never
  treated as commercial transactions.

## Type scale (researched against Airbnb & Booking, Nov 2026)

One weight-only hierarchy, no second display face (serif reserved for the
brand wordmark and the homepage hero). Values are the *ceiling*: never go
larger for the same role.

| Role | Size | Weight | Notes |
| --- | --- | --- | --- |
| Hero h1 (home only) | 32px mobile / 48px desktop | 600 | serif, photo backdrop |
| Page h1 (search, detail) | 24–26px / 28px | 600 | Booking page-title = 28/700 |
| Section h2 (`SectionHeader`) | 22px / 24px | 600 | Airbnb heading-sm 22, Booking section-head 24 |
| Sub-section h2 (detail bands) | 22px / 24px | 600 | same as section |
| Card title | 15–16px | 600 | listing / destination / lifestyle cards |
| Body & meta | 13–14px | 400–500 | prices, location, summary lines |
| Chip / caption | 11–12px | 600 | badges, trust chips, footer micro |

## Home layout rails

Listing, destination and lifestyle sections on the homepage render through
`src/components/Rail.tsx` (scroll-snap, arrows on desktop hover): two full
cards plus a sliver of the third on mobile (`w-[44%]`), three at `md`, four
at `lg`. `StayRow` composes `Rail` with `StayCard`. Do not reintroduce
vertical grids for these sections; the section gap is `space-y-14`.

## Sign-in surfaces (decision 2026-12-06)

There is **one** authentication form: `src/components/AuthForm.tsx`. The
site-wide popup (`openAuth()` → `AuthModal`, mounted once in `layout.tsx`) and
the `/login` + `/register` pages both render it; only the shell around it
differs (overlay + tabs vs. page card + heading). A capability added to one
surface must be added to `AuthForm`, never to a shell — the two copies drifted
until an admin with MFA enrolled could not sign in through the popup at all,
while the pages had no Google/Apple.

Rules that follow from that:

- **MFA is not optional UI.** `MFA_REQUIRED` switches the form to a second step
  that replaces the credentials step (the password was already accepted; never
  ask for it twice). `mfaSetupRequired` sends an un-enrolled admin to
  `/admin/security?setup=1`. A one-click demo login must still stop at the
  second factor — the shortcut may save typing, never a factor.
- **Social buttons follow configuration.** `/api/auth/oauth/config` decides
  which providers render. An unconfigured provider stays hidden rather than
  offering a button that can only fail.
- **Post-login navigation belongs to the shell's owner.** In popup mode the form
  hands the session user back through `onAuthed` so `AuthProvider` can refresh
  server props and replay the gated action the visitor clicked; in page mode the
  form navigates (`?next=` first, then `/admin` | `/host` | `/dashboard`).
- **Quick demo login is gated on the server.** `NEXT_PUBLIC_ENABLE_DEMO` decides
  whether any accounts are offered, `NEXT_PUBLIC_ENABLE_DEMO_ADMIN` whether the
  admin account is among them (`src/lib/demo-accounts.ts`, served to the popup by
  `GET /api/auth/demo` and to the pages by their server component). Off means no
  panel anywhere and no one-click path into an admin account. The list is the
  same array the seeder uses, so the UI can never advertise an account that does
  not exist.
- **`?next=` is a path, never a destination.** `resolveNextPath` rejects
  `//host` and `/\host` — protocol-relative URLs would turn the sign-in pages
  into an open redirect.
