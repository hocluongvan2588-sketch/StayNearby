import Link from 'next/link';
import { MapPin, Star } from 'lucide-react';
import { formatPlaceCategoryLabel, type Locale } from '@/lib/i18n';
import type { LocalDiscoveryPlace } from '@/modules/catalog';

export interface LocalLifeItem extends LocalDiscoveryPlace {
  destinationSlug: string;
  destinationNameEn: string;
  destinationNameVi: string;
}

/**
 * "Local life" — compact horizontal cards (photo left, facts right) built from
 * verified Local Discovery places that already exist in the admin console.
 * Nothing is generated: if the table is empty the homepage hides this block.
 * Each card opens the destination page where the full place list lives.
 */
export function LocalLifeGrid({ places, locale }: { places: LocalLifeItem[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (places.length === 0) return null;

  return (
    <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
      {places.map((place) => {
        const description = isVi ? place.descriptionVi : place.descriptionEn;
        const destination = isVi ? place.destinationNameVi : place.destinationNameEn;
        return (
          <Link
            key={place.id}
            href={`/destinations/${place.destinationSlug}`}
            className="group flex gap-3.5 rounded-2xl border border-[#E5DFD3] bg-white p-3 transition hover:border-[#164E3F]/30 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#164E3F] sm:gap-4 sm:p-3.5"
          >
            {place.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={place.imageUrl}
                alt={place.name}
                loading="lazy"
                className="h-[88px] w-[88px] shrink-0 rounded-xl object-cover sm:h-24 sm:w-24"
              />
            ) : (
              <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center rounded-xl bg-[#FAF8F3] text-[#164E3F]/50 sm:h-24 sm:w-24">
                <MapPin className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase leading-snug tracking-[0.1em] text-[#A67C2E]">
                {formatPlaceCategoryLabel(place.category, locale)}
                <span className="text-[#B9AC96]"> · </span>
                <span className="text-[#53635D] normal-case tracking-normal">{destination}</span>
              </p>
              <h3 className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug text-[#17221E] group-hover:text-[#164E3F]">
                {place.name}
              </h3>
              {description ? (
                <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-[#53635D]">{description}</p>
              ) : null}
              {place.rating !== null ? (
                <p className="mt-1.5 flex items-center gap-1 text-[12px] font-medium text-[#53635D]">
                  <Star className="h-3.5 w-3.5 fill-[#E6B87A] text-[#E6B87A]" />
                  {place.rating.toFixed(1)}
                  {place.reviewCount ? ` · ${place.reviewCount}` : ''}
                </p>
              ) : null}
            </div>
          </Link>
        );
      })}
    </div>
  );
}
