import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import type { DestinationSummary } from '@/modules/catalog';
import type { PublishedCmsItem } from '@/modules/cms';

/**
 * Homepage "Local guides" — an editorial 60/40 spread, the way travel
 * publications open a stories section: one featured story carrying a 16:9
 * photograph, title, place, reading time and a short standfirst on the left;
 * up to three further stories as a quiet thumbnail list on the right, centred
 * against the featured column so one story and three both look composed.
 *
 * No cards, no per-story backgrounds, no badges, no shadows, no gradients —
 * whitespace and type do the work, in the house palette. Covers come from the
 * CMS; when a story has no cover of its own the photograph of the destination
 * it is about stands in (the guide's own destination link decides), so the
 * section never falls back to a typographic placeholder panel. Stories without
 * any image at all simply lead with their title.
 */
export function HomeGuidesSection({
  guides,
  destinations,
  locale,
}: {
  guides: PublishedCmsItem[];
  destinations: DestinationSummary[];
  locale: Locale;
}) {
  if (guides.length === 0) return null;
  const isVi = locale === 'vi';
  const [featured, ...rest] = guides.slice(0, 4);

  const coverFor = (g: PublishedCmsItem) =>
    g.featuredImageUrl ||
    g.ogImageUrl ||
    destinations.find((d) => d.slug === g.destinationSlug)?.heroImage ||
    '';

  const placeFor = (g: PublishedCmsItem) => {
    if (g.destinationNameEn) return isVi ? g.destinationNameVi || g.destinationNameEn : g.destinationNameEn;
    if (g.categoryNameEn) return isVi ? g.categoryNameVi || g.categoryNameEn : g.categoryNameEn;
    return null;
  };

  const metaFor = (g: PublishedCmsItem) =>
    [
      placeFor(g),
      g.readingTimeMinutes > 0
        ? isVi
          ? `${g.readingTimeMinutes} phút đọc`
          : `${g.readingTimeMinutes} min read`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const titleOf = (g: PublishedCmsItem) => (isVi ? g.titleVi : g.titleEn);
  const excerptOf = (g: PublishedCmsItem) =>
    isVi ? g.excerptVi || g.bodyVi : g.excerptEn || g.bodyEn;

  const featuredCover = coverFor(featured);

  return (
    <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <h2 className="text-[22px] font-semibold tracking-tight text-[#17221E] sm:text-[24px]">
          {isVi ? 'Cẩm nang địa phương' : 'Local guides'}
        </h2>
        <Link
          href="/guides"
          className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#164E3F] hover:underline"
        >
          {isVi ? 'Xem tất cả' : 'View all guides'}
        </Link>
      </div>

      <div className="grid gap-10 lg:grid-cols-5 lg:gap-12">
        {/* Featured story — the wide column */}
        <Link
          href={`/guides/${featured.slug}`}
          data-testid="guide-featured"
          className="group block lg:col-span-3"
        >
          {featuredCover ? (
            <div className="aspect-[16/9] overflow-hidden rounded-2xl bg-[#F2EDE3]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={featuredCover}
                alt={titleOf(featured)}
                loading="lazy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
              />
            </div>
          ) : null}
          <h3
            className={`text-[20px] font-semibold leading-snug tracking-tight text-[#17221E] transition group-hover:text-[#164E3F] sm:text-[24px] ${
              featuredCover ? 'mt-4' : ''
            }`}
          >
            {titleOf(featured)}
          </h3>
          <p className="mt-1.5 text-[13px] text-[#53635D]">{metaFor(featured)}</p>
          <p className="mt-2.5 max-w-[62ch] text-[15px] leading-relaxed text-[#53635D] line-clamp-2">
            {excerptOf(featured)}
          </p>
        </Link>

        {/* Further stories — the narrow column, vertically centred so one
            story and three both balance the featured photograph. */}
        {rest.length > 0 && (
          <div className="flex flex-col justify-center gap-8 lg:col-span-2 lg:gap-10">
            {rest.map((g) => {
              const cover = coverFor(g);
              return (
                <Link
                  key={g.id}
                  href={`/guides/${g.slug}`}
                  data-testid="guide-row"
                  className="group flex items-start gap-4"
                >
                  {cover ? (
                    <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-xl bg-[#F2EDE3] sm:w-28">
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
                    <h4 className="text-[15px] font-semibold leading-snug text-[#17221E] transition group-hover:text-[#164E3F] line-clamp-2">
                      {titleOf(g)}
                    </h4>
                    <p className="mt-1 text-[13px] text-[#53635D]">{metaFor(g)}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
