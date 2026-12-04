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
 * radius, then a three-line body — title, area, price — because a card that
 * lists everything reads as nothing.
 *
 * Over the photo, stacked in ONE column at the top-left: the measured Wi-Fi
 * speed (the VietNomad signature attribute) and, under it, a curated promotion
 * percentage. They stack instead of taking the bottom-left corner because the
 * carousel dots own the bottom edge — at rail width (~154px) a bottom-left
 * badge and centred dots would land on each other. The save heart stays the
 * only control over the image; both badges ignore pointer events.
 *
 *  - line 1: the host-written title, one line;
 *  - line 2: the card-safe area label (`formatCardLocation`: the city or the
 *    broadest allowlisted area, never the ward or street), which is the only
 *    location truth a pre-booking card may carry, plus the readiness chip;
 *  - line 3: the weekly rate on the left and the rating star on the right, on
 *    ONE row at every width — the row a guest compares cards on.
 *
 * The star shows exactly the number the `rating_desc` sort ranks on: VietNomad
 * guest reviews first, the Google score as a fallback for a stay with no
 * internal review yet (never a link out). Width is the CARD's own (container
 * queries, not the viewport): a phone rail card is ~154px and shows rate + star
 * alone, at 19rem the "/ 7 đêm" basis and the readiness chip join, at 23rem the
 * monthly rate as well — a desktop grid card is ~380px. Suffixes earn
 * breakpoints rather than wrapping, because a price that wraps under its own
 * star reads as two facts instead of one. Property type, capacity, amenities
 * and cancellation terms are detail-page material, and the ordinary
 * week-vs-month price step never masquerades as a discount: only curated
 * promotions earn a percentage.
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

        {/* Over the photo, top-left: the two signals a guest scans for before
            reading a word — measured Wi-Fi (the VietNomad signature) and a
            curated promotion. They stack in ONE column so the bottom edge stays
            free for the carousel dots: at rail width (~154px) a bottom-left
            badge and the centred dots land on top of each other. The column is
            width-capped so it can never run into the save heart, and the speed
            truncates rather than pushing the badge wider. */}
        {(wifiSpeed !== null || stay.isDealFeatured) && (
          <div className="pointer-events-none absolute left-2.5 top-2.5 flex max-w-[calc(100%-4.25rem)] flex-col items-start gap-1.5">
            {wifiSpeed !== null && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
                <Wifi className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{wifiSpeed} Mbps</span>
                {stay.isWifiVerified && (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-label="Verified" />
                )}
              </span>
            )}
            {/* Curated, real promotions only — never the ordinary week-vs-month
                price step rendered as a fake markdown. */}
            {stay.isDealFeatured && (
              <span className="inline-flex max-w-full items-center rounded-full bg-[#C25E28] px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
                {stay.dealSavingsPct > 0
                  ? isVi
                    ? `Giảm ${stay.dealSavingsPct}%`
                    : `Save ${stay.dealSavingsPct}%`
                  : isVi
                    ? 'Ưu đãi'
                    : 'Deal'}
              </span>
            )}
          </div>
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
        {/* Line 1 — the host's own title, exactly one line, so a stray word no
            longer wraps and pushes this card taller than its neighbours. */}
        <h3 className="line-clamp-1 min-w-0 text-[15px] font-medium leading-snug text-[#17221E] transition group-hover:text-[#164E3F]">
          {title}
        </h3>

        {/* Line 2 — the area, and nothing finer: formatCardLocation returns the
            broadest label a pre-booking card may show, never the ward, street
            or hill stored in stays.neighborhood_*. Wi-Fi lives over the photo
            now, so this line carries the area plus the readiness chip, which
            still needs width and therefore returns at 19rem of card width. */}
        <p className="flex min-w-0 items-center gap-1.5 text-[12px] leading-tight text-[#53635D] @min-[19rem]:text-[13px]">
          <span className="truncate">{locationLabel}</span>
          {readyLabel && (
            <span className="ml-auto hidden shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium leading-none text-emerald-700 @min-[19rem]:inline-flex">
              <CalendarCheck className="h-3 w-3 shrink-0" />
              <span className="whitespace-nowrap">{readyLabel}</span>
            </span>
          )}
        </p>

        {/* Line 3 — price on the left, rating star on the right, and the two
            MUST share one row at every card width: this is the line a guest
            compares cards on, so nothing here may wrap under itself. The row
            stays honest by giving the suffixes breakpoints instead of letting
            them wrap — a rail card (~154px) shows rate + star alone, at 19rem
            the "/ 7 đêm" basis joins, and at 23rem there is finally room for the
            monthly rate, which truncates rather than pushing the star off the
            row. The deal percentage lives over the photo now, so the ordinary
            week-vs-month price step can never masquerade as a discount here. */}
        <div className="mt-auto flex items-baseline justify-between gap-2 pt-0.5">
          <p className="flex min-w-0 items-baseline gap-x-1.5">
            {stay.weekDisplayVnd > 0 && (
              <>
                <span className="shrink-0 text-[15px] font-bold leading-tight text-[#17221E] @min-[19rem]:text-[16px]">
                  {formatMoney(stay.weekDisplayVnd)}
                </span>
                <span className="hidden shrink-0 text-[12px] text-[#53635D] @min-[19rem]:inline">
                  {isVi ? '/ 7 đêm' : '/ 7 nights'}
                </span>
              </>
            )}
            {stay.monthDisplayVnd > 0 && (
              <span className="hidden min-w-0 items-baseline gap-x-1.5 text-[12px] leading-tight text-[#53635D] @min-[23rem]:flex">
                <span aria-hidden="true" className="shrink-0">
                  ·
                </span>
                <span className="truncate">
                  {formatMoney(stay.monthDisplayVnd)} {isVi ? '/ 30 đêm' : '/ 30 nights'}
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
