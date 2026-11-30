import Link from 'next/link';
import { formatPlaceCategoryLabel, type Locale } from '@/lib/i18n';
import type { LocalDiscoveryPlace } from '@/modules/catalog';

export interface LocalLifeItem extends LocalDiscoveryPlace {
  destinationSlug: string;
  destinationNameEn: string;
  destinationNameVi: string;
}

/**
 * "Khám phá cuộc sống địa phương"
 * - One prominent location with large horizontal image.
 * - Remaining locations as small image carousel.
 * - Name and essential info. No extra card layers/borders/shadows.
 */
export function LocalLifeGrid({ places, locale }: { places: LocalLifeItem[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (places.length === 0) return null;

  const leadPlace = places[0];
  const restPlaces = places.slice(1);

  const description = isVi ? leadPlace.descriptionVi : leadPlace.descriptionEn;
  const destination = isVi ? leadPlace.destinationNameVi : leadPlace.destinationNameEn;
  const categoryLabel = formatPlaceCategoryLabel(leadPlace.category, locale);

  return (
    <div className="relative -mx-4 overflow-hidden sm:-mx-6 lg:-mx-8">
      {/* Lead place: Large horizontal image */}
      <div className="mx-4 mb-6 sm:mx-6 lg:mx-8">
        <Link
          href={`/destinations/${leadPlace.destinationSlug}`}
          className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
        >
          <div className="relative aspect-[2/1] md:aspect-[3/2] overflow-hidden rounded-[12px] bg-[#F2EDE3]">
            {leadPlace.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={leadPlace.imageUrl}
                alt={leadPlace.name}
                loading="lazy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
              />
            ) : null}
          </div>

          <div className="mt-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A67C2E]">
              {categoryLabel}
              <span aria-hidden className="px-1.5 text-[#B9AC96]">·</span>
              <span className="normal-case tracking-normal text-[#53635D]">{destination}</span>
            </p>
            <h3 className="mt-1 font-serif-display text-[17px] font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F]">
              {leadPlace.name}
            </h3>
            {description ? (
              <p className="mt-1 line-clamp-2 text-[13px] text-[#53635D]">
                {description}
              </p>
            ) : null}
          </div>
        </Link>
      </div>

      {/* Remaining locations: Small image carousel */}
      {restPlaces.length > 0 && (
        <div className="relative -mx-4 overflow-hidden sm:-mx-6 lg:-mx-8">
          <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 px-4 [scrollbar-width:none] sm:px-6 lg:px-8 [&::-webkit-scrollbar]:hidden">
            {restPlaces.map((place) => {
              const desc = isVi ? place.descriptionVi : place.descriptionEn;
              const dest = isVi ? place.destinationNameVi : place.destinationNameEn;
              const cat = formatPlaceCategoryLabel(place.category, locale);

              return (
                <Link
                  key={place.id}
                  href={`/destinations/${place.destinationSlug}`}
                  className="shrink-0 snap-start w-[45%] md:w-[30%] lg:w-[23%] flex flex-col"
                >
                  <div className="relative aspect-[4/3] overflow-hidden rounded-[12px] bg-[#F2EDE3]">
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
                  <div className="mt-2">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#A67C2E] line-clamp-1">
                      {cat} · {dest}
                    </p>
                    <h3 className="mt-0.5 font-serif-display text-[13px] font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F] line-clamp-1">
                      {place.name}
                    </h3>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
