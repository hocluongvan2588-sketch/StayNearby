// @vitest-environment jsdom
/**
 * Guides rail contract (homepage "Cẩm nang lưu trú & Khám phá Việt Nam").
 *
 * These are CMS blog/guide articles, and on the homepage they must speak the
 * same visual language as every other guest rail: system cover ratio and
 * radius, card-title tier (16px semibold — serif stays with the wordmark and
 * the home hero), honest meta only. When the CMS carries no cover image the
 * cover becomes a typographic panel instead of vanishing, and the homepage
 * grid only opens a third column when three guides are live, so two stories
 * never leave a hole in the row.
 */
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { GuideCard } from '@/components/GuideCard';
import type { PublishedCmsItem } from '@/modules/cms';

function guide(overrides: Partial<PublishedCmsItem> = {}): PublishedCmsItem {
  return {
    id: 'c-1',
    contentType: 'destination_guide',
    category: 'guides',
    categorySlug: 'guides',
    categoryNameEn: 'City guide',
    categoryNameVi: 'Cẩm nang thành phố',
    locale: 'vi',
    translationGroupId: 'tg-1',
    slug: 'cam-nang-da-nang',
    titleEn: '30 days in An Thuong',
    titleVi: '30 ngày ở An Thượng',
    excerptEn: 'Costs, internet and coworking near the beach.',
    excerptVi: 'Chi phí, hạ tầng internet và coworking gần biển.',
    bodyEn: 'Costs, internet and coworking near the beach. Longer body copy.',
    bodyVi: 'Chi phí, hạ tầng internet và coworking gần biển. Bản dài hơn.',
    docEn: {},
    docVi: {},
    featuredImageUrl: '',
    destinationId: 'd-1',
    destinationSlug: 'da-nang',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    seoTitle: '',
    seoDescription: '',
    ogTitle: '',
    ogDescription: '',
    ogImageUrl: '',
    canonicalUrl: '',
    redirectTo: '',
    robotsIndex: true,
    robotsFollow: true,
    schemaType: 'Article',
    breadcrumbTitle: '',
    readingTimeMinutes: 6,
    wordCount: 1200,
    authorName: null,
    publishedAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    alternates: [],
    ...overrides,
  } as PublishedCmsItem;
}

afterEach(() => cleanup());

describe('guide card', () => {
  it('keeps the cover in the shared system even without a CMS image', () => {
    const { container } = render(<GuideCard guide={guide()} locale="vi" />);
    const cover = container.querySelector('.aspect-\\[4\\/3\\].rounded-2xl');
    expect(cover).not.toBeNull();
    // The typographic fallback names the destination — real data, no filler.
    expect(cover?.textContent).toContain('Đà Nẵng');
    expect(cover?.textContent).toContain('Cẩm nang');
    expect(container.querySelector('img')).toBeNull();
  });

  it('leads with the CMS cover image when one exists', () => {
    render(<GuideCard guide={guide({ featuredImageUrl: '/images/guide.jpg' })} locale="vi" />);
    const img = screen.getByRole('img', { name: '30 ngày ở An Thượng' });
    expect(img.getAttribute('src')).toBe('/images/guide.jpg');
  });

  it('uses the card-title tier, not the hero serif', () => {
    const { container } = render(<GuideCard guide={guide()} locale="vi" />);
    const title = container.querySelector('h3');
    expect(title?.textContent).toBe('30 ngày ở An Thượng');
    expect(title?.className).toContain('text-[16px]');
    expect(title?.className).not.toContain('font-serif-display');
    // Meta line: place + reading time, both real fields.
    expect(container.textContent).toContain('Đà Nẵng · 6 phút đọc');
    // Excerpt comes from the excerpt, not a hard 160-char slice of the body.
    expect(container.textContent).toContain('Chi phí, hạ tầng internet và coworking gần biển.');
  });

  it('localizes the reading-time meta', () => {
    const { container } = render(<GuideCard guide={guide()} locale="en" />);
    expect(container.textContent).toContain('Da Nang · 6 min read');
  });
});

describe('homepage guides grid', () => {
  const page = readFileSync(path.join(process.cwd(), 'src/app/page.tsx'), 'utf8');

  it('opens the third column only when three guides are live', () => {
    expect(page).toContain("cmsGuides.length >= 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'");
  });

  it('renders the rail through the shared card, with no sliced body copy', () => {
    expect(page).toContain('<GuideCard key={g.id} guide={g} locale={prefs.locale} />');
    expect(page).not.toContain('slice(0, 160)');
  });
});
