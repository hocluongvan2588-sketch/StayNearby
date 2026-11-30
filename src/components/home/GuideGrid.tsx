import Link from 'next/link';
import { Clock } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { PublishedCmsItem } from '@/modules/cms';

/**
 * "Cẩm nang sống và làm việc"
 * - Horizontal list.
 * - Thumbnail left, title and reading time right.
 * - No large full-width images.
 * - Link to see all guides.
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

  // Horizontal list: thumbnail left, text right.
  // We use a flex row with overflow-x-auto for mobile carousel or a list.
  // Prompt: "Sử dụng danh sách bài viết dạng ngang." -> Horizontal list.
  
  return (
    <div className="relative -mx-4 overflow-hidden sm:-mx-6 lg:-mx-8">
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 px-4 [scrollbar-width:none] sm:px-6 lg:px-8 [&::-webkit-scrollbar]:hidden">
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
              className="group flex shrink-0 snap-start w-[85%] md:w-[45%] lg:w-[31%] items-center gap-3 rounded-[12px] border border-[#E5DFD3] bg-[#FAF8F3] p-2 transition hover:bg-[#E7F1EC]"
            >
              {/* Thumbnail left */}
              <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-[8px] bg-[#F2EDE3] md:h-20 md:w-28">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={covers[guide.id]}
                  alt={isVi ? guide.titleVi : guide.titleEn}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
              </div>
              
              {/* Content right */}
              <div className="flex-1 min-w-0 space-y-0.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#A67C2E] line-clamp-1">
                  {eyebrowLabel}
                </p>
                <h3 className="font-serif-display text-[14px] font-semibold leading-snug text-[#17221E] group-hover:text-[#164E3F] line-clamp-2">
                  {isVi ? guide.titleVi : guide.titleEn}
                </h3>
                {guide.readingTimeMinutes > 0 ? (
                  <p className="flex items-center gap-1 text-[11px] font-medium text-[#53635D]">
                    <Clock className="h-3 w-3" />
                    {isVi
                      ? `${guide.readingTimeMinutes} phút đọc`
                      : `${guide.readingTimeMinutes} min read`}
                  </p>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
