// @vitest-environment jsdom
/**
 * The /guides index, end to end through the server page: one published pull,
 * the view filtered in memory, and a category filter that only offers
 * categories which actually carry published stories (the old chip row sent
 * three of five chips to an empty page). The rendering is the editorial
 * index — serif headline, underlined-text filter, featured story plus
 * hairline rows, destination photograph standing in for a missing cover —
 * with no cards, badges or icons anywhere.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DestinationSummary } from '@/modules/catalog';
import type { PublishedCmsItem } from '@/modules/cms';
import type { CmsCategoryItem } from '@/modules/cms-vietnomad';

let mockLocale: 'vi' | 'en' = 'vi';

const CATEGORIES = [
  { id: 'c1', slug: 'living-guides', nameEn: 'Living Guides', nameVi: 'Cẩm nang sinh hoạt' },
  { id: 'c2', slug: 'city-guides', nameEn: 'City Guides', nameVi: 'Cẩm nang thành phố' },
  {
    id: 'c3',
    slug: 'neighborhood-guides',
    nameEn: 'Neighborhood Guides',
    nameVi: 'Cẩm nang khu vực',
  },
] as unknown as CmsCategoryItem[];

const DESTINATIONS = [
  { slug: 'da-nang', nameEn: 'Da Nang', nameVi: 'Đà Nẵng', heroImage: '/images/destinations/da-nang.jpg' },
  { slug: 'hanoi', nameEn: 'Hanoi', nameVi: 'Hà Nội', heroImage: '/images/destinations/hanoi.jpg' },
] as unknown as DestinationSummary[];

function guide(over: Partial<PublishedCmsItem>): PublishedCmsItem {
  return {
    id: over.id,
    slug: over.slug,
    contentType: 'destination_guide',
    titleEn: over.titleEn,
    titleVi: over.titleVi,
    excerptEn: over.excerptEn ?? '',
    excerptVi: over.excerptVi ?? '',
    bodyEn: '',
    bodyVi: '',
    featuredImageUrl: over.featuredImageUrl ?? '',
    ogImageUrl: '',
    categorySlug: over.categorySlug,
    categoryNameEn: over.categoryNameEn ?? 'Living Guides',
    categoryNameVi: over.categoryNameVi ?? 'Cẩm nang sinh hoạt',
    destinationSlug: over.destinationSlug ?? null,
    destinationNameEn: over.destinationNameEn ?? null,
    destinationNameVi: over.destinationNameVi ?? null,
    readingTimeMinutes: 2,
  } as unknown as PublishedCmsItem;
}

const PUBLISHED = [
  guide({
    id: 'g1',
    slug: 'an-thuong',
    titleEn: 'Thirty days in An Thuong',
    titleVi: 'Ba mươi ngày ở An Thượng',
    excerptEn: 'Fiber, markets and coffee.',
    excerptVi: 'Cáp quang, chợ và cà phê.',
    categorySlug: 'living-guides',
    destinationSlug: 'da-nang',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
  }),
  guide({
    id: 'g2',
    slug: 'tay-ho',
    titleEn: 'Tay Ho, a calm base',
    titleVi: 'Tây Hồ, điểm trú yên tĩnh',
    categorySlug: 'neighborhood-guides',
    categoryNameEn: 'Neighborhood Guides',
    categoryNameVi: 'Cẩm nang khu vực',
    destinationSlug: 'hanoi',
    destinationNameEn: 'Hanoi',
    destinationNameVi: 'Hà Nội',
  }),
  guide({
    id: 'g3',
    slug: 'wifi',
    titleEn: 'How to test your Wi-Fi',
    titleVi: 'Cách đo Wi-Fi của bạn',
    categorySlug: 'living-guides',
    featuredImageUrl: '/images/own-cover.jpg',
  }),
];

vi.mock('@/lib/preferences', () => ({
  getServerPreferences: async () => ({ locale: mockLocale, currency: 'VND' }),
}));
vi.mock('@/modules/cms', () => ({
  getPublishedCmsContents: async () => PUBLISHED,
}));
vi.mock('@/modules/cms-vietnomad', () => ({
  listCmsCategories: async () => CATEGORIES,
}));
vi.mock('@/modules/catalog', () => ({
  getDestinations: async () => DESTINATIONS,
}));

import GuidesIndexPage from '@/app/guides/page';

async function page(params: { category?: string; destination?: string } = {}) {
  const ui = await GuidesIndexPage({ searchParams: Promise.resolve(params) });
  return render(ui);
}

afterEach(() => {
  cleanup();
});

describe('/guides — editorial index', () => {
  it('opens with the featured story and indexes the rest, in Vietnamese', async () => {
    mockLocale = 'vi';
    const { container, getByTestId, getAllByTestId } = await page();

    expect(container.textContent).toContain('Cẩm nang địa phương');
    expect(container.textContent).toContain('Visa Việt Nam — nguồn thông tin chính thức');

    const featured = getByTestId('guide-index-featured');
    expect(featured.getAttribute('href')).toBe('/guides/an-thuong');
    // No cover in the CMS: the destination's photograph stands in.
    expect(featured.querySelector('img')?.getAttribute('src')).toBe(
      '/images/destinations/da-nang.jpg'
    );
    expect(featured.textContent).toContain('Cẩm nang sinh hoạt · Đà Nẵng · 2 phút đọc');

    const rows = getAllByTestId('guide-index-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('href')).toBe('/guides/tay-ho');
    // A story's own cover wins over any fallback.
    expect(rows[1].querySelector('img')?.getAttribute('src')).toBe('/images/own-cover.jpg');
  });

  it('offers only categories that carry published stories', async () => {
    mockLocale = 'vi';
    const { container, queryByText } = await page();
    expect(container.textContent).toContain('Cẩm nang sinh hoạt');
    expect(container.textContent).toContain('Cẩm nang khu vực');
    // city-guides has nothing published: no chip, no dead-end filter.
    expect(queryByText('Cẩm nang thành phố')).toBeNull();
  });

  it('filters by category and marks the active one with the underline', async () => {
    mockLocale = 'vi';
    const { getByTestId, getAllByTestId, getByText } = await page({ category: 'living-guides' });
    expect(getByTestId('guide-index-featured').getAttribute('href')).toBe('/guides/an-thuong');
    expect(getAllByTestId('guide-index-row')).toHaveLength(1);
    expect(getByText('Cẩm nang sinh hoạt').className).toContain('underline');
    expect(getByText('Tất cả').className).not.toContain('underline');
  });

  it('answers an empty view with one plain sentence, no frame', async () => {
    mockLocale = 'vi';
    const { container, queryByTestId } = await page({ category: 'city-guides' });
    expect(container.textContent).toContain('Chưa có bài viết nào được xuất bản trong mục này.');
    expect(queryByTestId('guide-index-featured')).toBeNull();
    expect(container.querySelector('[class*="dashed"]')).toBeNull();
  });

  it('filters by destination and reads the index in English', async () => {
    mockLocale = 'en';
    const { container, getByTestId, queryByTestId } = await page({ destination: 'hanoi' });
    expect(container.textContent).toContain('Local guides');
    expect(getByTestId('guide-index-featured').getAttribute('href')).toBe('/guides/tay-ho');
    expect(getByTestId('guide-index-featured').textContent).toContain('Hanoi · 2 min read');
    expect(queryByTestId('guide-index-row')).toBeNull();
  });

  it('carries no cards, badges or icons', async () => {
    mockLocale = 'en';
    const { container } = await page();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[class*="rounded-full"]')).toBeNull();
    expect(container.querySelector('[class*="shadow"]')).toBeNull();
    expect(container.querySelector('[class*="gradient"]')).toBeNull();
  });
});
