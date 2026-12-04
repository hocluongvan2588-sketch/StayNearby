// @vitest-environment jsdom
/**
 * Stay card (DOM-level): the card contract, pinned in the markup.
 *
 * Real-browser screenshots are not available in this sandbox, so these tests
 * pin the contract class by class:
 *  - the photo is SQUARE with a generous radius, and carries exactly two
 *    read-only badges stacked in ONE top-left column — measured Wi-Fi and the
 *    curated promotion percentage. They stack instead of taking the
 *    bottom-left corner because the carousel dots own the bottom edge and would
 *    collide with a badge at rail width (~154px). The save heart stays the only
 *    control over the image;
 *  - the body is THREE lines: title, area, price+rating. The area is the
 *    card-safe label (`formatCardLocation`), never the ward or street stored in
 *    stays.neighborhood_*, and Wi-Fi is not repeated here — the photo has it;
 *  - price and rating share line 3 on ONE row at every width: nothing in that
 *    row may wrap under the star, and the deal percentage is not in it (it is
 *    over the photo), so the ordinary week-vs-month step never poses as a
 *    discount;
 *  - the "/ 7 đêm" basis, the monthly rate, the review count and the readiness
 *    chip are real signals that need width, so each is `hidden` on a narrow
 *    card and returns at a container breakpoint (19rem, and 23rem for the
 *    monthly rate) — a phone rail card is ~154px and shows rate + star alone, a
 *    desktop grid card (~380px) reads richer;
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

describe('StayCard photo — square, rounded, badged in one top-left column', () => {
  it('is a square with a generous radius', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    expect(p.className).toContain('aspect-square');
    expect(p.className).not.toContain('aspect-[4/3]');
    expect(p.className).toContain('rounded-[1.25rem]');
  });

  it('carries the Wi-Fi badge and the deal percentage over the photo', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    const text = p.textContent ?? '';
    // The two signals a guest scans for before reading a word are back on the
    // image: measured Wi-Fi and the curated promotion.
    expect(text).toContain('610 Mbps');
    expect(text).toContain('Giảm 33%');
    // Stacked in ONE column at the top-left, width-capped so it can never run
    // into the heart, and pointer-transparent so the heart stays the only
    // control over the photo.
    const column = Array.from(p.querySelectorAll('div')).find(
      (el) => el.className.includes('flex-col') && el.className.includes('absolute')
    ) as HTMLElement | undefined;
    expect(column, 'badge column missing').toBeTruthy();
    expect(column!.className).toContain('left-2.5');
    expect(column!.className).toContain('top-2.5');
    expect(column!.className).toContain('pointer-events-none');
    expect(column!.className).toContain('max-w-[calc(100%-4.25rem)]');
    // The bottom edge belongs to the carousel dots, so no badge may sit there:
    // at rail width a bottom-left badge and the centred dots land on each other.
    expect(column!.className).not.toContain('bottom-');
    expect(p.querySelector('[class*="absolute"][class*="bottom-3"][class*="left-3"]')).toBeNull();
    // The heart and the dots are still the only affordances…
    expect(screen.getByRole('button', { name: 'Lưu chỗ ở' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Ảnh \d/ })).toHaveLength(2);
    // …and no arrows over the image, on the card or the rail.
    expect(screen.queryByLabelText('Ảnh trước')).toBeNull();
    expect(screen.queryByLabelText('Ảnh tiếp theo')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang trái')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang phải')).toBeNull();
    // Swiping still works: the scroll-snap strip is still there.
    const strip = p.querySelector('div[class*="snap-x"]');
    expect(strip).toBeTruthy();
    expect(strip!.className).toContain('snap-mandatory');
  });

  it('reads the deal badge in English, and shows no badge with nothing to show', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    expect(photo().textContent).toContain('Save 33%');
    cleanup();

    // No curated promotion -> no clay badge, and nothing that reads as one: the
    // ordinary week-vs-month price step must never masquerade as a discount.
    mockLocale = 'vi';
    render(<StayCard stay={makeStay({ isDealFeatured: false })} isAuthenticated />);
    expect(photo().textContent).not.toContain('Giảm');
    expect(photo().textContent).not.toContain('%');
    cleanup();

    // No measured speed -> no Wi-Fi badge (never 0, never assumed)…
    render(<StayCard stay={makeStay({ wifiDownloadMbps: null })} isAuthenticated />);
    expect(photo().textContent).not.toContain('Mbps');
    cleanup();

    // …and with nothing left to show the whole column stays out of the DOM.
    render(
      <StayCard stay={makeStay({ wifiDownloadMbps: null, isDealFeatured: false })} isAuthenticated />
    );
    expect(photo().querySelector('div[class*="flex-col"]')).toBeNull();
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

  it('keeps Wi-Fi out of the body now that the photo carries it', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    // No duplicate: the speed is a badge over the photo, not body text.
    expect(line2().textContent).not.toContain('Mbps');
    expect(body().textContent).not.toContain('Mbps');
    // Line 2 is the area plus the readiness chip and nothing else.
    expect(line2().textContent).toContain('Bán đảo Sơn Trà, Đà Nẵng');

    const pill = Array.from(line2().querySelectorAll('span')).find((el) =>
      el.textContent?.includes('Sẵn sàng từ 01-12')
    ) as HTMLElement | undefined;
    expect(pill, 'readiness chip missing from the body').toBeTruthy();
    expect(pill!.className).toContain('hidden');
    expect(pill!.className).toContain('@min-[19rem]:inline-flex');
    // The chip is still the emerald pill, wide-card-only.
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

  it('line 3 keeps price and rating on one row, no wrap and no deal percentage', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const row = line3();
    const text = row.textContent ?? '';
    expect(text).toContain('9.968.000 ₫');
    expect(text).toContain('/ 7 đêm');
    expect(text).toContain('4.9');
    // The percentage moved onto the photo, so this row can never read the
    // ordinary week-vs-month step as a discount…
    expect(text).not.toContain('−33%');
    expect(text).not.toContain('33%');
    // …and the row cannot wrap under the star: price and rating stay side by
    // side at every card width.
    const price = row.firstElementChild as HTMLElement;
    expect(price.className).not.toContain('flex-wrap');
    expect(row.className).toContain('flex');
    expect(row.className).toContain('justify-between');
    expect(row.className).toContain('items-baseline');
    // The "/ 7 đêm" basis needs width, so a rail card shows rate + star alone.
    const basis = Array.from(row.querySelectorAll('span')).find(
      (el) => el.textContent === '/ 7 đêm'
    ) as HTMLElement | undefined;
    expect(basis, 'basis missing').toBeTruthy();
    expect(basis!.className).toContain('hidden');
    expect(basis!.className).toContain('@min-[19rem]:inline');
    // The monthly rate returns last, at 23rem, and truncates rather than
    // pushing the star off the row.
    const month = Array.from(row.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('27.888.000 ₫')
    ) as HTMLElement | undefined;
    expect(month, 'monthly rate missing').toBeTruthy();
    expect(month!.className).toContain('hidden');
    expect(month!.className).toContain('@min-[23rem]:flex');
    expect(month!.className).toContain('min-w-0');
    expect(month!.querySelector('[class*="truncate"]')).toBeTruthy();
    // The rating star holds the right end and never shrinks away.
    const rating = row.lastElementChild as HTMLElement;
    expect(rating.className).toContain('shrink-0');
    expect(rating.textContent).toContain('4.9');
    const count = Array.from(rating.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('(44)')
    ) as HTMLElement | undefined;
    expect(count).toBeTruthy();
    expect(count!.className).toContain('hidden');
    expect(count!.className).toContain('@min-[19rem]:inline');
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
