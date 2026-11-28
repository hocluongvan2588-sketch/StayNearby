'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  ShieldCheck,
  Star,
  Wifi,
} from 'lucide-react';
import { formatCountNoun, formatPropertyTypeLabel } from '@/lib/i18n';
import type { StayCardItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';

/**
 * Minimal, consistent stay card (Airbnb/Booking-informed, mobile-first):
 * photo first, title up to two lines, labelled ratings, short address,
 * desktop-only type/capacity, and the7-night price leading over the
 * 30-night rate. No amenity/trust chips (they live on the detail page)
 * and no discount badge for the ordinary week-vs-month price step.
 */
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

  // Short address: locality only, then a compact city label
  // ("Thảo Điền, TP.HCM"). Display-only; no data or pricing changes.
  const neighborhoodRaw = (isVi ? stay.neighborhoodVi : stay.neighborhoodEn) ?? '';
  const destinationName = isVi ? stay.destinationNameVi : stay.destinationNameEn;
  const cityLabel = /hồ chí minh|ho chi minh/i.test(destinationName)
    ? isVi
      ? 'TP.HCM'
      : 'HCMC'
    : destinationName;
  const locality = neighborhoodRaw.split(',')[0]?.trim() ?? '';
  const locationLabel =
    locality && !cityLabel.toLowerCase().includes(locality.toLowerCase())
      ? `${locality}, ${cityLabel}`
      : locality || cityLabel;

  // Desktop meta line: property type + capacity only. Amenities, badges and
  // cancellation terms are detail-page material, not card noise.
  const metaBits: string[] = [formatPropertyTypeLabel(stay.propertyType, locale)];
  if (stay.maxGuests > 0) {
    metaBits.push(
      formatCountNoun(stay.maxGuests, 'guest', 'guests', 'khách', locale)
    );
  }

  // Ratings: VietNomad and Google side by side, each labelled with its
  // source so the two scores are never conflated. Counts live on detail.
  const hasVietNomadRating =
    stay.guestReviewsCount > 0 && stay.guestReviewsAvg !== null;
  const hasGoogleRating =
    stay.googleReviewCount !== null &&
    stay.googleReviewCount > 0 &&
    stay.googleRating !== null;

  // Wi-Fi badge: only a real declared/measured speed, never0 or assumed.
  const wifiSpeed =
    stay.wifiDownloadMbps !== null && stay.wifiDownloadMbps > 0
      ? stay.wifiDownloadMbps
      : null;

  async function handleSaveToggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) {
      window.location.assign(`/login?next=/stays/${stay.slug}`);
      return;
    }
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

  return (
    <article className="group flex flex-col">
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
        className="mt-3 flex flex-1 flex-col space-y-1.5"
      >
        {/* Title: fully readable, capped at two lines */}
        <h3 className="line-clamp-2 text-[16px] font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F]">
          {title}
        </h3>

        {/* Ratings, each source clearly labelled */}
        {(hasVietNomadRating || hasGoogleRating) && (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] text-[#53635D]">
            {hasVietNomadRating && (
              <span className="inline-flex items-center gap-1">
                <Star
                  className="h-3.5 w-3.5 shrink-0 text-[#17221E]"
                  fill="#17221E"
                />
                <span className="font-semibold text-[#17221E]">
                  {stay.guestReviewsAvg!.toFixed(1)}
                </span>
                <span>VietNomad</span>
              </span>
            )}
            {hasGoogleRating && (
              <span className="inline-flex items-center gap-1">
                <Star
                  className="h-3.5 w-3.5 shrink-0 text-[#A67C2E]"
                  fill="#A67C2E"
                />
                <span className="font-semibold text-[#17221E]">
                  {stay.googleRating!.toFixed(1)}
                </span>
                <span>Google</span>
              </span>
            )}
          </div>
        )}

        {/* Short address */}
        {locationLabel && (
          <p className="line-clamp-1 text-[13px] text-[#53635D]">
            {locationLabel}
          </p>
        )}

        {/* Desktop keeps property type + capacity; phones drop them */}
        <p className="hidden truncate text-[13px] text-[#53635D] sm:block">
          {metaBits.join(' · ')}
        </p>

        {/* Price: the7-night rate leads, the30-night rate follows quieter */}
        <div className="mt-auto space-y-0.5 pt-1.5">
          {stay.weekDisplayVnd > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-[16px] font-semibold text-[#17221E]">
                {formatMoney(stay.weekDisplayVnd)}
              </span>
              <span className="text-[13px] text-[#53635D]">
                {isVi ? '/ 7 đêm' : '/ 7 nights'}
              </span>
            </div>
          )}
          {stay.monthDisplayVnd > 0 && (
            <p className="text-[13px] text-[#53635D]">
              {formatMoney(stay.monthDisplayVnd)}{' '}
              {isVi ? '/ 30 đêm' : '/ 30 nights'}
            </p>
          )}
        </div>
      </Link>
    </article>
  );
}
