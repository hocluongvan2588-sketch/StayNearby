import type { PublishedCmsItem } from '@/modules/cms';
import type { StayCardItem } from '@/modules/catalog';

/**
 * Homepage selection rules.
 *
 * The page itself only renders; every "which items and in what order" decision
 * lives here so it can be unit-tested without a database. All functions are
 * pure and never invent data: they only reorder, filter and de-duplicate what
 * the database already returned.
 */

export const HOME_FEATURED_COUNT = 6;
export const HOME_DEAL_COUNT = 3;
export const HOME_GUIDE_COUNT = 3;
/** Editorial mosaic: one wide lead card, one companion, three supports. */
export const HOME_LOCAL_COUNT = 5;

/**
 * Homepage lifestyle order, fixed by the brief. Slugs are stable, so renaming
 * the label never breaks the links: every tile opens
 * `/stays?lifestyle=<slug>`.
 *
 * The six labels the homepage must show (VI): Sống gần biển · Gần gũi thiên
 * nhiên · Nhịp sống đô thị · Coliving & cộng đồng · Không gian yên tĩnh · Làm
 * việc & nghỉ dưỡng. Every tile leads to stays actually tagged with its slug —
 * the label is never a renamed tile over unrelated inventory.
 */
export const HOME_LIFESTYLE_ORDER = [
  'beach-surf',
  'eco-wellness',
  'city-pulse',
  'coliving-founders',
  'mountain-mist',
  'island-life',
] as const;

/** Curated six, in brief order; unknown or retired slugs are skipped. */
export function orderHomeLifestyles<T extends { slug: string }>(lifestyles: T[]): T[] {
  const bySlug = new Map(lifestyles.map((lifestyle) => [lifestyle.slug, lifestyle]));
  return HOME_LIFESTYLE_ORDER.map((slug) => bySlug.get(slug)).filter(
    (lifestyle): lifestyle is T => Boolean(lifestyle)
  );
}

/** Live stays per lifestyle slug, for the honest count under each tile. */
export function countStaysByLifestyle(stays: StayCardItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const stay of stays) {
    for (const slug of stay.lifestyleSlugs ?? []) {
      counts[slug] = (counts[slug] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Destinations the guest has already shown interest in, most specific first.
 *
 * Only real stored behaviour feeds this: the destination of the next confirmed
 * trip, then destinations of saved stays, then destinations of recently opened
 * stays. Guests without activity get an empty list, which makes every ranking
 * below a no-op instead of an invented guess.
 */
export function destinationInterest(input: {
  tripDestinationSlug?: string | null;
  savedDestinationSlugs?: Array<string | null | undefined>;
  recentDestinationSlugs?: Array<string | null | undefined>;
}): string[] {
  const ordered = [
    input.tripDestinationSlug ?? null,
    ...(input.savedDestinationSlugs ?? []),
    ...(input.recentDestinationSlugs ?? []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const slug of ordered) {
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

/**
 * Stable re-rank by destination interest: matching destinations keep their
 * relative order at the front, everything else follows untouched. An empty
 * interest list returns the input unchanged.
 */
export function rankByDestinationInterest<T>(
  items: T[],
  interest: string[],
  slugOf: (item: T) => string | null | undefined
): T[] {
  if (interest.length === 0) return items;
  const weight = new Map(interest.map((slug, index) => [slug, index]));
  const ranked = items
    .map((item, index) => ({ item, index, rank: weight.get(slugOf(item) ?? '') ?? interest.length }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank));
  return ranked.map((entry) => entry.item);
}

/**
 * Editorial order for the local mosaic: scene-setting categories take the two
 * big frames, practical ones (markets, coworking) take the supports. Stable
 * within a category, so the ranking from `pickLocalPlaces` still decides.
 */
const LOCAL_MOSAIC_PRIORITY = [
  'attraction',
  'experience',
  'shopping',
  'entertainment',
  'restaurant',
  'essential',
  'cafe',
  'coworking',
  'gym_yoga',
];

export function arrangeLocalMosaic<T>(
  places: T[],
  categoryOf?: (place: T) => string | null | undefined
): T[] {
  if (!categoryOf) return places;
  const weight = (place: T) => {
    const index = LOCAL_MOSAIC_PRIORITY.indexOf(categoryOf(place) ?? '');
    return index === -1 ? LOCAL_MOSAIC_PRIORITY.length : index;
  };
  return places
    .map((place, index) => ({ place, index, rank: weight(place) }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map((entry) => entry.place);
}

/**
 * "Popular destinations": most live stays first, so the block reflects real
 * supply rather than the catalogue's default (cheapest-city-first) order.
 */
export function pickPopularDestinations<
  T extends { slug: string; liveStaysCount: number; nameEn: string },
>(destinations: T[], limit = 6): T[] {
  return [...destinations]
    .sort((a, b) => {
      if (b.liveStaysCount !== a.liveStaysCount) return b.liveStaysCount - a.liveStaysCount;
      return a.nameEn.localeCompare(b.nameEn);
    })
    .slice(0, limit);
}

export interface LocalPlacePickOptions<T> {
  /** Photos already shown by another homepage block; used only if nothing else fits. */
  avoidImages?: Iterable<string>;
  /** Destination slugs the guest cares about (see `destinationInterest`). */
  interest?: string[];
  destinationOf?: (place: T) => string | null | undefined;
  /** Spread the section across categories instead of four cafés in a row. */
  categoryOf?: (place: T) => string | null | undefined;
  /** Never let one city take the whole mosaic (default 2 cards per city). */
  maxPerDestination?: number;
}

/**
 * Local Discovery slice for the homepage: the editorial mosaic picks one card
 * per photo (several seeded places share a café image), prefers the guest's
 * destinations, spreads categories, keeps one city from taking the whole block,
 * and stays away from photos another block already shows. Incoming order still
 * decides ties, so featured and best-rated places lead.
 */
export function pickLocalPlaces<T extends { imageUrl: string }>(
  places: T[],
  limit = 6,
  options: LocalPlacePickOptions<T> = {}
): T[] {
  const {
    avoidImages = [],
    interest = [],
    destinationOf,
    categoryOf,
    maxPerDestination = 2,
  } = options;
  const avoid = new Set(avoidImages);
  const ordered =
    interest.length > 0 && destinationOf
      ? rankByDestinationInterest(places, interest, destinationOf)
      : places;

  const out: T[] = [];
  const usedImages = new Set<string>();
  const usedCategories = new Set<string>();
  const perDestination = new Map<string, number>();

  const take = (place: T, onePerCategory: boolean, capByDestination: boolean) => {
    if (out.length >= limit) return;
    const key = place.imageUrl || `placeholder:${out.length}`;
    if (usedImages.has(key)) return;
    const category = categoryOf?.(place) ?? null;
    if (onePerCategory && category && usedCategories.has(category)) return;
    const destination = destinationOf?.(place) ?? null;
    if (capByDestination && destination && (perDestination.get(destination) ?? 0) >= maxPerDestination) {
      return;
    }
    out.push(place);
    usedImages.add(key);
    if (category) usedCategories.add(category);
    if (destination) perDestination.set(destination, (perDestination.get(destination) ?? 0) + 1);
  };

  // 1) clean picks, one per category and at most `maxPerDestination` per city;
  // 2) repeats of a category allowed, the city cap still holds; 3) everything
  // relaxed, then a photo another block already shows — a thin editorial mosaic
  // beats a single-city wall or an empty section.
  for (const place of ordered) if (!avoid.has(place.imageUrl)) take(place, true, true);
  for (const place of ordered) if (!avoid.has(place.imageUrl)) take(place, false, true);
  for (const place of ordered) if (!avoid.has(place.imageUrl)) take(place, false, false);
  for (const place of ordered) if (avoid.has(place.imageUrl)) take(place, false, false);

  return out;
}

/**
 * Editorial guides only.
 *
 * Destination, neighbourhood, community-story and landing content always
 * belongs in the row. A plain `article` only qualifies when it is anchored to a
 * place (a destination or an editorial category) — otherwise it is a
 * help-centre how-to ("how to declare costs", "how to test Wi-Fi") that lives in
 * `/guides` but would read as filler next to the city guides.
 */
const EDITORIAL_GUIDE_TYPES = new Set(['destination_guide', 'neighborhood_guide', 'community_story', 'landing_page']);
const EDITORIAL_GUIDE_CATEGORIES = new Set([
  'city-guides',
  'living-guides',
  'neighborhood-guides',
  'local-guides',
]);

function isEditorialGuide(item: PublishedCmsItem): boolean {
  if (item.redirectTo) return false;
  if (EDITORIAL_GUIDE_TYPES.has(item.contentType)) return true;
  if (item.contentType !== 'article') return false;
  return Boolean(item.destinationSlug) || EDITORIAL_GUIDE_CATEGORIES.has(item.categorySlug ?? '');
}

/** Featured rail: business ranking is already applied by `searchStays`. */
export function pickFeaturedStays(stays: StayCardItem[], limit = HOME_FEATURED_COUNT): StayCardItem[] {
  return stays.slice(0, limit);
}

/**
 * Long-stay deals, de-duplicated against the featured rail while there is
 * alternative supply. Only when fewer than `limit` distinct deals exist do we
 * fall back to repeating a featured stay — a duplicate beats an empty section.
 */
export function pickLongStayDeals(
  stays: StayCardItem[],
  featuredIds: Iterable<string>,
  limit = HOME_DEAL_COUNT
): { deals: StayCardItem[]; repeatsFeatured: boolean } {
  const featured = new Set(featuredIds);
  const byDiscount = stays
    .filter((stay) => stay.dealSavingsPct > 0)
    .sort((a, b) => b.dealSavingsPct - a.dealSavingsPct);

  const distinct = byDiscount.filter((stay) => !featured.has(stay.id)).slice(0, limit);
  if (distinct.length >= limit) return { deals: distinct, repeatsFeatured: false };

  const used = new Set(distinct.map((stay) => stay.id));
  const fillers = byDiscount
    .filter((stay) => featured.has(stay.id) && !used.has(stay.id))
    .slice(0, limit - distinct.length);

  return { deals: [...distinct, ...fillers], repeatsFeatured: fillers.length > 0 };
}

/**
 * Editorial guides for the homepage: de-duplicate the VI/EN pair that shares a
 * translation group (otherwise Da Nang appears twice), prefer the row in the
 * visitor's language, then lead with destination/neighbourhood guides.
 */
export function pickHomeGuides(
  items: PublishedCmsItem[],
  locale: 'vi' | 'en',
  limit = HOME_GUIDE_COUNT,
  options: { interest?: string[] } = {}
): PublishedCmsItem[] {
  const interest = options.interest ?? [];
  const bestByGroup = new Map<string, PublishedCmsItem>();
  for (const item of items) {
    if (!isEditorialGuide(item)) continue;
    const key = item.translationGroupId || item.id;
    const current = bestByGroup.get(key);
    if (!current) {
      bestByGroup.set(key, item);
      continue;
    }
    if (current.locale !== locale && item.locale === locale) {
      bestByGroup.set(key, item);
    }
  }

  const priority: Record<string, number> = {
    destination_guide: 0,
    neighborhood_guide: 1,
    article: 2,
    landing_page: 3,
    community_story: 4,
  };

  // Destination interest outranks content type, so a guest heading to Hanoi
  // sees the Hanoi guide first instead of whichever guide was published last.
  const interestWeight = new Map(interest.map((slug, index) => [slug, index]));
  const weightOf = (item: PublishedCmsItem) =>
    interestWeight.get(item.destinationSlug ?? '') ?? interest.length;

  return [...bestByGroup.values()]
    .sort((a, b) => {
      const byInterest = weightOf(a) - weightOf(b);
      if (byInterest !== 0) return byInterest;
      const byType = (priority[a.contentType] ?? 9) - (priority[b.contentType] ?? 9);
      if (byType !== 0) return byType;
      return (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '');
    })
    .slice(0, limit);
}

/** Cover falls back through CMS fields, then the destination photo, then type. */
export function guideCoverImage(
  item: PublishedCmsItem,
  destinationHeroBySlug: Record<string, string> = {},
  options: {
    /** Candidate photos per destination slug, most relevant first. */
    placeImagesByDestination?: Record<string, string[]>;
    /** Photos an earlier block already shows; skipped while alternatives exist. */
    usedImages?: Iterable<string>;
  } = {}
): string {
  if (item.featuredImageUrl) return item.featuredImageUrl;
  if (item.ogImageUrl) return item.ogImageUrl;
  if (item.destinationSlug) {
    // A real place photo from the same city reads better than repeating the
    // destination tile, which the grid above already shows.
    const used = new Set(options.usedImages ?? []);
    const candidates = options.placeImagesByDestination?.[item.destinationSlug] ?? [];
    const fresh = candidates.find((src) => src && !used.has(src));
    if (fresh) return fresh;
  }
  if (item.destinationSlug && destinationHeroBySlug[item.destinationSlug]) {
    return destinationHeroBySlug[item.destinationSlug];
  }
  switch (item.contentType) {
    case 'destination_guide':
      return '/images/destinations/da-nang.jpg';
    case 'neighborhood_guide':
      return '/images/destinations/hanoi.jpg';
    case 'community_story':
      return '/images/community/nomad-brunch-saigon.jpg';
    case 'landing_page':
      return '/images/hero-vietnam-workation.jpg';
    default:
      return '/images/places/local-dining.jpg';
  }
}
