import Link from 'next/link';
import type { Locale } from '@/lib/i18n';

export interface LifestyleTile {
  slug: string;
  nameEn: string;
  nameVi: string;
  heroImage: string;
  /** Live stays tagged with this lifestyle; omitted when zero. */
  stayCount: number;
}

/**
 * "Explore by lifestyle" — six tall 4:5 portraits.
 *
 * Deliberately a grid, not a carousel: the homepage already has a stay rail,
 * and portrait tiles give this block its own rhythm while staying inside the
 * existing palette/typography. Each tile opens the matching filtered search
 * (`/stays?lifestyle=<slug>`), not a marketing landing page.
 */
export function LifestyleGrid({ tiles, locale }: { tiles: LifestyleTile[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (tiles.length === 0) return null;

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((tile) => (
        <Link
          key={tile.slug}
          href={`/stays?lifestyle=${tile.slug}`}
          className="group relative block overflow-hidden rounded-2xl bg-[#F2EDE3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
        >
          <div className="relative aspect-[4/5] w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={tile.heroImage}
              alt={isVi ? tile.nameVi : tile.nameEn}
              loading="lazy"
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-[#0F392E] via-[#0F392E]/70 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-3 sm:p-3.5">
              <h3 className="font-serif-display text-[15px] font-semibold leading-tight text-[#FAF8F3] drop-shadow-[0_1px_6px_rgba(15,57,46,0.55)] sm:text-[17px]">
                {isVi ? tile.nameVi : tile.nameEn}
              </h3>
              {tile.stayCount > 0 ? (
                <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.12em] text-[#CDE0D9]">
                  {isVi
                    ? `${tile.stayCount} chỗ ở`
                    : `${tile.stayCount} ${tile.stayCount === 1 ? 'stay' : 'stays'}`}
                </p>
              ) : null}
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
