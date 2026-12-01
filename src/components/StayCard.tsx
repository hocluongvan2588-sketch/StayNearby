'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Heart,
  Home,
  MapPin,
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
 * Minimal, consistent stay card (Airbnb/Booking-informed, mobile-first):
 * photo first, then a body that fills the card's whole width — one truncated
 * title line with the VietNomad rating star holding its right end, one line
 * for area · type · capacity, and under a hairline rule the price on the left
 * with the readiness pill on the right, so neither side is dead space. The
 * star shows exactly the number the `rating_desc` sort ranks on: VietNomad
 * guest reviews first, the Google score as a fallback for a stay with no
 * internal review yet (never a link out). No amenity/trust chips (they live on
 * the detail page) and no discount badge for the ordinary week-vs-month price
 * step. Widths are the card's own (container queries), not the viewport's: the
 * same component is 154px wide in a phone rail and 380px wide in a desktop
 * grid, and only the wide one has room for the two-column price row.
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
  // cannot find the building on a map and book around the platform. The detail
  // page and the booking still carry the full address.
  const locationLabel = formatCardLocation(stay, locale);

  // Same line, after the area: property type and capacity in the short card
  // wording. Amenities, badges, floor area and cancellation terms are
  // detail-page material — a card that lists everything reads as nothing.
  const typeLabel = formatPropertyTypeShortLabel(stay.propertyType, locale);
  const guestsLabel =
    stay.maxGuests > 0
      ? formatCountNoun(stay.maxGuests, 'guest', 'guests', 'khách', locale)
      : '';

  // Readiness earns a pill only when the calendar proves a full minimum stay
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

  // VietNomad's own5-point rating, averaged from published guest reviews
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

  // Wi-Fi badge: only a real declared/measured speed, never0 or assumed.
  const wifiSpeed =
    stay.wifiDownloadMbps !== null && stay.wifiDownloadMbps > 0
      ? stay.wifiDownloadMbps
      : null;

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
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#F2EDE3]">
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
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-black/10" />
        </Link>

        {/* Controls: arrows scroll the strip, dots jump to a photo —
            swipe itself is handled natively by the scroll container. */}
        {photos.length > 1 && (
          <>
            <button
              type="button"
              aria-label={isVi ? 'Ảnh trước' : 'Previous photo'}
              onClick={() => {
                const el = scrollRef.current;
                if (!el) return;
                el.scrollBy({ left: -el.clientWidth, behavior: 'smooth' });
              }}
              className="absolute left-2 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#17221E] shadow-sm opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={isVi ? 'Ảnh tiếp theo' : 'Next photo'}
              onClick={() => {
                const el = scrollRef.current;
                if (!el) return;
                el.scrollBy({ left: el.clientWidth, behavior: 'smooth' });
              }}
              className="absolute right-11 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#17221E] shadow-sm opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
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
          </>
        )}

        {/* Top-left: Wi-Fi speed badge (intentional exception to the
            no-badge rule — a VietNomad signature attribute) */}
        {wifiSpeed !== null && (
          <span className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
            <Wifi className="h-3.5 w-3.5" />
            {wifiSpeed} Mbps
            {stay.isWifiVerified && (
              <ShieldCheck className="h-3.5 w-3.5" aria-label="Verified" />
            )}
          </span>
        )}

        {/* Top-right: save (heart, app-standard) */}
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

        {/* Bottom-left: curated, real promotions only — never the ordinary
            week-vs-month price step rendered as a fake markdown. */}
        {stay.isDealFeatured && (
          <span className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center rounded-full bg-[#C25E28] px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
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

      <Link
        href={`/stays/${stay.slug}`}
        className="mt-3 flex flex-1 flex-col gap-1.5"
      >
        {/* Title: exactly one line, so a stray word no longer wraps and pushes
            this card taller than its neighbours, with the rating star holding
            the right end of that same line. */}
        <div className="flex items-center justify-between gap-2">
          <h3 className="line-clamp-1 min-w-0 flex-1 text-[15px] font-semibold leading-tight text-[#17221E] transition group-hover:text-[#164E3F]">
            {title}
          </h3>
          {cardRating !== null && (
            <span
              title={cardRatingSource}
              className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium leading-tight text-[#17221E]"
            >
              <Star className="h-3.5 w-3.5" fill="#17221E" />
              {cardRating.toFixed(1)}
              {cardRatingCount !== null && cardRatingCount > 0 && (
                <span className="font-normal text-[#53635D]">
                  ({cardRatingCount})
                </span>
              )}
            </span>
          )}
        </div>

        {/* Area · type · capacity on one line behind 14px icons. The area
            truncates first so the type and capacity stay whole, and a narrow
            rail card keeps the area alone — the one part worth its pixels. */}
        <p className="flex min-w-0 items-center gap-1 text-[12px] leading-tight text-[#53635D] @min-[19rem]:text-[13px]">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{locationLabel}</span>
          {typeLabel && (
            <span className="hidden min-w-0 shrink items-center gap-1 @min-[19rem]:flex">
              <span aria-hidden="true" className="shrink-0">
                ·
              </span>
              <Home className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{typeLabel}</span>
            </span>
          )}
          {guestsLabel && (
            <span className="hidden shrink-0 items-center gap-1 @min-[19rem]:flex">
              <span aria-hidden="true" className="shrink-0">
                ·
              </span>
              {guestsLabel}
            </span>
          )}
        </p>

        {/* Price on the left, readiness on the right, under a hairline rule:
            both halves of the card carry weight and the pill sits level with
            the7-night rate. Under 19rem of card width two columns would squeeze
            the price, so they stack instead. */}
        <div className="mt-auto border-t border-[#E5DFD3] pt-2.5">
          <div className="flex flex-col items-start gap-1.5 @min-[19rem]:flex-row @min-[19rem]:items-start @min-[19rem]:justify-between @min-[19rem]:gap-2">
            <div className="min-w-0 space-y-0.5">
              {stay.weekDisplayVnd > 0 && (
                <p className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-[16px] font-bold leading-tight text-[#17221E] @min-[19rem]:text-[17px]">
                    {formatMoney(stay.weekDisplayVnd)}
                  </span>
                  <span className="text-[12px] text-[#53635D]">
                    {isVi ? '/ 7 đêm' : '/ 7 nights'}
                  </span>
                </p>
              )}
              {stay.monthDisplayVnd > 0 && (
                <p className="text-[12px] leading-tight text-[#53635D]">
                  {formatMoney(stay.monthDisplayVnd)}{' '}
                  {isVi ? '/ 30 đêm' : '/ 30 nights'}
                </p>
              )}
            </div>

            {readyLabel && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-medium leading-none text-emerald-700">
                <CalendarCheck className="h-3 w-3 shrink-0" />
                <span className="whitespace-nowrap">{readyLabel}</span>
              </span>
            )}
          </div>
        </div>
      </Link>
    </article>
  );
}
