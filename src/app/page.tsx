import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth/session';
import { dbQuery } from '@/lib/db';
import { getServerPreferences } from '@/lib/preferences';
import {
  arrangeLocalMosaic,
  countStaysByLifestyle,
  destinationInterest,
  guideCoverImage,
  pickFeaturedStays,
  pickHomeGuides,
  pickLocalPlaces,
  pickLongStayDeals,
  pickPopularDestinations,
  rankByDestinationInterest,
  HOME_FEATURED_COUNT,
  HOME_GUIDE_COUNT,
  HOME_LOCAL_COUNT,
  orderHomeLifestyles,
} from '@/lib/home';
import {
  getDestinations,
  getFeaturedLocalPlaces,
  getLifestyles,
  listPublishedEvents,
  searchStays,
} from '@/modules/catalog';
import { getPublishedCmsContents } from '@/modules/cms';
import { HomeSearchBar } from '@/components/HomeSearchBar';
import { SectionHeader } from '@/components/SectionHeader';
import { StayRow } from '@/components/StayRow';
import { PersonalBar, type PersonalBarStay, type PersonalBarTrip } from '@/components/home/PersonalBar';
import { LifestyleGrid } from '@/components/home/LifestyleGrid';
import { DestinationGrid } from '@/components/home/DestinationGrid';
import { DealGrid } from '@/components/home/DealGrid';
import { LocalLifeGrid } from '@/components/home/LocalLifeGrid';
import { CommunityGrid } from '@/components/home/CommunityGrid';
import { GuideGrid } from '@/components/home/GuideGrid';

export const dynamic = 'force-dynamic';

/** Recently opened stays kept in the personalisation bar. */
const RECENTLY_VIEWED_LIMIT = 4;

export default async function HomePage() {
  const [prefs, user, destinations, lifestyles, stays, cmsItems, localPlaces, events] =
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
      // Wider than the mosaic needs: the photo/category filters below drop
      // duplicates, so ask for more rows than cards.
      getFeaturedLocalPlaces(40),
      listPublishedEvents({ when: 'upcoming' }, 3),
    ]);

  const isVi = prefs.locale === 'vi';

  // ---------------------------------------------------------------- personal
  // Only data the platform already stores for this guest: saved stays, opened
  // stay pages and the next confirmed trip. Nothing is inferred or generated.
  let savedIds = new Set<string>();
  let nextTrip: PersonalBarTrip | null = null;
  let nextTripDestinationSlug: string | null = null;
  let recentlyViewedIds: string[] = [];

  if (user) {
    const [savedRes, tripRes, viewRes] = await Promise.all([
      dbQuery<{ stay_id: string }>('SELECT stay_id FROM saved_stays WHERE user_id = $1', [user.id]),
      dbQuery<{
        check_in: string;
        check_out: string;
        slug: string;
        title_en: string;
        title_vi: string;
        destination_slug: string;
        destination_name_en: string;
        destination_name_vi: string;
      }>(
        `SELECT b.check_in, b.check_out, s.slug, s.title_en, s.title_vi,
                d.slug AS destination_slug,
                d.name_en AS destination_name_en, d.name_vi AS destination_name_vi
         FROM bookings b
         JOIN stays s ON s.id = b.stay_id
         JOIN destinations d ON d.id = s.destination_id
         WHERE b.guest_id = $1
           AND b.check_out >= CURRENT_DATE
           AND COALESCE(b.booking_status, '') NOT IN ('cancelled', 'expired')
           AND b.status <> 'cancelled'
         ORDER BY b.check_in ASC
         LIMIT 1`,
        [user.id]
      ),
      dbQuery<{ stay_id: string; viewed_at: string }>(
        `SELECT stay_id, MAX(created_at) AS viewed_at
         FROM stay_view_events
         WHERE viewer_user_id = $1
         GROUP BY stay_id
         ORDER BY viewed_at DESC
         LIMIT $2`,
        [user.id, RECENTLY_VIEWED_LIMIT]
      ),
    ]);
    savedIds = new Set(savedRes.rows.map((r) => r.stay_id));
    recentlyViewedIds = viewRes.rows.map((r) => r.stay_id);
    const trip = tripRes.rows[0];
    if (trip) {
      nextTripDestinationSlug = String(trip.destination_slug);
      nextTrip = {
        slug: String(trip.slug),
        titleEn: String(trip.title_en),
        titleVi: String(trip.title_vi),
        destinationEn: String(trip.destination_name_en),
        destinationVi: String(trip.destination_name_vi),
        checkIn: String(trip.check_in),
        checkOut: String(trip.check_out),
      };
    }
  }

  const stayById = new Map(stays.map((stay) => [stay.id, stay]));
  const recentlyViewed: PersonalBarStay[] = recentlyViewedIds
    .map((id) => stayById.get(id))
    .filter((stay): stay is NonNullable<typeof stay> => Boolean(stay))
    .map((stay) => ({
      slug: stay.slug,
      titleEn: stay.titleEn,
      titleVi: stay.titleVi,
      heroImage: stay.heroImage,
    }));

  // --------------------------------------------------------- what they care about
  // Ranking signal for Local Discovery, Community and Guides: the destination
  // of the next trip, then saved stays, then stays opened recently. Built only
  // from rows this guest already has, so a guest with no history gets an empty
  // list and every block keeps its normal order.
  const savedStays = savedIds.size > 0 ? stays.filter((stay) => savedIds.has(stay.id)) : [];
  const interest = destinationInterest({
    tripDestinationSlug: nextTripDestinationSlug,
    savedDestinationSlugs: savedStays.map((stay) => stay.destinationSlug),
    recentDestinationSlugs: recentlyViewedIds
      .map((id) => stayById.get(id)?.destinationSlug ?? null)
      .filter((slug): slug is string => Boolean(slug)),
  });

  // ---------------------------------------------------------------- sections
  const heroBanner = cmsItems.find((c) => c.contentType === 'hero_banner');
  const featuredStays = pickFeaturedStays(stays, HOME_FEATURED_COUNT);
  const { deals } = pickLongStayDeals(
    stays,
    featuredStays.map((stay) => stay.id)
  );
  const lifestyleCounts = countStaysByLifestyle(stays);
  const lifestyleTiles = orderHomeLifestyles(lifestyles).map((lifestyle) => ({
    slug: lifestyle.slug,
    nameEn: lifestyle.nameEn,
    nameVi: lifestyle.nameVi,
    heroImage: lifestyle.heroImage,
    stayCount: lifestyleCounts[lifestyle.slug] ?? 0,
  }));
  const popularDestinations = pickPopularDestinations(destinations, 6);
  // Community next to Local on the page, so their photos must not collide: the
  // mosaic avoids every event cover while it still has alternatives.
  const interestEvents = rankByDestinationInterest(
    events,
    interest,
    (event) => event.destinationSlug
  );
  const localLifePlaces = arrangeLocalMosaic(
    pickLocalPlaces(localPlaces, HOME_LOCAL_COUNT, {
      avoidImages: interestEvents
        .map((event) => event.imageUrl)
        .filter((src): src is string => Boolean(src)),
      interest,
      destinationOf: (place) => place.destinationSlug,
      categoryOf: (place) => place.category,
    }),
    (place) => place.category
  );
  const guides = pickHomeGuides(cmsItems, prefs.locale, HOME_GUIDE_COUNT, { interest });
  const destinationHeroBySlug = Object.fromEntries(
    destinations.map((destination) => [destination.slug, destination.heroImage])
  );
  // Photos already visible higher up the page — the guide covers step around
  // them (see `guideCoverImage`) so one café photo does not appear twice.
  const usedCoverImages = new Set<string>([
    ...lifestyleTiles.map((tile) => tile.heroImage),
    ...featuredStays.map((stay) => stay.heroImage),
    ...deals.map((stay) => stay.heroImage),
    ...popularDestinations.map((destination) => destination.heroImage),
    ...localLifePlaces.map((place) => place.imageUrl),
    ...interestEvents.map((event) => event.imageUrl ?? ''),
  ]);
  const placeImagesByDestination: Record<string, string[]> = {};
  for (const place of localPlaces) {
    if (!place.imageUrl) continue;
    const bucket = (placeImagesByDestination[place.destinationSlug] ??= []);
    if (!bucket.includes(place.imageUrl)) bucket.push(place.imageUrl);
  }
  const guideCovers = Object.fromEntries(
    guides.map((guide) => [
      guide.id,
      guideCoverImage(guide, destinationHeroBySlug, {
        placeImagesByDestination,
        usedImages: usedCoverImages,
      }),
    ])
  );
  const savedIdList = Array.from(savedIds);
  const isAuthenticated = Boolean(user);

  return (
    <div className="pb-12 lg:pb-24">
      {/* 1 — Header + search (Mobile-first: pill search, no hero banner) */}
      <section className="relative border-b border-[#E5DFD3] bg-[#0F392E] lg:hidden">
        <div className="mx-auto max-w-7xl px-4 pb-4 pt-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between">
            {/* Logo Stayora */}
            <Link
              href="/"
              className="flex shrink-0 items-center gap-2.5 text-[#FAF8F3] transition hover:opacity-85"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#FAF8F3] text-[#0F392E]">
                <svg viewBox="0 0 28 28" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9">
                  <path d="M4 18.5L14 7l10 11.5H4z" strokeLinejoin="round" />
                  <path d="M10.5 21.5a5 5 0 017 0" strokeLinecap="round" />
                </svg>
              </span>
              <span className="leading-tight whitespace-nowrap">
                <span className="font-serif-display block text-base font-semibold tracking-tight text-[#FAF8F3]">
                  Stayora
                </span>
              </span>
            </Link>

            {/* Language, currency, account */}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-full border border-[#E5DFD3] bg-[#FAF8F3] px-2 py-1 text-[10px] font-semibold text-[#17221E]">
                <span>{prefs.locale.toUpperCase()}</span>
                <span className="text-[#D4CEC2]">|</span>
                <span>{prefs.currency}</span>
              </div>
              <Link
                href={user ? '/dashboard' : '/login'}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-[#164E3F] text-[#FAF8F3] transition hover:bg-[#0F392E]"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="12" r="5" />
                </svg>
              </Link>
            </div>
          </div>
        </div>

        {/* Mobile Search Pill */}
        <div className="w-full mt-3">
          <HomeSearchBar destinations={destinations} lifestyles={lifestyles} />
        </div>
      </section>

      {/* Desktop Header remains unchanged */}
      <section className="hidden lg:block">
        <div className="relative overflow-hidden border-b border-[#E5DFD3] bg-[#0F392E]">
          <div className="absolute inset-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/hero-vietnam-workation.jpg"
              alt={isVi ? 'Sân hiên hướng biển tại Việt Nam' : 'Oceanfront terrace in Vietnam'}
              className="h-full w-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#0F392E]/70 via-[#0F392E]/45 to-[#0F392E]/90" />
          </div>

          <div className="relative mx-auto max-w-7xl px-4 pb-16 pt-16 sm:px-6 sm:pt-24 lg:px-8">
            <div className="max-w-3xl space-y-5 text-[#FAF8F3]">
              <h1 className="font-serif-display text-[32px] font-semibold leading-[1.1] tracking-tight sm:text-[48px]">
                {heroBanner
                  ? isVi
                    ? heroBanner.titleVi
                    : heroBanner.titleEn
                  : isVi
                    ? 'Ở lâu hơn. Làm việc tốt hơn. Sống như người bản địa.'
                    : 'Stay longer. Work well. Live like a local.'}
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-[#E7F1EC] sm:text-lg">
                {heroBanner && (heroBanner.bodyEn || heroBanner.bodyVi)
                  ? isVi
                    ? heroBanner.bodyVi
                    : heroBanner.bodyEn
                  : isVi
                    ? 'Chỗ ở theo tuần và theo tháng cho người sống và làm việc xa nhà — bắt đầu từ Việt Nam, mở rộng sang những điểm đến tiếp theo.'
                    : 'Weekly and monthly stays for people living and working away from home — starting in Vietnam, expanding to more destinations.'}
              </p>
            </div>

            <div className="mt-8">
              <HomeSearchBar destinations={destinations} lifestyles={lifestyles} />
            </div>

            {/* Quick filters: typography only — no decorative emoji. They bleed to
                the screen margin so the next pill peeks. */}
            <div className="-mx-4 mt-5 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 [&::-webkit-scrollbar]:hidden">
              <Link
                href="/deals"
                className="inline-flex shrink-0 snap-start items-center rounded-full bg-[#C25E28] px-4 py-2 text-sm font-semibold text-white shadow-md transition hover:bg-[#ad5020]"
              >
                {isVi ? 'Ưu đãi thuê theo tháng' : 'Monthly deals'}
              </Link>
              <Link
                href="/stays"
                className="inline-flex shrink-0 snap-start items-center rounded-full bg-white px-4 py-2 text-sm font-medium text-[#17221E] shadow-md transition hover:shadow-lg"
              >
                {isVi ? 'Khắp Việt Nam' : 'Anywhere in Vietnam'}
              </Link>
              {destinations.map((destination) => (
                <Link
                  key={destination.id}
                  href={`/destinations/${destination.slug}`}
                  className="inline-flex shrink-0 snap-start items-center rounded-full bg-white px-4 py-2 text-sm font-medium text-[#17221E] shadow-md transition hover:shadow-lg"
                >
                  {isVi ? destination.nameVi : destination.nameEn}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Personalisation — hidden entirely until the guest has real activity */}
      <PersonalBar
        locale={prefs.locale}
        firstName={user?.fullName ?? null}
        trip={nextTrip}
        savedCount={savedIds.size}
        recentlyViewed={recentlyViewed}
      />

      {/* 2 — Featured stays (Horizontal Carousel, 2.2 cards on mobile) */}
      <section data-section="featured" className="mx-auto max-w-7xl px-4 pt-12 sm:px-6 lg:px-8">
        <SectionHeader
          title={isVi ? 'Chỗ ở nổi bật' : 'Featured stays'}
          linkHref="/stays"
          linkLabel={isVi ? 'Xem tất cả chỗ ở' : 'Browse all stays'}
        />
        <StayRow stays={featuredStays} savedIds={savedIdList} isAuthenticated={isAuthenticated} />
      </section>

      {/* 3 — Long-stay deals (Horizontal Carousel, 2.2 cards on mobile, same StayCard) */}
      {deals.length > 0 && (
        <section data-section="deals" className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 lg:px-8">
          <SectionHeader
            title={isVi ? 'Ưu đãi lưu trú dài ngày' : 'Long-stay deals'}
            linkHref="/deals"
            linkLabel={isVi ? 'Xem tất cả ưu đãi' : 'See all deals'}
          />
          <DealGrid stays={deals} savedIds={savedIdList} isAuthenticated={isAuthenticated} />
        </section>
      )}

      {/* 4 — Explore by lifestyle (Editorial Travel & Lifestyle) */}
      <section data-section="lifestyle" className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 lg:px-8">
        <SectionHeader title={isVi ? 'Khám phá theo phong cách sống' : 'Explore by lifestyle'} />
        <LifestyleGrid tiles={lifestyleTiles} locale={prefs.locale} />
      </section>

      {/* 5 — Popular destinations (Grid two columns) */}
      <section data-section="destinations" className="mt-14 border-y border-[#E5DFD3] bg-[#FAF8F3]">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <SectionHeader title={isVi ? 'Điểm đến phổ biến' : 'Popular destinations'} />
          <DestinationGrid destinations={popularDestinations} locale={prefs.locale} />
        </div>
      </section>

      {/* 6 — Local life (Editorial, large lead + carousel) */}
      {localLifePlaces.length > 0 && (
        <section data-section="local" className="mt-14 border-y border-[#E5DFD3] bg-[#FAF8F3]">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
            <SectionHeader
              title={isVi ? 'Khám phá cuộc sống địa phương' : 'Discover local life'}
            />
            <LocalLifeGrid places={localLifePlaces} locale={prefs.locale} />
          </div>
        </section>
      )}

      {/* 7 — Community (Horizontal Carousel, 1.2–1.5 cards) */}
      {interestEvents.length > 0 && (
        <section data-section="community" className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 lg:px-8">
          <SectionHeader
            title={isVi ? 'Kết nối cộng đồng' : 'Community'}
            linkHref="/community"
            linkLabel={isVi ? 'Xem tất cả sự kiện' : 'See all events'}
          />
          <CommunityGrid events={interestEvents} locale={prefs.locale} />
        </section>
      )}

      {/* 8 — Living & working guides (Horizontal list) */}
      {guides.length > 0 && (
        <section data-section="guides" className="mx-auto max-w-7xl px-4 pt-14 sm:px-6 lg:px-8">
          <SectionHeader
            title={isVi ? 'Cẩm nang sống và làm việc' : 'Living & working guides'}
            linkHref="/guides"
            linkLabel={isVi ? 'Xem tất cả cẩm nang' : 'Explore all guides'}
          />
          <GuideGrid guides={guides} covers={guideCovers} locale={prefs.locale} />
        </section>
      )}
    </div>
  );
}
