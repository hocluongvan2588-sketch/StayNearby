import Link from 'next/link';
import { Clock } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { PublishedCmsItem } from '@/modules/cms';

/**
 * "Living & working guides" — editorial cards with a real cover. The cover
 * chain (CMS featured image → OG image → destination photo → category photo)
 * lives in `guideCoverImage`, so guides authored without a hero image still
 * read as articles instead of empty boxes.
 */
export function GuideGrid({
  guides,
  covers,
  locale,
}: {
  guides: PublishedCmsItem[];
  /** Cover URL per guide id, resolved on the server by `guideCoverImage`. */
  covers: Record<string, string>;
  locale: Locale;
}) {
  const isVi = locale === 'vi';
  if (guides.length === 0) return null;

  return (
    // Two editorial guides get two wider columns instead of two thirds of a
    // three-column row, so the block never looks like a card is missing.
    <div
      className={`grid gap-x-6 gap-y-10 sm:grid-cols-2 ${
        guides.length === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'
      }`}
    >
      {guides.map((guide) => {
        const eyebrow = guide.destinationNameEn || guide.categoryNameEn || '';
        const eyebrowLabel = guide.destinationNameEn
          ? isVi
            ? guide.destinationNameVi || guide.destinationNameEn
            : guide.destinationNameEn
          : isVi
            ? guide.categoryNameVi || guide.categoryNameEn || ''
            : guide.categoryNameEn || '';
        const body = (isVi && guide.excerptVi ? guide.excerptVi : guide.excerptEn) || guide.bodyEn;
        return (
          <Link
            key={guide.id}
            href={`/guides/${guide.slug}`}
            className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F]"
          >
            <div className="relative mb-4 aspect-[16/10] overflow-hidden rounded-2xl bg-[#F2EDE3]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={covers[guide.id]}
                alt={isVi ? guide.titleVi : guide.titleEn}
                loading="lazy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
              />
            </div>
            {/* Reserved even when empty so the three titles share a baseline. */}
            <p className="mb-2 min-h-[16px] text-[12px] font-semibold uppercase tracking-[0.12em] text-[#A67C2E]">
              {eyebrow ? eyebrowLabel : ''}
            </p>
            <h3 className="font-serif-display text-xl font-semibold leading-snug text-[#17221E] group-hover:text-[#164E3F]">
              {isVi ? guide.titleVi : guide.titleEn}
            </h3>
            <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[#53635D]">
              {body.slice(0, 160)}
            </p>
            {guide.readingTimeMinutes > 0 ? (
              <p className="mt-2.5 flex items-center gap-1.5 text-[12px] font-medium text-[#53635D]">
                <Clock className="h-3.5 w-3.5" />
                {isVi
                  ? `${guide.readingTimeMinutes} phút đọc`
                  : `${guide.readingTimeMinutes} min read`}
              </p>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
