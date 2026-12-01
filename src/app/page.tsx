import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth/session';
import { dbQuery } from '@/lib/db';
import { getServerPreferences } from '@/lib/preferences';
import {
  getDestinations,
  getLifestyles,
  searchStays,
} from '@/modules/catalog';
import { getPublishedCmsContents } from '@/modules/cms';
import { HomeSearchBar } from '@/components/HomeSearchBar';
import { DEST_EMOJI } from '@/lib/dest-emoji';
import { SectionHeader } from '@/components/SectionHeader';
import { Rail } from '@/components/Rail';
import { StayRow } from '@/components/StayRow';

export const dynamic = 'force-dynamic';

// Technical how-to articles belong in the help center, not the travel
// guides rail on the homepage.
const TECHNICAL_GUIDE_SLUGS = new Set(['wifi-speed-test-guide']);

// Vietnamese category names read naturally in sentence case; lifestyle
// names come from the database in title case.
function sentenceCaseVi(value: string): string {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export default async function HomePage() {
  const [prefs, user, destinations, lifestyles, stays, cmsItems] =
    await Promise.all([
      getServerPreferences(),
      getCurrentUser(),
      getDestinations(),
      getLifestyles(),
      searchStays({ sort: 'featured' }),
      getPublishedCmsContents({
        contentTypes: [
          'hero_banner',
          'article',
          'destination_guide',
          'neighborhood_guide',
          'community_story',
          'landing_page',
        ],
        limit: 24,
      }),
    ]);

  let savedIds = new Set<string>();
  if (user) {
    const sv = await dbQuery<{ stay_id: string }>(
      'SELECT stay_id FROM saved_stays WHERE user_id = $1',
      [user.id]
    );
    savedIds = new Set(sv.rows.map((r) => r.stay_id));
  }

  const isVi = prefs.locale === 'vi';

  // Deals rail: curated, genuinely cheaper, and still bookable — a deal whose
  // calendar has no minimum-length window left would send the guest to a page
  // that cannot take the booking.
  const dealsStays = [...stays]
    // Same gate as the card badge and /deals: a curated deal that really saves.
    .filter((s) => s.isDealFeatured && s.dealSavingsPct > 0 && s.hasValidWindow)
    .sort((a, b) => b.dealSavingsPct - a.dealSavingsPct)
    .slice(0, 3);

  // The featured grid never repeats a card the deals rail above already shows.
  const dealIds = new Set(dealsStays.map((s) => s.id));
  const featuredStays = stays.filter((s) => !dealIds.has(s.id));

  const heroBanner = cmsItems.find((c) => c.contentType === 'hero_banner');
  const cmsGuides = cmsItems
    .filter(
      (c) =>
        [
          'article',
          'destination_guide',
          'neighborhood_guide',
          'community_story',
          'landing_page',
        ].includes(c.contentType) && !TECHNICAL_GUIDE_SLUGS.has(c.slug)
    )
    .slice(0, 3);

  return (
    <div className="space-y-14 pb-12">
      {/* Hero + Search.
          Phones open the way the guest asked for — and the way Airbnb does:
          plain white, the search capsule first, no title, no copy, no photo,
          no green band. From `sm` up the editorial hero (image + headline on
          the deep green) comes back; desktop is untouched. */}
      <section className="relative overflow-hidden border-b border-[#E5DFD3] bg-white sm:bg-[#0F392E]">
        <div className="absolute inset-0 hidden sm:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/hero-vietnam-workation.jpg"
            alt="Oceanfront terrace in Vietnam"
            className="h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#0F392E]/70 via-[#0F392E]/45 to-[#0F392E]/90" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 pb-6 pt-5 sm:px-6 sm:pb-16 sm:pt-24 lg:px-8">
          {/* The visible headline is desktop-only, but the page keeps one h1
              for screen readers and crawlers on phones. */}
          <h1 className="sr-only sm:hidden">
            {heroBanner
              ? isVi
                ? heroBanner.titleVi
                : heroBanner.titleEn
              : isVi
                ? 'Ở trọn vẹn hơn. Khám phá Việt Nam theo nhịp sống bản địa.'
                : 'Stay longer. Live & explore Vietnam like a local.'}
          </h1>

          <div className="hidden max-w-3xl space-y-5 text-[#FAF8F3] sm:block">
            <h1 className="font-serif-display text-[32px] font-semibold leading-[1.1] tracking-tight sm:text-[48px]">
              {heroBanner
                ? isVi
                  ? heroBanner.titleVi
                  : heroBanner.titleEn
                : isVi
                  ? 'Ở trọn vẹn hơn. Khám phá Việt Nam theo nhịp sống bản địa.'
                  : 'Stay longer. Live & explore Vietnam like a local.'}
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-[#E7F1EC] sm:text-lg">
              {heroBanner && (heroBanner.bodyEn || heroBanner.bodyVi)
                ? isVi
                  ? heroBanner.bodyVi
                  : heroBanner.bodyEn
                : isVi
                  ? 'Tìm không gian sống lý tưởng tại Việt Nam, từ những kỳ lưu trú theo tuần đến những tháng ngày khám phá và làm việc tại một điểm đến mới.'
                  : 'Find your ideal place to live in Vietnam, from week-long stays to months of exploring and working in a new destination.'}
            </p>
          </div>

          <div className="sm:mt-8">
            <HomeSearchBar destinations={destinations} lifestyles={lifestyles} />
          </div>

          {/* Suggestion chips: a horizontally scrollable row (the Airbnb idea)
              in VietNomad's own language — hairline-bordered pills on white,
              no drop shadows anywhere. The row bleeds right so the next chip
              peeks, but it starts 24px in from the left edge (guests found the
              old 16px hug too tight); `scroll-pl` keeps snapped chips on that
              same inset.
              The lead chip flips with the band behind it: filled brand green
              on the white phone opening, white-on-green outline from `sm` up
              where the hero is the deep green — a green-filled pill there sat
              on green and its old hover colour was the band itself, i.e. the
              chip vanished on hover. */}
          <div className="-mx-4 mt-5 flex snap-x gap-2 overflow-x-auto pb-1 pl-6 pr-4 [scrollbar-width:none] scroll-pl-6 sm:-mx-6 sm:pl-6 sm:pr-6 lg:-mx-8 lg:pl-8 lg:pr-8 lg:scroll-pl-8 [&::-webkit-scrollbar]:hidden">
            <Link
              href="/deals"
              className="inline-flex shrink-0 snap-start items-center gap-1.5 rounded-full border border-[#164E3F] bg-[#164E3F] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0F392E] sm:bg-white sm:text-[#164E3F] sm:hover:bg-[#E7F1EC]"
            >
              🏷️ {isVi ? 'Ưu đãi theo tháng' : 'Monthly deals'}
            </Link>
            <Link
              href="/stays"
              className="inline-flex shrink-0 snap-start items-center gap-1.5 rounded-full border border-[#E5DFD3] bg-white px-4 py-2 text-sm font-medium text-[#17221E] transition hover:border-[#164E3F]/40 hover:bg-[#FAF8F3]"
            >
              🌏 {isVi ? 'Khắp Việt Nam' : 'Anywhere in Vietnam'}
            </Link>
            {destinations.map((d) => (
              <Link
                key={d.id}
                href={`/destinations/${d.slug}`}
                className="inline-flex shrink-0 snap-start items-center gap-1.5 rounded-full border border-[#E5DFD3] bg-white px-4 py-2 text-sm font-medium text-[#17221E] transition hover:border-[#164E3F]/40 hover:bg-[#FAF8F3]"
              >
                {DEST_EMOJI[d.slug] ?? '📍'} {isVi ? d.nameVi : d.nameEn}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Popular destinations */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeader title={isVi ? 'Điểm đến phổ biến' : 'Popular destinations'} />
        <Rail ariaLabel={isVi ? 'Điểm đến phổ biến' : 'Popular destinations'}>
          {destinations.map((d) => (
            <Link key={d.id} href={`/destinations/${d.slug}`} className="group block">
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#F2EDE3]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={d.heroImage}
                  alt={isVi ? d.nameVi : d.nameEn}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <h3 className="text-[16px] font-semibold text-[#17221E] group-hover:text-[#164E3F]">
                  {isVi ? d.nameVi : d.nameEn}
                </h3>
                {d.liveStaysCount > 0 && (
                  <span className="shrink-0 text-[13px] text-[#53635D]">
                    {d.liveStaysCount}{' '}
                {isVi ? 'chỗ ở' : d.liveStaysCount === 1 ? 'stay' : 'stays'}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </Rail>
      </section>

      {/* Long-stay deals — same StayCard as the featured grid */}
      {dealsStays.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeader
            title={isVi ? 'Ưu đãi lưu trú dài ngày' : 'Long-stay deals'}
            linkHref="/deals"
            linkLabel={isVi ? 'Xem tất cả ưu đãi' : 'See all deals'}
          />
          <StayRow
            stays={dealsStays}
            savedIds={Array.from(savedIds)}
            isAuthenticated={Boolean(user)}
          />
        </section>
      )}

      {/* Featured stays — ordered by the readiness algorithm in catalog.ts,
          minus every card the deals rail above already shows */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeader
          title={isVi ? 'Chỗ ở nổi bật' : 'Featured stays'}
          linkHref="/stays"
          linkLabel={isVi ? 'Xem tất cả chỗ ở' : 'Browse all stays'}
        />
        <StayRow
          stays={featuredStays}
          savedIds={Array.from(savedIds)}
          isAuthenticated={Boolean(user)}
        />
      </section>

      {/* Stays by style */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeader
          title={isVi ? 'Tìm chỗ ở theo sở thích' : 'Find stays by style'}
        />
        <Rail ariaLabel={isVi ? 'Tìm chỗ ở theo sở thích' : 'Find stays by style'}>
          {lifestyles.map((l) => (
            <Link key={l.id} href={`/lifestyles/${l.slug}`} className="group block">
              <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-[#F2EDE3]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={l.heroImage}
                  alt={isVi ? l.nameVi : l.nameEn}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
              </div>
              <h3 className="mt-3 text-[15px] font-semibold text-[#17221E] group-hover:text-[#164E3F]">
                {isVi ? sentenceCaseVi(l.nameVi) : l.nameEn}
              </h3>
            </Link>
          ))}
        </Rail>
      </section>

      {/* Guides — editorial, text-led (cover image renders when CMS provides one) */}
      {cmsGuides.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeader
            title={
              isVi ? 'Cẩm nang lưu trú & Khám phá Việt Nam' : 'Guides & local stories across Vietnam'
            }
            linkHref="/guides"
            linkLabel={isVi ? 'Xem tất cả cẩm nang' : 'Explore all guides'}
          />
          <div className="grid gap-x-8 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
            {cmsGuides.map((g) => (
              <Link key={g.id} href={`/guides/${g.slug}`} className="group block">
                {g.featuredImageUrl ? (
                  <div className="mb-4 aspect-[16/10] overflow-hidden rounded-2xl bg-[#F2EDE3]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={g.featuredImageUrl}
                      alt={isVi ? g.titleVi : g.titleEn}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                  </div>
                ) : null}
                {(g.destinationNameEn || g.categoryNameEn) && (
                  <p className="mb-2 text-[13px] font-medium text-[#C25E28]">
                    {g.destinationNameEn
                      ? isVi
                        ? g.destinationNameVi || g.destinationNameEn
                        : g.destinationNameEn
                      : isVi
                        ? g.categoryNameVi || g.categoryNameEn
                        : g.categoryNameEn}
                  </p>
                )}
                <h3 className="font-serif-display text-xl font-semibold leading-snug text-[#17221E] group-hover:text-[#164E3F]">
                  {isVi ? g.titleVi : g.titleEn}
                </h3>
                <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[#53635D]">
                  {(isVi && g.bodyVi ? g.bodyVi : g.bodyEn).slice(0, 160)}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
