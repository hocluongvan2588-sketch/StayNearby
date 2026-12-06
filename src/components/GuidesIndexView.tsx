import Link from 'next/link';
import { formatCmsTypeLabel, type Locale } from '@/lib/i18n';
import type { DestinationSummary } from '@/modules/catalog';
import type { PublishedCmsItem } from '@/modules/cms';
import type { CmsCategoryItem } from '@/modules/cms-vietnomad';

/**
 * /guides — the editorial index of everything the CMS has published.
 *
 * One voice with the homepage's "Local guides" spread: a serif headline, a
 * filter that is plain underlined text instead of pills, and a newspaper-like
 * list — the first story of the current view featured with a 16:9 photograph
 * and a standfirst, the rest as hairline-separated rows with a thumbnail on
 * the left. No cards, no borders around stories, no badges, no icons: the
 * category, the place and the reading time ride on one plain meta line.
 * Covers fall back to the destination's own photograph when a story carries
 * none, so the index never shows an empty frame.
 */
export function GuidesIndexView({
  guides,
  categories,
  destinations,
  locale,
  activeCategory,
}: {
  guides: PublishedCmsItem[];
  categories: CmsCategoryItem[];
  destinations: DestinationSummary[];
  locale: Locale;
  activeCategory?: string;
}) {
  const isVi = locale === 'vi';

  const coverFor = (g: PublishedCmsItem) =>
    g.featuredImageUrl ||
    g.ogImageUrl ||
    destinations.find((d) => d.slug === g.destinationSlug)?.heroImage ||
    '';

  const metaFor = (g: PublishedCmsItem) =>
    [
      g.categoryNameEn
        ? isVi
          ? g.categoryNameVi || g.categoryNameEn
          : g.categoryNameEn
        : formatCmsTypeLabel(g.contentType, locale),
      g.destinationNameEn
        ? isVi
          ? g.destinationNameVi || g.destinationNameEn
          : g.destinationNameEn
        : null,
      g.readingTimeMinutes > 0
        ? isVi
          ? `${g.readingTimeMinutes} phút đọc`
          : `${g.readingTimeMinutes} min read`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const titleOf = (g: PublishedCmsItem) => (isVi ? g.titleVi : g.titleEn);

  const chipClass = (active: boolean) =>
    `text-[14px] font-semibold transition ${
      active ? 'text-[#164E3F] underline underline-offset-4' : 'text-[#53635D] hover:text-[#164E3F]'
    }`;

  const [featured, ...rest] = guides;
  const featuredCover = featured ? coverFor(featured) : '';

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
      <h1 className="font-serif-display max-w-[24ch] text-[30px] font-medium leading-[1.15] tracking-[-0.01em] text-[#17221E] sm:text-[36px]">
        {isVi ? 'Cẩm nang địa phương' : 'Local guides'}
      </h1>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#53635D] sm:text-[16px]">
        {isVi
          ? 'Hướng dẫn từng khu vực, mẹo sinh hoạt và ghi chú internet cho kỳ lưu trú dài ngày, do đội ngũ VietNomad biên soạn.'
          : 'Neighborhood guides, living tips and internet notes for longer stays, written by the VietNomad team.'}
      </p>
      <p className="mt-4">
        <Link
          href="/guides/visa"
          className="text-[14px] font-semibold text-[#164E3F] underline underline-offset-4 hover:no-underline"
        >
          {isVi ? 'Visa Việt Nam — nguồn thông tin chính thức' : 'Vietnam visa — official sources'}
        </Link>
      </p>

      {categories.length > 0 && (
        <nav className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-2" aria-label={isVi ? 'Chuyên mục' : 'Categories'}>
          <Link href="/guides" className={chipClass(!activeCategory)}>
            {isVi ? 'Tất cả' : 'All'}
          </Link>
          {categories.map((cat) => (
            <Link
              key={cat.id}
              href={`/guides?category=${encodeURIComponent(cat.slug)}`}
              className={chipClass(activeCategory === cat.slug)}
            >
              {isVi ? cat.nameVi : cat.nameEn}
            </Link>
          ))}
        </nav>
      )}

      {guides.length === 0 ? (
        <p className="mt-12 text-[15px] text-[#53635D]">
          {isVi
            ? 'Chưa có bài viết nào được xuất bản trong mục này.'
            : 'Nothing published in this view yet.'}
        </p>
      ) : (
        <>
          {/* The first story of the view, featured */}
          <Link
            href={`/guides/${featured.slug}`}
            data-testid="guide-index-featured"
            className="group mt-12 block max-w-3xl"
          >
            {featuredCover ? (
              <div className="aspect-[16/9] overflow-hidden rounded-2xl bg-[#F2EDE3]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={featuredCover}
                  alt={titleOf(featured)}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
                />
              </div>
            ) : null}
            <h2
              className={`text-[22px] font-semibold leading-snug tracking-tight text-[#17221E] transition group-hover:text-[#164E3F] sm:text-[26px] ${
                featuredCover ? 'mt-4' : ''
              }`}
            >
              {titleOf(featured)}
            </h2>
            <p className="mt-1.5 text-[13px] text-[#53635D]">{metaFor(featured)}</p>
            <p className="mt-2.5 max-w-[62ch] text-[15px] leading-relaxed text-[#53635D] line-clamp-2">
              {isVi ? featured.excerptVi || featured.bodyVi : featured.excerptEn || featured.bodyEn}
            </p>
          </Link>

          {/* The rest, as an index */}
          {rest.length > 0 && (
            <div className="mt-10 border-t border-[#E5DFD3]">
              {rest.map((g) => {
                const cover = coverFor(g);
                return (
                  <Link
                    key={g.id}
                    href={`/guides/${g.slug}`}
                    data-testid="guide-index-row"
                    className="group flex items-start gap-5 border-b border-[#E5DFD3] py-6"
                  >
                    {cover ? (
                      <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-xl bg-[#F2EDE3] sm:w-32">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={cover}
                          alt={titleOf(g)}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                        />
                      </div>
                    ) : null}
                    <div className="min-w-0">
                      <h3 className="text-[16px] font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F] line-clamp-2 sm:text-[17px]">
                        {titleOf(g)}
                      </h3>
                      <p className="mt-1 text-[13px] text-[#53635D]">{metaFor(g)}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
