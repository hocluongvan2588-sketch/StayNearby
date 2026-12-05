import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import type { PublishedCmsItem } from '@/modules/cms';

/**
 * One editorial guide on the guest surfaces (homepage rail, and reusable
 * anywhere a published CMS story is listed).
 *
 * The homepage guides used to float as bare text in a three-column grid:
 * serif card titles (serif belongs to the wordmark and the home hero only),
 * a 16/10 cover ratio when the CMS happened to carry an image and nothing at
 * all when it did not, plus an empty third column whenever fewer than three
 * guides were live. The card now follows the shared guest system — `aspect-[4/3]`
 * + `rounded-2xl` cover, 16px semibold title, 13px body/meta — and when the CMS
 * has no cover image the cover becomes a quiet typographic panel naming the
 * destination (or category), so the section never reads as an unfinished text
 * block next to the image-led rails around it.
 */
export function GuideCard({ guide, locale }: { guide: PublishedCmsItem; locale: Locale }) {
  const isVi = locale === 'vi';
  const title = isVi ? guide.titleVi : guide.titleEn;
  const place = guide.destinationNameEn
    ? isVi
      ? guide.destinationNameVi || guide.destinationNameEn
      : guide.destinationNameEn
    : guide.categoryNameEn
      ? isVi
        ? guide.categoryNameVi || guide.categoryNameEn
        : guide.categoryNameEn
      : null;
  const excerpt = isVi ? guide.excerptVi || guide.bodyVi : guide.excerptEn || guide.bodyEn;
  const meta = [
    place,
    guide.readingTimeMinutes > 0
      ? isVi
        ? `${guide.readingTimeMinutes} phút đọc`
        : `${guide.readingTimeMinutes} min read`
      : null,
  ].filter(Boolean);

  return (
    <Link href={`/guides/${guide.slug}`} className="group block">
      <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-[#F2EDE3]">
        {guide.featuredImageUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={guide.featuredImageUrl}
            alt={title}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-center">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8E651A]">
              {isVi ? 'Cẩm nang' : 'Guide'}
            </span>
            <span className="text-[22px] font-semibold leading-tight text-[#164E3F]">
              {place ?? (isVi ? 'Khám phá Việt Nam' : 'Explore Vietnam')}
            </span>
          </div>
        )}
      </div>
      <h3 className="mt-3 line-clamp-2 text-[16px] font-semibold leading-snug text-[#17221E] group-hover:text-[#164E3F]">
        {title}
      </h3>
      {meta.length > 0 && (
        <p className="mt-1 text-[12px] font-medium text-[#53635D]">{meta.join(' · ')}</p>
      )}
      <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-[#53635D]">{excerpt}</p>
    </Link>
  );
}
