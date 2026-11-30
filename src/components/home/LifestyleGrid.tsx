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
 * "Explore by lifestyle" — six tall 4:5 portraits, in the order fixed by
 * `HOME_LIFESTYLE_ORDER`. Each tile opens the matching filtered search
 * (`/stays?lifestyle=<slug>`), not a marketing landing page, and shows how many
 * live stays that search will actually return.
 *
 * The scrim is a neutral black gradient over the lower half, not the brand
 * green: titles stay legible on sand, foliage and bright sky while the six
 * covers read as photography rather than as six green rectangles. Every title
 * uses the same size, weight and casing, and the stay count sits on the same
 * baseline.
 */
export function LifestyleGrid({ tiles, locale }: { tiles: LifestyleTile[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (tiles.length === 0) return null;

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((tile) => {
        const label = isVi ? tile.nameVi : tile.nameEn;
        return (
          <Link
            key={tile.slug}
            href={`/stays?lifestyle=${tile.slug}`}
            className="group relative block overflow-hidden rounded-2xl bg-[#F2EDE3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
          >
            <div className="relative aspect-[4/5] w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={tile.heroImage}
                alt={label}
                loading="lazy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
              />
              {/* Neutral scrim, not a green wash: the photos keep their own
                  colour and only the caption area darkens. */}
              <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/90 via-black/55 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex min-h-[4.25rem] flex-col justify-end p-3 sm:p-3.5">
                <h3 className="line-clamp-2 font-serif-display text-[15px] font-semibold leading-snug text-[#FAF8F3] sm:text-[16px] [text-shadow:0_1px_3px_rgba(0,0,0,0.55),0_2px_14px_rgba(0,0,0,0.35)]">
                  {label}
                </h3>
                {tile.stayCount > 0 ? (
                  <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.12em] text-[#DCE9E3]">
                    {isVi
                      ? `${tile.stayCount} chỗ ở`
                      : `${tile.stayCount} ${tile.stayCount === 1 ? 'stay' : 'stays'}`}
                  </p>
                ) : null}
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
