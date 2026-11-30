import { describe, expect, it } from 'vitest';

import {
  countStaysByLifestyle,
  guideCoverImage,
  HOME_FEATURED_COUNT,
  orderHomeLifestyles,
  pickFeaturedStays,
  pickHomeGuides,
  pickLocalPlaces,
  pickLongStayDeals,
  pickPopularDestinations,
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
});

describe('guide selection', () => {
  it('collapses the VI/EN pair of one article into the visitor locale', () => {
    const items = [
      guide({ id: 'en-row', contentType: 'article', translationGroupId: 'g1', locale: 'en' }),
      guide({ id: 'vi-row', contentType: 'article', translationGroupId: 'g1', locale: 'vi' }),
    ];
    expect(pickHomeGuides(items, 'vi').map((g) => g.id)).toEqual(['vi-row']);
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['en-row']);
  });

  it('leads with destination and neighbourhood guides', () => {
    const items = [
      guide({ id: 'article-1', contentType: 'article', publishedAt: '2026-11-30T00:00:00.000Z' }),
      guide({ id: 'dest-1', contentType: 'destination_guide' }),
      guide({ id: 'hood-1', contentType: 'neighborhood_guide' }),
    ];
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['dest-1', 'hood-1', 'article-1']);
  });

  it('drops technical how-tos and redirected drafts', () => {
    const items = [
      guide({ id: 'wifi-speed-test-guide', contentType: 'article' }),
      guide({ id: 'moved', contentType: 'article', redirectTo: '/guides/elsewhere' }),
      guide({ id: 'keep', contentType: 'article' }),
    ];
    expect(pickHomeGuides(items, 'en').map((g) => g.id)).toEqual(['keep']);
  });

  it('stops at the requested count', () => {
    const items = Array.from({ length: 6 }, (_, i) => guide({ id: `g${i}`, contentType: 'article' }));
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
});
