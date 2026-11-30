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

/**
 * Homepage lifestyle order, fixed by the brief. Slugs are stable, so renaming
 * the label later never breaks the links: every tile opens
 * `/stays?lifestyle=<slug>`.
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

/**
 * Local Discovery slice for the homepage: one card per photo, so the grid never
 * shows the same café photo three times when several seeded places share an
 * image. Order is preserved (featured and best-rated first).
 */
export function pickLocalPlaces<T extends { imageUrl: string }>(places: T[], limit = 6): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const place of places) {
    const key = place.imageUrl || `placeholder:${out.length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(place);
    if (out.length >= limit) break;
  }
  return out;
}

/** Editorial guides that belong in the help centre, not the homepage rail. */
const TECHNICAL_GUIDE_SLUGS = new Set(['wifi-speed-test-guide']);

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
  limit = HOME_GUIDE_COUNT
): PublishedCmsItem[] {
  const bestByGroup = new Map<string, PublishedCmsItem>();
  for (const item of items) {
    if (TECHNICAL_GUIDE_SLUGS.has(item.slug) || item.redirectTo) continue;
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

  return [...bestByGroup.values()]
    .sort((a, b) => {
      const byType = (priority[a.contentType] ?? 9) - (priority[b.contentType] ?? 9);
      if (byType !== 0) return byType;
      return (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '');
    })
    .slice(0, limit);
}

/** Cover falls back through CMS fields, then the destination photo, then type. */
export function guideCoverImage(
  item: PublishedCmsItem,
  destinationHeroBySlug: Record<string, string> = {}
): string {
  if (item.featuredImageUrl) return item.featuredImageUrl;
  if (item.ogImageUrl) return item.ogImageUrl;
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
