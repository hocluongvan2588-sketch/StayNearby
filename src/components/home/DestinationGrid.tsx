import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { DestinationSummary } from '@/modules/catalog';
import type { Locale } from '@/lib/i18n';

/**
 * "Popular destinations" — Grid two columns on mobile.
 * Images 4:3 ratio. Clear destination name.
 * Priority: first 4 destinations + "See all" link.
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

  // Priority: first 4 destinations
  const displayDestinations = destinations.slice(0, 4);

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 lg:grid-cols-3">
      {displayDestinations.map((destination) => (
        <Link
          key={destination.id}
          href={`/destinations/${destination.slug}`}
          className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
        >
          <div className="relative aspect-[4/3] overflow-hidden rounded-[12px] bg-[#F2EDE3]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={destination.heroImage}
              alt={isVi ? destination.nameVi : destination.nameEn}
              loading="lazy"
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
            />
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-1">
            <h3 className="font-serif-display text-[14px] font-semibold text-[#17221E] group-hover:text-[#164E3F] line-clamp-2">
              {isVi ? destination.nameVi : destination.nameEn}
            </h3>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#53635D] transition group-hover:text-[#164E3F]" />
          </div>
          {/* No long description, just name and maybe region/count if needed, but prompt says: "Tên điểm đến rõ ràng, dễ đọc. Không thêm mô tả dài." */}
          <p className="mt-0.5 text-[11px] text-[#53635D] line-clamp-1">
            {isVi ? destination.regionVi : destination.regionEn}
          </p>
        </Link>
      ))}
      
      {/* Path to see all */}
      {destinations.length > 4 && (
        <Link
          href="/destinations"
          className="col-span-2 flex items-center justify-center gap-1.5 rounded-[12px] border border-[#E5DFD3] bg-[#FAF8F3] py-3 text-[13px] font-semibold text-[#17221E] transition hover:bg-[#E7F1EC]"
        >
          {isVi ? 'Xem tất cả điểm đến' : 'See all destinations'}
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}
