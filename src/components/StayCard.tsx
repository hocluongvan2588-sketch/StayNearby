'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Heart,
  ShieldCheck,
  Star,
  Wifi,
} from 'lucide-react';
import { formatCardLocation } from '@/lib/card-location';
import type { StayCardItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';
import { useAuthedAction } from './AuthProvider';

/**
 * Airbnb-form stay card (mobile-first): a SQUARE photo with a generous corner
 * radius and nothing laid over it but the save heart and the carousel dots,
 * then a three-line body — title, area, price — because a card that lists
 * everything reads as nothing.
 *
 *  - line 1: the host-written title, one line;
 *  - line 2: the card-safe area label (`formatCardLocation`: the city or the
 *    broadest allowlisted area, never the ward or street), which is the only
 *    location truth a pre-booking card may carry;
 *  - line 3: the weekly rate with the deal percentage inline, and the rating
 *    star holding the right end — price and rating share one line exactly like
 *    the Airbnb app's "575.626 ₫ cho 2 đêm · ★ 4,84".
 *
 * The star shows exactly the number the `rating_desc` sort ranks on: VietNomad
 * guest reviews first, the Google score as a fallback for a stay with no
 * internal review yet (never a link out). Wi-Fi speed, the monthly rate and the
 * readiness pill are real signals but they need width, so they return at 19rem
 * of CARD width (container queries, not viewport): a phone rail card is ~154px
 * and stays three quiet lines, a desktop grid card is ~380px and reads richer.
 * Property type, capacity, amenities and cancellation terms are detail-page
 * material. No discount badge for the ordinary week-vs-month price step — only
 * curated promotions earn the inline percentage.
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

  // Same line, after the area: Wi-Fi speed is a VietNomad signature, but it is
  // body text now, not a badge over the photo. Amenities, badges, floor area,
  // property type, capacity and cancellation terms are detail-page material —
  // a card that lists everything reads as nothing.
  const wifiSpeed =
    stay.wifiDownloadMbps !== null && stay.wifiDownloadMbps > 0
      ? stay.wifiDownloadMbps
      : null;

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

        {/* Top-right: save (heart, app-standard) — the ONE control over the
            photo. Wi-Fi speed and the deal percentage used to sit here as
            badges; both moved into the body so the image reads as a photo,
            not a sticker sheet. */}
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
        {/* Line 1 — the host's own title, exactly one line, so a stray word no
            longer wraps and pushes this card taller than its neighbours. */}
        <h3 className="line-clamp-1 min-w-0 text-[15px] font-medium leading-snug text-[#17221E] transition group-hover:text-[#164E3F]">
          {title}
        </h3>

        {/* Line 2 — the area, and nothing finer: formatCardLocation returns the
            broadest label a pre-booking card may show, never the ward, street
            or hill stored in stays.neighborhood_*. Wi-Fi speed and the
            readiness pill join this line only where the card is wide enough to
            carry them without crowding the area out. */}
        <p className="flex min-w-0 items-center gap-1.5 text-[12px] leading-tight text-[#53635D] @min-[19rem]:text-[13px]">
          <span className="truncate">{locationLabel}</span>
          {wifiSpeed !== null && (
            <span className="hidden shrink-0 items-center gap-1 @min-[19rem]:inline-flex">
              <span aria-hidden="true">·</span>
              <Wifi className="h-3 w-3 shrink-0" />
              {wifiSpeed} Mbps
              {stay.isWifiVerified && (
                <ShieldCheck className="h-3 w-3 shrink-0" aria-label="Verified" />
              )}
            </span>
          )}
          {readyLabel && (
            <span className="ml-auto hidden shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium leading-none text-emerald-700 @min-[19rem]:inline-flex">
              <CalendarCheck className="h-3 w-3 shrink-0" />
              <span className="whitespace-nowrap">{readyLabel}</span>
            </span>
          )}
        </p>

        {/* Line 3 — price on the left, rating on the right, one line, like the
            Airbnb app's "575.626 ₫ cho 2 đêm · ★ 4,84". A curated promotion
            leads the price in clay; the ordinary week-vs-month step never
            masquerades as a discount. The monthly rate needs width, so it
            returns at 19rem of card width. */}
        <div className="mt-auto flex items-baseline justify-between gap-2 pt-0.5">
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            {stay.isDealFeatured && stay.dealSavingsPct > 0 && (
              <span className="shrink-0 text-[12px] font-semibold text-[#C25E28]">
                −{stay.dealSavingsPct}%
              </span>
            )}
            {stay.weekDisplayVnd > 0 && (
              <>
                <span className="text-[15px] font-bold leading-tight text-[#17221E] @min-[19rem]:text-[16px]">
                  {formatMoney(stay.weekDisplayVnd)}
                </span>
                <span className="shrink-0 text-[12px] text-[#53635D]">
                  {isVi ? '/ 7 đêm' : '/ 7 nights'}
                </span>
              </>
            )}
            {stay.monthDisplayVnd > 0 && (
              <span className="hidden shrink-0 items-baseline gap-x-1.5 text-[12px] leading-tight text-[#53635D] @min-[19rem]:inline-flex">
                <span aria-hidden="true">·</span>
                {formatMoney(stay.monthDisplayVnd)} {isVi ? '/ 30 đêm' : '/ 30 nights'}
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
                <span className="hidden font-normal text-[#53635D] @min-[19rem]:inline">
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
