import { describe, expect, it } from 'vitest';

import {
  arrangeLocalMosaic,
  countStaysByLifestyle,
  destinationInterest,
  guideCoverImage,
  HOME_FEATURED_COUNT,
  orderHomeLifestyles,
  pickFeaturedStays,
  pickHomeGuides,
  pickLocalPlaces,
  pickLongStayDeals,
  pickPopularDestinations,
  rankByDestinationInterest,
} from '@/lib/home';
import type { StayCardItem } from '@/modules/catalog';
import type { PublishedCmsItem } from '@/modules/cms';

const stay = (id: string, dealSavingsPct: number, lifestyleSlugs: string[] = []) =>
  ({ id, slug: id, dealSavingsPct, lifestyleSlugs }) as unknown as StayCardItem;

const guide = (
  overrides: Partial<PublishedCmsItem> & { id: string; contentType: PublishedCmsItem['contentType'] }
) =>
  ({
    slug: overrides.id,
    locale: 'en',
    translationGroupId: overrides.id,
    titleEn: overrides.id,
    titleVi: overrides.id,
    excerptEn: '',
    excerptVi: '',
    bodyEn: '',
    bodyVi: '',
    featuredImageUrl: '',
    ogImageUrl: '',
    categorySlug: null,
    destinationSlug: null,
    destinationNameEn: null,
    destinationNameVi: null,
    categoryNameEn: null,
    categoryNameVi: null,
    redirectTo: '',
    publishedAt: '2026-01-01T00:00:00.000Z',
    readingTimeMinutes: 3,
    ...overrides,
  }) as unknown as PublishedCmsItem;

describe('featured + deals selection', () => {
  const stays = [
    stay('a', 10),
    stay('b', 20),
    stay('c', 30),
    stay('d', 40),
    stay('e', 0),
    stay('f', 50),
  ];

  it('caps the featured rail', () => {
    expect(pickFeaturedStays(stays, 3).map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(HOME_FEATURED_COUNT).toBeGreaterThan(0);
  });

  it('de-duplicates deals against the featured rail when supply allows', () => {
    const { deals, repeatsFeatured } = pickLongStayDeals(stays, ['f', 'e'], 3);
    expect(deals.map((s) => s.id)).toEqual(['d', 'c', 'b']);
    expect(repeatsFeatured).toBe(false);
  });

  it('only repeats a featured stay when there is no alternative', () => {
    const { deals, repeatsFeatured } = pickLongStayDeals(stays, ['b', 'c', 'd'], 3);
    expect(deals.map((s) => s.id)).toEqual(['f', 'a', 'd']);
    expect(repeatsFeatured).toBe(true);
  });

  it('ignores stays without a discount', () => {
    const { deals } = pickLongStayDeals([stay('e', 0)], ['x'], 3);
    expect(deals).toEqual([]);
  });
});

describe('lifestyle section', () => {
  it('keeps the brief order and drops unknown slugs', () => {
    const ordered = orderHomeLifestyles([
      { slug: 'island-life', nameEn: 'Work & retreat' },
      { slug: 'beach-surf', nameEn: 'Beachside living' },
      { slug: 'retired-slug', nameEn: 'Gone' },
    ]);
    expect(ordered.map((l) => l.slug)).toEqual(['beach-surf', 'island-life']);
  });

  it('counts live stays per lifestyle', () => {
    const counts = countStaysByLifestyle([
      stay('a', 0, ['beach-surf', 'city-pulse']),
      stay('b', 0, ['beach-surf']),
      stay('c', 0, []),
    ]);
    expect(counts).toEqual({ 'beach-surf': 2, 'city-pulse': 1 });
  });
});

describe('popular destinations', () => {
  it('orders by live supply and keeps the limit', () => {
    const destinations = [
      { slug: 'a', nameEn: 'An', liveStaysCount: 1 },
      { slug: 'b', nameEn: 'Binh', liveStaysCount: 4 },
      { slug: 'c', nameEn: 'Ca', liveStaysCount: 2 },
    ];
    expect(pickPopularDestinations(destinations, 2).map((d) => d.slug)).toEqual(['b', 'c']);
  });

  it('breaks ties by name and does not mutate the input', () => {
    const destinations = [
      { slug: 'z', nameEn: 'Zed', liveStaysCount: 2 },
      { slug: 'a', nameEn: 'An', liveStaysCount: 2 },
    ];
    const picked = pickPopularDestinations(destinations, 2);
    expect(picked.map((d) => d.slug)).toEqual(['a', 'z']);
    expect(destinations.map((d) => d.slug)).toEqual(['z', 'a']);
  });
});

describe('local life section', () => {
  it('shows one card per photo and keeps the incoming order', () => {
    const places = [
      { name: 'A', imageUrl: '/a.jpg' },
      { name: 'B', imageUrl: '/b.jpg' },
      { name: 'C', imageUrl: '/a.jpg' },
      { name: 'D', imageUrl: '/d.jpg' },
    ];
    expect(pickLocalPlaces(places, 6).map((p) => p.name)).toEqual(['A', 'B', 'D']);
  });

  it('respects the limit', () => {
    const places = Array.from({ length: 5 }, (_, i) => ({ name: `P${i}`, imageUrl: `/p${i}.jpg` }));
    expect(pickLocalPlaces(places, 3)).toHaveLength(3);
  });

  it('steps around photos another homepage block already shows', () => {
    const places = [
      { name: 'A', imageUrl: '/a.jpg' },
      { name: 'B', imageUrl: '/b.jpg' },
      { name: 'C', imageUrl: '/c.jpg' },
    ];
    expect(pickLocalPlaces(places, 2, { avoidImages: ['/a.jpg'] }).map((p) => p.name)).toEqual(['B', 'C']);
  });

  it('still fills the section when every place shares a taken photo', () => {
    const places = [
      { name: 'A', imageUrl: '/a.jpg' },
      { name: 'B', imageUrl: '/b.jpg' },
    ];
    expect(pickLocalPlaces(places, 2, { avoidImages: ['/a.jpg', '/b.jpg'] })).toHaveLength(2);
  });

  it('spreads categories before repeating one', () => {
    const places = [
      { name: 'cafe-1', imageUrl: '/1.jpg', category: 'cafe' },
      { name: 'cafe-2', imageUrl: '/2.jpg', category: 'cafe' },
      { name: 'market', imageUrl: '/3.jpg', category: 'essential' },
      { name: 'beach', imageUrl: '/4.jpg', category: 'attraction' },
    ];
    const picked = pickLocalPlaces(places, 3, { categoryOf: (p) => p.category });
    expect(picked.map((p) => p.name)).toEqual(['cafe-1', 'market', 'beach']);
  });

  it('ranks the guest\'s destinations first, keeping the order otherwise', () => {
    const places = [
      { name: 'hanoi-1', imageUrl: '/1.jpg', destination: 'hanoi' },
      { name: 'danang-1', imageUrl: '/2.jpg', destination: 'da-nang' },
      { name: 'hanoi-2', imageUrl: '/3.jpg', destination: 'hanoi' },
    ];
    const picked = pickLocalPlaces(places, 3, {
      interest: ['da-nang'],
      destinationOf: (p) => p.destination,
    });
    expect(picked.map((p) => p.name)).toEqual(['danang-1', 'hanoi-1', 'hanoi-2']);
  });
});

describe('destination interest', () => {
  it('reads the next trip first, then saved and recently viewed stays', () => {
    expect(
      destinationInterest({
        tripDestinationSlug: 'hanoi',
        savedDestinationSlugs: ['da-nang', 'hanoi'],
        recentDestinationSlugs: [null, 'da-lat', 'da-nang'],
      })
    ).toEqual(['hanoi', 'da-nang', 'da-lat']);
  });

  it('is empty for a guest with no history, so nothing is re-ordered', () => {
    expect(destinationInterest({})).toEqual([]);
    const items = [{ slug: 'a' }, { slug: 'b' }];
    expect(rankByDestinationInterest(items, [], (item) => item.slug).map((i) => i.slug)).toEqual([
      'a',
      'b',
    ]);
  });

  it('is a stable re-rank', () => {
    const items = [
      { slug: 'a', city: 'hanoi' },
      { slug: 'b', city: 'da-nang' },
      { slug: 'c', city: 'hanoi' },
    ];
    expect(
      rankByDestinationInterest(items, ['hanoi'], (item) => item.city).map((i) => i.slug)
    ).toEqual(['a', 'c', 'b']);
  });
});

describe('local mosaic arrangement', () => {
  it('gives the big frames to scene-setting categories', () => {
    const places = [
      { name: 'market', category: 'essential' },
      { name: 'bar', category: 'entertainment' },
      { name: 'lanterns', category: 'attraction' },
      { name: 'cafe', category: 'cafe' },
    ];
    expect(
      arrangeLocalMosaic([...places], (p) => p.category).map((p) => p.name)
    ).toEqual(['lanterns', 'bar', 'market', 'cafe']);
  });
});

describe('guide selection', () => {
  it('collapses the VI/EN pair of one article into the visitor locale', () => {
    const items = [
      guide({
        id: 'en-row',
        contentType: 'article',
        translationGroupId: 'g1',
        locale: 'en',
        destinationSlug: 'da-nang',
      }),
      guide({
        id: 'vi-row',
        contentType: 'article',
        translationGroupId: 'g1',
        locale: 'vi',
        destinationSlug: 'da-nang',
      }),
    ];
    expect(pickHomeGuides(items, 'vi').map((g) => g.id)).toEqual(['vi-row']);
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['en-row']);
  });

  it('leads with destination and neighbourhood guides', () => {
    const items = [
      guide({
        id: 'article-1',
        contentType: 'article',
        destinationSlug: 'da-nang',
        publishedAt: '2026-11-30T00:00:00.000Z',
      }),
      guide({ id: 'dest-1', contentType: 'destination_guide' }),
      guide({ id: 'hood-1', contentType: 'neighborhood_guide' }),
    ];
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['dest-1', 'hood-1', 'article-1']);
  });

  it('puts the guide for the destination the guest cares about first', () => {
    const items = [
      guide({ id: 'da-nang', contentType: 'destination_guide', destinationSlug: 'da-nang' }),
      guide({ id: 'hanoi', contentType: 'neighborhood_guide', destinationSlug: 'hanoi' }),
    ];
    expect(pickHomeGuides(items, 'en', 3, { interest: ['hanoi'] }).map((g) => g.id)).toEqual([
      'hanoi',
      'da-nang',
    ]);
    // No history -> the normal type/date order stands.
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['da-nang', 'hanoi']);
  });

  it('keeps help-centre how-tos off the editorial row', () => {
    const items = [
      guide({ id: 'how-to-declare-costs', contentType: 'article' }),
      guide({ id: 'hanoi-living', contentType: 'article', categorySlug: 'living-guides' }),
      guide({ id: 'da-nang', contentType: 'destination_guide' }),
    ];
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['da-nang', 'hanoi-living']);
  });

  it('drops technical how-tos and redirected drafts', () => {
    const items = [
      guide({ id: 'wifi-speed-test-guide', contentType: 'article' }),
      guide({ id: 'moved', contentType: 'article', redirectTo: '/guides/elsewhere' }),
      guide({ id: 'keep', contentType: 'article', destinationSlug: 'hanoi' }),
    ];
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['keep']);
  });

  it('stops at the requested count', () => {
    const items = Array.from({ length: 6 }, (_, i) =>
      guide({ id: `g${i}`, contentType: 'article', destinationSlug: 'da-nang' })
    );
    expect(pickHomeGuides(items, 'en', 3)).toHaveLength(3);
  });
});

describe('guide covers', () => {
  it('prefers the CMS image, then the destination photo, then the type default', () => {
    const withImage = guide({ id: 'a', contentType: 'article', featuredImageUrl: '/cms.jpg' });
    expect(guideCoverImage(withImage)).toBe('/cms.jpg');

    const destinationGuide = guide({
      id: 'b',
      contentType: 'destination_guide',
      destinationSlug: 'da-nang',
    });
    expect(guideCoverImage(destinationGuide, { 'da-nang': '/images/destinations/da-nang.jpg' })).toBe(
      '/images/destinations/da-nang.jpg'
    );
    expect(guideCoverImage(destinationGuide)).toBe('/images/destinations/da-nang.jpg');

    const plainArticle = guide({ id: 'c', contentType: 'article' });
    expect(guideCoverImage(plainArticle)).toMatch(/^\/images\//);
  });

  it('prefers a real place photo from the same city over the destination tile', () => {
    const item = guide({ id: 'hanoi', contentType: 'neighborhood_guide', destinationSlug: 'hanoi' });
    const options = {
      placeImagesByDestination: { hanoi: ['/used.jpg', '/hanoi-yoga.jpg'] },
      usedImages: ['/used.jpg'],
    };
    expect(guideCoverImage(item, { hanoi: '/images/destinations/hanoi.jpg' }, options)).toBe(
      '/hanoi-yoga.jpg'
    );
    // Every place photo already taken -> fall back to the destination photo.
    expect(
      guideCoverImage(item, { hanoi: '/images/destinations/hanoi.jpg' }, {
        ...options,
        usedImages: ['/used.jpg', '/hanoi-yoga.jpg'],
      })
    ).toBe('/images/destinations/hanoi.jpg');
  });
});
