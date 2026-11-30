import Link from 'next/link';
import { formatPlaceCategoryLabel, type Locale } from '@/lib/i18n';
import type { LocalDiscoveryPlace } from '@/modules/catalog';

export interface LocalLifeItem extends LocalDiscoveryPlace {
  destinationSlug: string;
  destinationNameEn: string;
  destinationNameVi: string;
}

/**
 * "Local life" — an editorial mosaic over verified Local Discovery places.
 *
 * No cards, no borders, no thumbnails: a wide lead photo, a companion beside
 * it and three supports underneath, each with the place name in the display
 * serif, its category and city as an eyebrow, and a two-line description. The
 * shape is editorial rather than a product grid, so this block stops looking
 * like a second stay list.
 *
 * Nothing is generated: places come from the admin console, and a block with no
 * verified place hides entirely. Each photo opens its destination page, where
 * the full local list lives.
 */
export function LocalLifeGrid({ places, locale }: { places: LocalLifeItem[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (places.length === 0) return null;

  return (
    <div className="grid gap-x-5 gap-y-9 sm:grid-cols-2 lg:grid-cols-12">
      {places.map((place, index) => {
        const lead = index < 2;
        const description = isVi ? place.descriptionVi : place.descriptionEn;
        const destination = isVi ? place.destinationNameVi : place.destinationNameEn;
        const span = lead ? (index === 0 ? 'lg:col-span-7' : 'lg:col-span-5') : 'lg:col-span-4';
        const media = lead
          ? 'aspect-[4/3] lg:aspect-auto lg:h-[380px]'
          : 'aspect-[4/3] lg:aspect-auto lg:h-[290px]';

        return (
          <Link
            key={place.id}
            href={`/destinations/${place.destinationSlug}`}
            className={`group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F] ${span}`}
          >
            <div className={`relative overflow-hidden rounded-2xl bg-[#F2EDE3] ${media}`}>
              {place.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={place.imageUrl}
                  alt={place.name}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
              ) : null}
            </div>

            <p className="mt-3.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A67C2E]">
              {formatPlaceCategoryLabel(place.category, locale)}
              <span aria-hidden className="px-1.5 text-[#B9AC96]">
                ·
              </span>
              <span className="normal-case tracking-normal text-[#53635D]">{destination}</span>
              {place.rating !== null ? (
                <span className="normal-case tracking-normal text-[#53635D]">
                  <span aria-hidden className="px-1.5 text-[#B9AC96]">
                    ·
                  </span>
                  {place.rating.toFixed(1)}
                </span>
              ) : null}
            </p>

            <h3
              className={`mt-1.5 font-serif-display font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F] ${
                lead ? 'text-[19px] sm:text-[22px]' : 'text-[17px] sm:text-[18px]'
              }`}
            >
              {place.name}
            </h3>

            {description ? (
              <p
                className={`mt-1.5 line-clamp-2 text-[#53635D] ${
                  lead ? 'text-[14px] leading-relaxed' : 'text-[13.5px] leading-relaxed'
                }`}
              >
                {description}
              </p>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
