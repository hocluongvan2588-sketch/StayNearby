// @vitest-environment jsdom
/**
 * Stay card (DOM-level): the Airbnb-form redesign, pinned in the markup.
 *
 * Real-browser screenshots are not available in this sandbox, so these tests
 * pin the contract the redesign promises, class by class:
 *  - the photo is SQUARE with a generous radius, and nothing is laid over it
 *    but the save heart and the carousel dots — the Wi-Fi badge and the deal
 *    badge that used to sticker the photo are gone from it;
 *  - the body is THREE lines on a phone card: title, area, price+rating. The
 *    area is the card-safe label (`formatCardLocation`), never the ward or
 *    street stored in stays.neighborhood_*;
 *  - price and rating share line 3 like the Airbnb app's
 *    "575.626 ₫ cho 2 đêm · ★ 4,84"; a curated promotion leads the price as an
 *    inline percentage, and the ordinary week-vs-month step never poses as one;
 *  - Wi-Fi speed, the monthly rate, the review count and the readiness chip are
 *    real signals that need width, so each is `hidden` below 19rem of CARD
 *    width and returns at `@min-[19rem]` — a phone rail card is ~154px and
 *    stays three quiet lines, a desktop grid card reads richer;
 *  - the rail keeps two full cards plus a sliver of the third on mobile
 *    (w-[44%] items in a gap-3 scroller), which is the invitation to scroll.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StayCard } from '@/components/StayCard';
import { StayRow } from '@/components/StayRow';
import { formatMoneyFromVnd } from '@/lib/i18n';
import type { StayCardItem } from '@/modules/catalog';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: unknown; children: React.ReactNode }) => (
    <a href={typeof href === 'string' ? href : '#'} {...rest}>
      {children}
    </a>
  ),
}));

let mockLocale: 'vi' | 'en' = 'vi';
vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => formatMoneyFromVnd(vnd, 'VND'),
  }),
}));
vi.mock('@/components/AuthProvider', () => ({
  useAuthedAction: () => (action: () => void) => action(),
}));

/** The live Son Tra card: the one whose title and address were both wrong. */
function makeStay(overrides: Partial<StayCardItem> = {}): StayCardItem {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'son-tra-peninsula-terrace-da-nang',
    titleEn: 'Son Tra Horizon Terrace',
    titleVi: 'Căn Hộ Ban Công Sơn Trà',
    subtitleEn: 'Panoramic terrace residence overlooking Da Nang bay',
    subtitleVi: 'Căn hộ ban công toàn cảnh vịnh Đà Nẵng & bán đảo Sơn Trà',
    destinationSlug: 'da-nang',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    neighborhoodEn: 'Son Tra Peninsula, Da Nang',
    neighborhoodVi: 'Bán đảo Sơn Trà, Đà Nẵng',
    propertyType: 'apartment',
    businessModel: 'booking_flow',
    isInstantBook: true,
    cancellationPolicy: 'moderate',
    wifiHasService: true,
    wifiDownloadMbps: 610,
    wifiUploadMbps: 520,
    wifiPingMs: 4,
    wifiJitterMs: 2,
    verificationTier: 'VIETNOMAD_CERTIFIED',
    isWifiVerified: true,
    isWorkReady: true,
    verifiedAt: '2026-09-14T09:00:00.000Z',
    hasWorkspace: true,
    hasErgonomicChair: true,
    hasExternalMonitor: false,
    hasCallBooth: false,
    kitchenType: 'full',
    laundryType: 'in_unit',
    petFriendly: false,
    googleRating: null,
    googleReviewCount: null,
    guestReviewsAvg: 4.9,
    guestReviewsCount: 44,
    isReadyNow: true,
    earliestAvailableDate: '2026-12-01',
    hasValidWindow: true,
    icalSyncStatus: 'synced (18 dates locked)',
    selectedStayNights: null,
    selectedStayTotalVnd: null,
    heroImage: '/images/stays/son-tra-hero.jpg',
    galleryImages: ['/images/stays/son-tra-2.jpg'],
    mapX: 62,
    mapY: 34,
    isEntirePlace: true,
    bedrooms: 2,
    bathrooms: 2,
    areaSqm: 78,
    bedsCount: 2,
    maxGuests: 4,
    nearestCoworking: null,
    lifestyleSlugs: ['beach'],
    weekDisplayVnd: 9968000,
    monthDisplayVnd: 27888000,
    weekFeeOnlineVnd: 1068000,
    weekPayAtCheckinVnd: 8900000,
    monthFeeOnlineVnd: 2988000,
    monthPayAtCheckinVnd: 24900000,
    compareMonthDisplayVnd: 41832000,
    weekNightVnd: 1240000,
    monthNightVnd: 830000,
    stayLongerSavingsPct: 35,
    dealSavingsPct: 33,
    isDealFeatured: true,
    dealMonthLabel: 'December 2026',
    isFeatured: false,
    featuredRank: 100,
    ...overrides,
  };
}

function photo(): HTMLElement {
  const el = document.querySelector('article > div[class*="aspect-square"]');
  if (!el) throw new Error('no square photo container rendered');
  return el as HTMLElement;
}
function body(): HTMLElement {
  const el = document.querySelector('article > a');
  if (!el) throw new Error('no body link rendered');
  return el as HTMLElement;
}
const line1 = () => body().querySelector('h3') as HTMLElement;
const line2 = () => body().querySelector('p') as HTMLElement;
const line3 = () => body().querySelector('div') as HTMLElement;

afterEach(() => {
  mockLocale = 'vi';
  cleanup();
});

describe('StayCard photo — square, rounded, uncluttered', () => {
  it('is a square with a generous radius', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    expect(p.className).toContain('aspect-square');
    expect(p.className).not.toContain('aspect-[4/3]');
    expect(p.className).toContain('rounded-[1.25rem]');
  });

  it('lays nothing over the photo but the heart and the dots', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    // The Wi-Fi speed is body text now, and the deal percentage leads the
    // price line — neither stickers the photo any more.
    expect(p.textContent).not.toContain('Mbps');
    expect(p.textContent).not.toContain('Giảm');
    expect(p.textContent).not.toContain('Save 33');
    // The one control over the photo is the save heart…
    expect(screen.getByRole('button', { name: 'Lưu chỗ ở' })).toBeTruthy();
    // …plus the carousel dots, which are an affordance, not a badge.
    expect(screen.getAllByRole('button', { name: /^Ảnh \d/ })).toHaveLength(2);
    // No arrows over the image, on the card or the rail.
    expect(screen.queryByLabelText('Ảnh trước')).toBeNull();
    expect(screen.queryByLabelText('Ảnh tiếp theo')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang trái')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang phải')).toBeNull();
    // Swiping still works: the scroll-snap strip is still there.
    const strip = p.querySelector('div[class*="snap-x"]');
    expect(strip).toBeTruthy();
    expect(strip!.className).toContain('snap-mandatory');
  });
});

describe('StayCard body — three quiet lines', () => {
  it('line 1 is the host title alone, one line', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const title = line1();
    expect(title.textContent).toBe('Căn Hộ Ban Công Sơn Trà');
    expect(title.className).toContain('line-clamp-1');
    expect(title.className).not.toContain('line-clamp-2');
    // The rating no longer crowds the title line: the title IS line 1, the
    // first child of the body link, with no wrapper row sharing it.
    expect(title.textContent).not.toContain('4.9');
    expect(body().firstElementChild).toBe(title);
  });

  it('prints the English title with the EN locale', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    expect(line1().textContent).toBe('Son Tra Horizon Terrace');
  });

  it('line 2 is the card-safe area, never the ward or street', () => {
    render(
      <StayCard
        stay={makeStay({
          neighborhoodEn: 'Ward 4 Pine Hill, Da Lat',
          neighborhoodVi: 'Đồi Thông Phường 4, Đà Lạt',
          destinationNameEn: 'Da Lat',
          destinationNameVi: 'Đà Lạt',
        })}
        isAuthenticated
      />
    );
    const text = line2().textContent ?? '';
    expect(text).toContain('Đà Lạt');
    for (const leaked of ['Phường', 'Đồi Thông', 'Ward', 'Pine Hill']) {
      expect(text, `card leaked "${leaked}"`).not.toContain(leaked);
    }
  });

  it('keeps Wi-Fi speed and the readiness chip off the phone card', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const wifi = Array.from(line2().querySelectorAll('span')).find((el) =>
      el.textContent?.includes('610 Mbps')
    ) as HTMLElement | undefined;
    expect(wifi, 'Wi-Fi speed missing from the body').toBeTruthy();
    expect(wifi!.className).toContain('hidden');
    expect(wifi!.className).toContain('@min-[19rem]:inline-flex');

    const pill = Array.from(line2().querySelectorAll('span')).find((el) =>
      el.textContent?.includes('Sẵn sàng từ 01-12')
    ) as HTMLElement | undefined;
    expect(pill, 'readiness chip missing from the body').toBeTruthy();
    expect(pill!.className).toContain('hidden');
    expect(pill!.className).toContain('@min-[19rem]:inline-flex');
    // The chip is still the emerald pill, just wide-card-only now.
    expect(pill!.className).toContain('bg-emerald-50');
    expect(pill!.className).toContain('text-emerald-700');
  });

  it('prints no readiness chip when the calendar proves nothing', () => {
    render(
      <StayCard
        stay={makeStay({ isReadyNow: false, earliestAvailableDate: null, hasValidWindow: false })}
        isAuthenticated
      />
    );
    expect(screen.queryByText(/Sẵn sàng từ/)).toBeNull();
    expect(screen.queryByText(/Available from/)).toBeNull();
  });

  it('line 3 carries price and rating on one line, deal percentage inline', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const row = line3();
    const text = row.textContent ?? '';
    expect(text).toContain('9.968.000 ₫');
    expect(text).toContain('/ 7 đêm');
    expect(text).toContain('4.9');
    // The curated promotion leads the price in clay, as text, not a sticker.
    expect(text).toContain('−33%');
    const deal = Array.from(row.querySelectorAll('span')).find((el) =>
      el.textContent === '−33%'
    ) as HTMLElement | undefined;
    expect(deal).toBeTruthy();
    expect(deal!.className).toContain('text-[#C25E28]');
    // The rating star holds the right end and never shrinks away.
    const rating = row.lastElementChild as HTMLElement;
    expect(rating.className).toContain('shrink-0');
    expect(rating.textContent).toContain('4.9');
    // The review count needs width, so it is wide-card-only.
    const count = Array.from(rating.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('(44)')
    ) as HTMLElement | undefined;
    expect(count).toBeTruthy();
    expect(count!.className).toContain('hidden');
    expect(count!.className).toContain('@min-[19rem]:inline');
    // The monthly rate likewise returns only on a wide card.
    const month = Array.from(row.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('27.888.000 ₫')
    ) as HTMLElement | undefined;
    expect(month).toBeTruthy();
    expect(month!.className).toContain('hidden');
    expect(month!.className).toContain('@min-[19rem]:inline-flex');
    // No hairline rule above the price any more: three lines, no furniture.
    expect(body().querySelector('[class*="border-t"]')).toBeNull();
  });

  it('shows no star for a stay with no reviews and no Google score', () => {
    render(
      <StayCard
        stay={makeStay({ guestReviewsAvg: null, guestReviewsCount: 0, googleRating: null })}
        isAuthenticated
      />
    );
    expect(line3().textContent).not.toContain('4.9');
    expect(line3().querySelector('svg[class*="star" i]')).toBeNull();
  });

  it('reads the EN price line and area', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const text = line3().textContent ?? '';
    expect(text).toContain('/ 7 nights');
    expect(line2().textContent).toContain('Son Tra Peninsula, Da Nang');
  });
});

describe('StayRow rail — two cards and a sliver on mobile', () => {
  it('sizes items at 44% in a gap-3 snap scroller that bleeds to the margin', () => {
    const stays = [
      makeStay(),
      makeStay({ id: '33333333-3333-4333-8333-333333333333', slug: 'b' }),
      makeStay({ id: '44444444-4444-4444-8444-444444444444', slug: 'c' }),
    ];
    render(<StayRow stays={stays} isAuthenticated />);
    const cards = screen.getAllByRole('heading', { level: 3 });
    expect(cards).toHaveLength(3);
    // Each card sits in a 44%-wide snap item: two fill the phone width and the
    // third peeks at the right edge.
    for (const card of cards) {
      const item = card.closest('article')!.parentElement as HTMLElement;
      expect(item.className).toContain('w-[44%]');
      expect(item.className).toContain('snap-start');
    }
    const scroller = cards[0].closest('article')!.parentElement!.parentElement as HTMLElement;
    expect(scroller.className).toContain('gap-3');
    expect(scroller.className).toContain('snap-x');
    expect(scroller.className).toContain('overflow-x-auto');
    // The bleed that lets the third card peek past the section padding.
    expect(scroller.className).toContain('-mr-4');
  });
});
