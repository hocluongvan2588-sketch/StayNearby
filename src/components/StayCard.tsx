'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  Armchair,
  Briefcase,
  CalendarCheck,
  Heart,
  Monitor,
  PhoneCall,
  ShieldCheck,
  Star,
  Wifi,
} from 'lucide-react';
import { formatCountNoun, formatPropertyTypeShortLabel } from '@/lib/i18n';
import { formatCardLocation } from '@/lib/card-location';
import type { StayCardItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';
import { useAuthedAction } from './AuthProvider';

/**
 * VietNomad stay card: what a remote worker needs to shortlist a place in one
 * glance, and nothing else.
 *
 * Content architecture, settled against Airbnb, Booking.com and Trip.com. All
 * three keep the same skeleton — photo, area, social proof, price with its
 * basis, property facts — and all three put ONE differentiating badge on the
 * photo (Guest favorite / Genius / member price). VietNomad's differentiator is
 * that the stay is verified for WORKING, and that it is let by the week and the
 * month rather than by the night. Those two facts drive every choice below, and
 * the positions are the ones docs/UI_PRINCIPLES.md already mandates.
 *
 * Photo (square, generous radius):
 *  - top-left — the Wi-Fi badge, brand green, real measured/declared speeds
 *    only, verify shield only when the platform verified the connection;
 *  - top-right — the save heart, the only control over the image;
 *  - bottom-left — the curated deal, compact "−39%" while the card is narrow
 *    and "Giảm 39%" from 16rem, because the dots own bottom-centre (measured:
 *    the worded badge is ~78px from the left edge, six dots occupy the centre
 *    ±38px, so they clear each other from ~252px of card width);
 *  - bottom-centre — the carousel dots.
 *
 * Body, four rows:
 *  - row 1 — the host's own title, one line;
 *  - row 2 — the card-safe area (`formatCardLocation`: city or the broadest
 *    allowlisted area, never the ward or street) plus the readiness chip;
 *  - row 3 — what the place is and whether work is set up for: type · capacity
 *    always, the sleeping configuration (bedrooms when a host declares them,
 *    bed count otherwise) and the work-setup icons from 17rem, the work-ready
 *    verdict from 23rem. Every value is declared data or nothing;
 *  - row 4 — price and rating star on ONE row, and the price never without its
 *    basis: this product sells weeks and months, so a bare total on a narrow
 *    card reads as a nightly rate. The basis shortens ("/7 đêm") instead of
 *    vanishing; the monthly total returns at 24rem, the first width where this
 *    row provably fits.
 *
 * The star shows exactly the number the `rating_desc` sort ranks on: VietNomad
 * guest reviews first, the Google score as a labelled fallback, never a default
 * for a stay with no reviews.
 *
 * WIDTH BUDGET. Width is the CARD's own (container queries, not the viewport).
 * Every threshold below was measured from real font metrics — Plus Jakarta Sans
 * (the family globals.css asks for) and DejaVu Sans as the widest fallback,
 * since the app currently loads no webfont and renders in the visitor's system
 * face. Card widths come from the surfaces that actually render this card:
 *   ~158-182px  phone rail (w-[44%] of a px-4 container)      -> tier A
 *   ~231px      tablet rail (md:w-[31%])                       -> tier A
 *   ~286-287px  desktop rail (lg:w-[23%]), 4-column grid       -> tier B (17rem)
 *   ~344px      2-column grid at md                            -> tier B
 *   ~384-392px  3-column home/destination grid at lg           -> tier C (23rem)
 * What each row costs at its fullest, and what is left on a 384px card:
 *   row 2  area + readiness chip        288px Jakarta / 311px DejaVu  ->  73px
 *   row 3  type·capacity·beds·icons·chip 357px Jakarta / 366px DejaVu ->  18px
 *   row 4  price+basis+monthly+star+count 367px Jakarta / 371px DejaVu -> 13px
 * The card is FULL. That is why floor area (m²) is detail-page material, why
 * the nearest-coworking distance (~112px) and the longer-stay saving (~46px)
 * live on the detail page and the booking widget rather than here, and why any
 * future fact has to pay for itself by removing one. Amenities beyond the work
 * setup, cancellation terms and the payment split are detail-page material too.
 
 */

/** "05/12" in Vietnamese, "Dec 5" in English — the readiness line stays short. */
function formatReadyDate(isoDate: string, isVi: boolean): string {
  const iso = String(isoDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-US', {
    day: isVi ? '2-digit' : 'numeric',
    month: isVi ? '2-digit' : 'short',
    timeZone: 'UTC',
  }).format(d);
}
export function StayCard({
  stay,
  initialSaved = false,
  isAuthenticated = false,
}: {
  stay: StayCardItem;
  initialSaved?: boolean;
  isAuthenticated?: boolean;
}) {
  const { locale, formatMoney } = usePreferences();
  const [saved, setSaved] = useState(initialSaved);
  const [saving, setSaving] = useState(false);
  const runAuthed = useAuthedAction();

  // Photo carousel (app-standard card): hero first, then gallery, deduped.
  // Cards are keyed by stay.id upstream, so state resets on stay change; the
  // clamp guards the rare same-instance prop swap instead of an effect.
  const [photoIdx, setPhotoIdx] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const photos = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const src of [stay.heroImage, ...(stay.galleryImages ?? [])]) {
      if (src && !seen.has(src)) {
        seen.add(src);
        out.push(src);
      }
    }
    return out.length > 0 ? out : [stay.heroImage];
  }, [stay.heroImage, stay.galleryImages]);
  const activePhotoIdx = photoIdx < photos.length ? photoIdx : 0;

  const isVi = locale === 'vi';
  const title = isVi ? stay.titleVi : stay.titleEn;

  // One location line, deliberately vague below the city: formatCardLocation
  // returns the broadest area a card may show ("Bán đảo Sơn Trà, Đà Nẵng"),
  // never the ward, street or hill stored in stays.neighborhood_*, so a guest
  // cannot find the building on a map and book around the platform. Neither
  // this card nor the detail page carries the full address: it unlocks on the
  // member dashboard once the booking is RESERVED_LOCKED (`unlockAddress` in
  // modules/bookings.ts).
  const locationLabel = formatCardLocation(stay, locale);

  // Over the photo: Wi-Fi speed is the VietNomad signature and the first thing
  // a remote worker reads, before the price. Real declared/measured speeds only
  // — never 0, never a default, never "host reported" copy.
  const wifiSpeed =
    stay.wifiDownloadMbps !== null && stay.wifiDownloadMbps > 0
      ? stay.wifiDownloadMbps
      : null;

  // The deal badge over the photo: a curated promotion with a real percentage
  // against a valid reference. It carries the compact "−39%" while the card is
  // narrow and spells the word out once there is width, because the carousel
  // dots own bottom-centre and a full "Giảm 39%" would sit on top of them at
  // rail width. A deal with no percentage falls back to the word, wide cards
  // only — an empty pill is worse than no pill.
  const dealPct = stay.isDealFeatured && stay.dealSavingsPct > 0 ? stay.dealSavingsPct : null;
  const dealWordLabel =
    stay.isDealFeatured && dealPct === null ? (isVi ? 'Ưu đãi' : 'Deal') : '';

  // Row 3 — what the place IS, and whether work is set up for. Property type
  // and capacity are on every competitor card (Airbnb beds/baths, Booking room
  // facts, Trip room tags) and in this repo's own doctrine
  // (docs/UI_PRINCIPLES.md: "type · capacity · key living amenities"); without
  // them a card cannot answer "does this fit me and my work?".
  const typeLabel = formatPropertyTypeShortLabel(stay.propertyType, locale);
  const guestsLabel =
    stay.maxGuests > 0
      ? formatCountNoun(stay.maxGuests, 'guest', 'guests', 'khách', locale)
      : '';
  // Sleeping configuration, in the order the data actually exists. Bedrooms are
  // declared by nobody (0 of the 11 live production stays, and 0 of the demo
  // ones); bed count is declared by all of them. So show bedrooms when a host
  // fills them in and beds otherwise — every one of Airbnb, Booking.com and
  // Trip.com puts the sleeping configuration on the card, and this is the only
  // honest way to have it here. Never an invented number, never a blank where a
  // real fact exists.
  const sleepLabel =
    stay.bedrooms !== null && stay.bedrooms > 0
      ? isVi
        ? `${stay.bedrooms} PN`
        : `${stay.bedrooms} ${stay.bedrooms === 1 ? 'bedroom' : 'bedrooms'}`
      : stay.bedsCount > 0
        ? formatCountNoun(stay.bedsCount, 'bed', 'beds', 'giường', locale)
        : '';
  // Floor area is deliberately NOT on the card. Measured in the real font
  // metrics it costs ~51px that row 3 does not have (see the width budget in
  // the header comment), none of Airbnb/Booking/Trip put m² on a card, and the
  // detail page already prints it (`page.tsx` overview stats) next to the
  // bedroom count. Hosts can now declare it — it belongs there, not here.
  // The work setup: only the pieces this listing really has, each with its own
  // accessible name — an icon row that says nothing to a screen reader is
  // decoration, and decoration is not allowed on a card.
  const workSignals = [
    { on: stay.hasExternalMonitor, Icon: Monitor, vi: 'Màn hình rời', en: 'External monitor' },
    { on: stay.hasErgonomicChair, Icon: Armchair, vi: 'Ghế công thái học', en: 'Ergonomic chair' },
    { on: stay.hasCallBooth, Icon: PhoneCall, vi: 'Buồng gọi điện', en: 'Call booth' },
  ].filter((signal) => signal.on);
  // is_work_ready is not a host claim: migration 0004 derives it as
  // verification_tier = 'VIETNOMAD_CERTIFIED' AND has_workspace, so it earns
  // words on the card rather than one more icon.
  const workReadyLabel = stay.isWorkReady ? (isVi ? 'Sẵn sàng làm việc' : 'Work-ready') : '';

  // Readiness earns its chip only when the calendar proves a full minimum stay
  // can start soon; with no proof the card stays silent about dates.
  const readyDate =
    stay.isReadyNow && stay.earliestAvailableDate
      ? formatReadyDate(stay.earliestAvailableDate, isVi)
      : '';
  const readyLabel = readyDate
    ? isVi
      ? `Sẵn sàng từ ${readyDate}`
      : `Available from ${readyDate}`
    : '';

  // VietNomad's own 5-point rating, averaged from published guest reviews
  // only (no defaults). Hidden entirely when the stay has none.
  const hasVietNomadRating =
    stay.guestReviewsCount > 0 && stay.guestReviewsAvg !== null;
  // A stay with no VietNomad review yet falls back to its Google figure, shown
  // as a plain number — never an outbound link. This is the same value the
  // `rating_desc` sort ranks on, so the order a guest sees is always explained
  // by a number they can actually see on the card.
  const hasGoogleRatingFallback = !hasVietNomadRating && stay.googleRating !== null;
  const cardRating: number | null = hasVietNomadRating
    ? stay.guestReviewsAvg!
    : hasGoogleRatingFallback
      ? stay.googleRating
      : null;
  const cardRatingCount: number | null = hasVietNomadRating
    ? stay.guestReviewsCount
    : stay.googleReviewCount;
  const cardRatingSource = hasVietNomadRating
    ? isVi
      ? 'Đánh giá từ khách VietNomad'
      : 'VietNomad guest rating'
    : isVi
      ? 'Điểm Google — chưa có đánh giá VietNomad'
      : 'Google rating — no VietNomad reviews yet';

  async function saveNow() {
    setSaving(true);
    try {
      const res = await fetch('/api/saved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stayId: stay.id }),
      });
      const json = await res.json();
      if (json.ok) setSaved(Boolean(json.saved));
    } finally {
      setSaving(false);
    }
  }

  function handleSaveToggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    // Signed in (server prop or the fresh context user) saves right away;
    // otherwise the in-page auth modal resumes this exact save after login.
    if (isAuthenticated) {
      void saveNow();
      return;
    }
    runAuthed(saveNow);
  }

  return (
    <article className="group @container flex flex-col">
      <div className="relative aspect-square overflow-hidden rounded-[1.25rem] bg-[#F2EDE3]">
        <Link
          href={`/stays/${stay.slug}`}
          className="relative block h-full w-full"
        >
          {/* Swipe strip (app-standard): native horizontal scroll-snap, so
              touch users flick through photos like on Airbnb/Booking apps. */}
          <div
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.clientWidth === 0) return;
              const idx = Math.round(el.scrollLeft / el.clientWidth);
              setPhotoIdx(Math.min(Math.max(idx, 0), photos.length - 1));
            }}
            className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {photos.map((src, i) => (
              <div
                key={`${src}-${i}`}
                className="relative h-full w-full shrink-0 snap-center"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={i === 0 ? title : ''}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
              </div>
            ))}
          </div>
          {/* Only the dots need contrast, so the wash lives at the bottom edge
              alone — the photo itself stays clean. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/30 to-transparent" />
        </Link>

        {/* Dots jump straight to a photo; the swipe itself is handled natively
            by the scroll container. No arrows over the image — they read as
            clutter on the photo, and the dots already say "there is more here,
            swipe or tap". */}
        {photos.length > 1 && (
          <div className="absolute bottom-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5">
            {photos.map((src, i) => (
              <button
                key={`${src}-${i}`}
                type="button"
                aria-label={isVi ? `Ảnh ${i + 1}/${photos.length}` : `Photo ${i + 1}/${photos.length}`}
                onClick={() => {
                  const el = scrollRef.current;
                  if (!el) return;
                  el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
                }}
                className={`h-1.5 rounded-full transition-all ${
                  i === activePhotoIdx
                    ? 'w-4 bg-white shadow-sm'
                    : 'w-1.5 bg-white/60 hover:bg-white/80'
                }`}
              />
            ))}
          </div>
        )}

        {/* Bottom-left: the curated promotion, back in the doctrine's position.
            It shares the bottom edge with the carousel dots at bottom-centre,
            so it earns its room by shrinking to "−39%" while the card is narrow
            and spelling out "Giảm 39%" from 16rem of CARD width. That number is
            measured, not guessed, on the widest face a guest can have (the app
            ships no webfont, so DejaVu Sans Bold is the bound — Plus Jakarta
            Sans is 6-12% narrower): the small badge ends 87.8px from the card's
            left edge and six dots (the widest live gallery) start at W/2-38px,
            so the two clear each other from 251.7px. 16rem = 256px is the first
            step above it; a phone rail (158-182px) and a tablet rail (231px)
            stay on "−39%" because there is physically no room, and every desktop
            surface (286-287px rail, 286-392px grids) gets the words with ~17px
            of air. The badge only grows to 12px + px-2.5 from 19rem, because
            that bigger box ends at 97.5px and would need W >= 270.9px — moving
            the size step down to 16rem would put it on the dots. Only a real
            discount against a valid reference ever gets here — never the
            ordinary week-vs-month price step posed as a markdown. */}
        {(dealPct !== null || dealWordLabel) && (
          <span
            className={`pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center rounded-full bg-[#C25E28] px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm @min-[19rem]:px-2.5 @min-[19rem]:py-1 @min-[19rem]:text-xs ${
              dealPct === null ? 'hidden @min-[16rem]:inline-flex' : ''
            }`}
          >
            {dealPct !== null && (
              <>
                <span className="@min-[16rem]:hidden">−{dealPct}%</span>
                <span className="hidden @min-[16rem]:inline">
                  {isVi ? `Giảm ${dealPct}%` : `Save ${dealPct}%`}
                </span>
              </>
            )}
            {dealWordLabel}
          </span>
        )}

        {/* Top-left: the Wi-Fi badge, in the doctrine's own position
            (docs/UI_PRINCIPLES.md) — brand green, solid, no gradient or glow,
            real speeds only, and the shield only once the platform has verified
            the connection. Width-capped so it can never reach the heart, and
            pointer-transparent so the heart stays the only control over the
            photo. */}
        {wifiSpeed !== null && (
          <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex max-w-[calc(100%-4.25rem)] items-center gap-1 rounded-full bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
            <Wifi className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{wifiSpeed} Mbps</span>
            {stay.isWifiVerified && (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-label="Verified" />
            )}
          </span>
        )}

        {/* Top-right: save (heart, app-standard) — the only CONTROL over the
            photo; the badges above are read-only and ignore pointer events. */}
        <button
          type="button"
          onClick={handleSaveToggle}
          disabled={saving}
          title={isVi ? 'Lưu chỗ ở' : 'Save stay'}
          aria-label={isVi ? 'Lưu chỗ ở' : 'Save stay'}
          className={`absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full transition ${
            saved
              ? 'bg-[#C25E28] text-white shadow-sm'
              : 'bg-white/90 text-[#17221E] shadow-sm hover:bg-white'
          }`}
        >
          <Heart className="h-4 w-4" fill={saved ? 'currentColor' : 'none'} />
        </button>
      </div>

      <Link
        href={`/stays/${stay.slug}`}
        className="mt-2.5 flex flex-1 flex-col gap-1"
      >
        {/* Row 1 — the host's own title, exactly one line, so a stray word no
            longer wraps and pushes this card taller than its neighbours. */}
        <h3 className="line-clamp-1 min-w-0 text-[15px] font-medium leading-snug text-[#17221E] transition group-hover:text-[#164E3F]">
          {title}
        </h3>

        {/* Row 2 — the area, and nothing finer: formatCardLocation returns the
            broadest label a pre-booking card may show, never the ward, street
            or hill stored in stays.neighborhood_*. Wi-Fi lives over the photo
            now, so this line carries the area plus the readiness chip, which
            still needs width and therefore returns at 17rem of card width. */}
        <p className="flex min-w-0 items-center gap-1.5 text-[12px] leading-tight text-[#53635D] @min-[17rem]:text-[13px]">
          <span className="truncate">{locationLabel}</span>
          {readyLabel && (
            <span className="ml-auto hidden shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium leading-none text-emerald-700 @min-[17rem]:inline-flex">
              <CalendarCheck className="h-3 w-3 shrink-0" />
              <span className="whitespace-nowrap">{readyLabel}</span>
            </span>
          )}
        </p>

        {/* Row 3 — the facts that decide "does this fit me and my work": what
            the place is, how many it sleeps, and which work setup it really
            has. Type and capacity are always on; the sleeping configuration and
            the setup icons return at 17rem, the work-ready verdict at 23rem.
            Gaps are tightened to gap-x-1 / px-1.5 on purpose: measured in the
            widest fallback font this row needs ~366px of the ~384px a desktop
            grid card has, so every pixel here is spoken for.
            Every value is declared data or nothing — no invented counts, no
            icon for an amenity this stay does not have. */}
        <p className="flex min-w-0 items-center gap-x-1 text-[12px] leading-tight text-[#53635D] @min-[17rem]:text-[13px]">
          <span className="min-w-0 truncate">
            {[typeLabel, guestsLabel].filter(Boolean).join(' · ')}
          </span>
          {sleepLabel && (
            <span className="hidden shrink-0 items-center gap-0.5 @min-[17rem]:inline-flex">
              <span aria-hidden="true">·</span>
              {sleepLabel}
            </span>
          )}
          {workSignals.length > 0 && (
            <span className="hidden shrink-0 items-center gap-0.5 @min-[17rem]:inline-flex">
              <span aria-hidden="true">·</span>
              {workSignals.map(({ Icon, vi, en }) => (
                <Icon
                  key={en}
                  role="img"
                  aria-label={isVi ? vi : en}
                  className="h-3.5 w-3.5 shrink-0 text-[#164E3F]"
                />
              ))}
            </span>
          )}
          {workReadyLabel && (
            <span className="hidden shrink-0 items-center gap-1 rounded-full bg-[#F2EDE3] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[#164E3F] @min-[23rem]:inline-flex">
              <Briefcase className="h-3 w-3 shrink-0" />
              {workReadyLabel}
            </span>
          )}
        </p>

        {/* Row 4 — price on the left, rating star on the right, on ONE row at
            every width, and the price NEVER appears without its basis: this is
            a weekly and monthly product, so a bare "4.928.000 ₫" on a rail card
            reads as a nightly rate and misleads. Below 17rem the basis shortens
            to "/7 đêm" and the type drops a point instead of disappearing; the
            monthly total returns at 24rem — measured, not rounded down: this
            row needs ~371px in the widest fallback font, so at 23rem (368px) it
            used to eat its own basis. 24rem is the first width where it fits. The deal percentage lives over the photo, so the
            ordinary week-vs-month step can never pose as a discount here. */}
        <div className="mt-auto flex items-baseline justify-between gap-1.5 overflow-hidden pt-0.5">
          <p className="flex min-w-0 items-baseline gap-x-1">
            {stay.weekDisplayVnd > 0 && (
              <>
                <span className="shrink-0 text-[13px] font-bold leading-tight text-[#17221E] @min-[17rem]:text-[16px]">
                  {formatMoney(stay.weekDisplayVnd)}
                </span>
                {/* The basis is content, not decoration: two spellings of one
                    fact, one per width, never both at once. */}
                <span className="shrink-0 text-[11px] leading-tight text-[#53635D] @min-[17rem]:hidden">
                  {isVi ? '/7 đêm' : '/7 nights'}
                </span>
                <span className="hidden shrink-0 text-[12px] leading-tight text-[#53635D] @min-[17rem]:inline">
                  {isVi ? '/ 7 đêm' : '/ 7 nights'}
                </span>
              </>
            )}
            {stay.monthDisplayVnd > 0 && (
              <span className="hidden min-w-0 items-baseline gap-x-1 text-[12px] leading-tight text-[#53635D] @min-[24rem]:flex">
                {/* min-w-0 on the flex item too, or a long total (a 12-digit VND
                    month) refuses to shrink and overflows the card instead of
                    ellipsising — the whole reason this tier is measured. */}
                <span className="min-w-0 truncate">
                  {formatMoney(stay.monthDisplayVnd)} {isVi ? '/30 đêm' : '/30 nights'}
                </span>
              </span>
            )}
          </p>
          {cardRating !== null && (
            <span
              title={cardRatingSource}
              className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium leading-tight text-[#17221E]"
            >
              <Star className="h-3.5 w-3.5" fill="#17221E" />
              {cardRating.toFixed(1)}
              {cardRatingCount !== null && cardRatingCount > 0 && (
                <span className="hidden font-normal text-[#53635D] @min-[17rem]:inline">
                  ({cardRatingCount})
                </span>
              )}
            </span>
          )}
        </div>
      </Link>
    </article>
  );
}
