'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { normalizePlaceExploreGroup, type Locale } from '@/lib/i18n';
import type { CoworkingSpot, LocalDiscoveryPlace } from '@/modules/catalog';
import { LocalPlaceCard } from './LocalPlaceCard';
import { LocalPlaceDetailModal } from './LocalPlaceDetailModal';
import { Rail } from './Rail';

const CATEGORY_TABS: Array<{
  key: string;
  labelEn: string;
  labelVi: string;
}> = [
  { key: 'all', labelEn: 'All places', labelVi: 'Tất cả' },
  { key: 'food', labelEn: 'Food & Restaurants', labelVi: 'Ẩm thực & Nhà hàng' },
  { key: 'coffee', labelEn: 'Coffee & Cafés', labelVi: 'Cà phê' },
  { key: 'attractions', labelEn: 'Attractions', labelVi: 'Điểm tham quan' },
  { key: 'experiences', labelEn: 'Local Experiences', labelVi: 'Trải nghiệm bản địa' },
  { key: 'things_to_do', labelEn: 'Things to Do', labelVi: 'Hoạt động' },
  { key: 'entertainment', labelEn: 'Entertainment', labelVi: 'Giải trí' },
  { key: 'shopping', labelEn: 'Shopping', labelVi: 'Mua sắm' },
  { key: 'wellness', labelEn: 'Wellness & Fitness', labelVi: 'Sức khỏe & Thể thao' },
  { key: 'coworking', labelEn: 'Coworking', labelVi: 'Coworking' },
  { key: 'essentials', labelEn: 'Daily Essentials', labelVi: 'Tiện ích thiết yếu' },
];

export function StayNeighborhoodExplore({
  destinationSlug,
  destinationName,
  areaLabel,
  localPlaces,
  nearbyCoworking,
  locale,
}: {
  destinationSlug: string;
  destinationName: string;
  /** The allowlisted area label (card-location), not the raw neighbourhood. */
  areaLabel: string;
  localPlaces: LocalDiscoveryPlace[];
  nearbyCoworking: CoworkingSpot[];
  locale: Locale;
}) {
  const isVi = locale === 'vi';
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [activePlace, setActivePlace] = useState<LocalDiscoveryPlace | null>(null);

  const combinedPlaces = useMemo<LocalDiscoveryPlace[]>(() => {
    // Punctuation/diacritic-insensitive key so legacy entries dedupe against
    // converted places ("Enouvo Space An Thuong" vs "Enouvo Space — An Thuong").
    const norm = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const base = [...localPlaces];
    const existingKeys = new Set(base.map((p) => norm(p.name)));

    nearbyCoworking.forEach((cw, idx) => {
      const normalized = norm(cw.name);
      if (!normalized || existingKeys.has(normalized)) return;
      // Prefix guard for near-duplicates like "Enouvo Space" vs the full name.
      const duplicatePrefix = base.some((p) => {
        const key = norm(p.name);
        return key.includes(normalized) || normalized.includes(key);
      });
      if (duplicatePrefix) return;

      // Legacy fallback card — honest empties only: no invented price levels,
      // and never claimed as verified (data is host-declared, unconverted).
      const distanceLabel =
        typeof cw.distanceKm === 'number' && cw.distanceKm > 0
          ? `${String(cw.distanceKm).replace('.', ',')} km`
          : '';
      base.push({
        id: `cw-spot-${idx}`,
        slug: `coworking-${idx}`,
        name: cw.name,
        category: 'coworking',
        address: areaLabel || destinationName,
        lat: null,
        lng: null,
        priceRange: cw.dayPassVnd === 0 ? (isVi ? 'Miễn phí' : 'Free') : '',
        openingHours: '',
        descriptionEn: cw.noteEn,
        descriptionVi: cw.noteVi,
        imageUrl: '',
        neighborhoodNameEn: areaLabel || null,
        neighborhoodNameVi: areaLabel || null,
        verificationStatus: 'unverified',
        distanceLabel,
        rating: null,
        reviewCount: null,
      });
    });

    return base;
  }, [destinationName, isVi, localPlaces, nearbyCoworking, areaLabel]);

  const availableTabs = useMemo(() => {
    const groupsPresent = new Set(
      combinedPlaces.map((p) => normalizePlaceExploreGroup(p.category))
    );
    return CATEGORY_TABS.filter(
      (tab) => tab.key === 'all' || groupsPresent.has(tab.key)
    );
  }, [combinedPlaces]);

  const filtered = useMemo(() => {
    if (selectedGroup === 'all') return combinedPlaces;
    return combinedPlaces.filter(
      (p) => normalizePlaceExploreGroup(p.category) === selectedGroup
    );
  }, [combinedPlaces, selectedGroup]);

  if (combinedPlaces.length === 0) return null;

  return (
    <section className="py-10">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight text-[#17221E] sm:text-[24px]">
            {isVi ? 'Khám phá quanh khu vực' : 'Explore the neighborhood'}
          </h2>
          <p className="mt-1 text-sm text-[#53635D]">
            {isVi
              ? `Ẩm thực, quán cà phê, điểm tham quan và nhịp sống địa phương quanh ${areaLabel || destinationName}.`
              : `Dining, cafés, sights, and daily essentials around ${areaLabel || destinationName}.`}
          </p>
        </div>

        <Link
          href={`/destinations/${destinationSlug}`}
          className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#164E3F] hover:underline"
        >
          {isVi ? `Cẩm nang ${destinationName}` : `Explore ${destinationName}`}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {/* Category Filter Tabs */}
      {availableTabs.length > 2 && (
        <div className="mt-5 flex items-center gap-2 overflow-x-auto pb-2">
          {availableTabs.map((tab) => {
            const active = selectedGroup === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSelectedGroup(tab.key)}
                className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#17221E] text-white'
                    : 'border border-[#E5DFD3] bg-white text-[#53635D] hover:border-[#17221E]/40 hover:text-[#17221E]'
                }`}
              >
                {isVi ? tab.labelVi : tab.labelEn}
              </button>
            );
          })}
        </div>
      )}

      {/* Horizontal rail (app-standard): swipe through every filtered place
          instead of a paginated grid + "show all" toggle. */}
      <div className="mt-6">
        <Rail
          ariaLabel={
            isVi
              ? `Địa điểm quanh ${areaLabel || destinationName}`
              : `Places around ${areaLabel || destinationName}`
          }
        >
          {filtered.map((pl) => (
            <LocalPlaceCard
              key={pl.id}
              place={pl}
              locale={locale}
              onOpen={() => setActivePlace(pl)}
            />
          ))}
        </Rail>
      </div>

      {activePlace && (
        <LocalPlaceDetailModal
          place={activePlace}
          locale={locale}
          onClose={() => setActivePlace(null)}
        />
      )}
    </section>
  );
}
