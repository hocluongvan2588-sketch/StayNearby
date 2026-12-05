// @vitest-environment jsdom
/**
 * The homepage guides section is an editorial 60/40 spread: one featured
 * story with a 16:9 cover, place and reading time on the left; up to three
 * further stories as a thumbnail list on the right. It follows the number of
 * stories the CMS actually publishes (one to four, already filtered to
 * published upstream), never wraps a story in a card or a background, and
 * when a story has no cover of its own the photograph of the destination it
 * is about stands in — the old typographic placeholder panel is gone.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DestinationSummary } from '@/modules/catalog';
import type { PublishedCmsItem } from '@/modules/cms';
import { HomeGuidesSection } from '@/components/HomeGuidesSection';

const DESTINATIONS = [
  {
    slug: 'hanoi',
    nameEn: 'Hanoi',
    nameVi: 'Hà Nội',
    heroImage: '/images/destinations/hanoi.jpg',
  },
  {
    slug: 'da-nang',
    nameEn: 'Da Nang',
    nameVi: 'Đà Nẵng',
    heroImage: '/images/destinations/da-nang.jpg',
  },
] as unknown as DestinationSummary[];

let seq = 0;
function guide(over: Partial<PublishedCmsItem> = {}): PublishedCmsItem {
  seq += 1;
  return {
    id: `cms-${seq}`,
    slug: `guide-${seq}`,
    contentType: 'destination_guide',
    titleEn: `Story number ${seq} in English`,
    titleVi: `Câu chuyện số ${seq} tiếng Việt`,
    excerptEn: `Standfirst ${seq} for the English reader.`,
    excerptVi: `Sa-pô ${seq} cho bạn đọc tiếng Việt.`,
    bodyEn: '',
    bodyVi: '',
    featuredImageUrl: '',
    ogImageUrl: '',
    destinationSlug: 'hanoi',
    destinationNameEn: 'Hanoi',
    destinationNameVi: 'Hà Nội',
    categoryNameEn: null,
    categoryNameVi: null,
    readingTimeMinutes: 2,
    ...over,
  } as unknown as PublishedCmsItem;
}

function guideWith(over: Partial<PublishedCmsItem>): PublishedCmsItem {
  return guide(over);
}

afterEach(() => {
  cleanup();
});

describe('HomeGuidesSection — editorial 60/40 spread', () => {
  it('leads with one featured story and lists up to three more, in Vietnamese', () => {
    const guides = [guide(), guide(), guide(), guide(), guide()];
    const { getAllByTestId, getByTestId, container } = render(
      <HomeGuidesSection guides={guides} destinations={DESTINATIONS} locale="vi" />
    );
    expect(container.textContent).toContain('Cẩm nang địa phương');
    expect(container.textContent).toContain('Xem tất cả');

    const featured = getByTestId('guide-featured');
    expect(featured.getAttribute('href')).toBe(`/guides/${guides[0].slug}`);
    expect(featured.textContent).toContain('Câu chuyện số 1 tiếng Việt');
    expect(featured.textContent).toContain('Hà Nội · 2 phút đọc');

    const rows = getAllByTestId('guide-row');
    expect(rows).toHaveLength(3); // four stories in, three listed beside the featured
    expect(rows[0].getAttribute('href')).toBe(`/guides/${guides[1].slug}`);
    expect(rows[2].getAttribute('href')).toBe(`/guides/${guides[3].slug}`);
  });

  it('reads the header and meta in English', () => {
    const { container, getByTestId } = render(
      <HomeGuidesSection guides={[guide()]} destinations={DESTINATIONS} locale="en" />
    );
    expect(container.textContent).toContain('Local guides');
    expect(container.textContent).toContain('View all guides');
    expect(getByTestId('guide-featured').textContent).toContain('Hanoi · 2 min read');
  });

  it('follows the number of published stories: two, then one', () => {
    const two = [guide(), guide()];
    const r1 = render(<HomeGuidesSection guides={two} destinations={DESTINATIONS} locale="vi" />);
    expect(r1.getAllByTestId('guide-row')).toHaveLength(1);
    cleanup();

    const r2 = render(<HomeGuidesSection guides={[guide()]} destinations={DESTINATIONS} locale="vi" />);
    expect(r2.queryByTestId('guide-row')).toBeNull();
    expect(r2.getByTestId('guide-featured')).toBeTruthy();
    cleanup();

    const r3 = render(<HomeGuidesSection guides={[]} destinations={DESTINATIONS} locale="vi" />);
    expect(r3.container.firstChild).toBeNull();
  });

  it('covers a story with the photograph of the destination it is about', () => {
    const own = guideWith({ featuredImageUrl: '/images/guide-own.jpg', destinationSlug: 'da-nang' });
    const bare = guideWith({ destinationSlug: 'da-nang' });
    const { getByTestId, getAllByTestId } = render(
      <HomeGuidesSection guides={[bare, own]} destinations={DESTINATIONS} locale="vi" />
    );
    // The featured story has no cover of its own: Da Nang's photograph stands in.
    const featuredImg = getByTestId('guide-featured').querySelector('img');
    expect(featuredImg?.getAttribute('src')).toBe('/images/destinations/da-nang.jpg');
    // A story's own cover always wins.
    const rowImg = getAllByTestId('guide-row')[0].querySelector('img');
    expect(rowImg?.getAttribute('src')).toBe('/images/guide-own.jpg');
  });

  it('leads with the title when no photograph exists at all, and never fakes a panel', () => {
    const bare = guideWith({ destinationSlug: null, destinationNameEn: null, destinationNameVi: null });
    const { getByTestId, container } = render(
      <HomeGuidesSection guides={[bare]} destinations={DESTINATIONS} locale="vi" />
    );
    const featured = getByTestId('guide-featured');
    expect(featured.querySelector('img')).toBeNull();
    expect(featured.textContent).toContain('Câu chuyện số');
    // The old placeholder furniture — eyebrow, city-name panel — is gone.
    expect(container.querySelector('[class*="tracking-[0.16em]"]')).toBeNull();
    expect(container.textContent).not.toContain('Khám phá Việt Nam');
    // No cards, no backgrounds, no shadows, no gradients on the stories.
    expect(container.querySelector('[class*="shadow"]')).toBeNull();
    expect(container.querySelector('[class*="gradient"]')).toBeNull();
  });
});
