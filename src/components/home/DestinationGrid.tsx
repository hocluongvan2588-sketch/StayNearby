import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { DestinationSummary } from '@/modules/catalog';
import type { Locale } from '@/lib/i18n';

/**
 * "Popular destinations" — landscape 3:2 posters with the city name and real
 * live-stay count underneath. Landscape + text-below keeps it visually distinct
 * from the portrait lifestyle tiles above it.
 */
export function DestinationGrid({
  destinations,
  locale,
}: {
  destinations: DestinationSummary[];
  locale: Locale;
}) {
  const isVi = locale === 'vi';
  if (destinations.length === 0) return null;

  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:gap-x-6 lg:grid-cols-3">
      {destinations.map((destination) => (
        <Link
          key={destination.id}
          href={`/destinations/${destination.slug}`}
          className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
        >
          <div className="relative aspect-[3/2] overflow-hidden rounded-2xl bg-[#F2EDE3]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={destination.heroImage}
              alt={isVi ? destination.nameVi : destination.nameEn}
              loading="lazy"
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
            />
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <h3 className="font-serif-display text-[17px] font-semibold text-[#17221E] group-hover:text-[#164E3F]">
              {isVi ? destination.nameVi : destination.nameEn}
            </h3>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-[#53635D] transition group-hover:text-[#164E3F]" />
          </div>
          <p className="mt-0.5 text-[13px] text-[#53635D]">
            {isVi ? destination.regionVi : destination.regionEn}
            {destination.liveStaysCount > 0
              ? ` · ${destination.liveStaysCount} ${
                  isVi ? 'chỗ ở' : destination.liveStaysCount === 1 ? 'stay' : 'stays'
                }`
              : ''}
          </p>
        </Link>
      ))}
    </div>
  );
}
