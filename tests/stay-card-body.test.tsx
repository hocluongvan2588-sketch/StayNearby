// @vitest-environment jsdom
/**
 * Stay card body (DOM-level): the layout under the photo.
 *
 * Real-browser screenshots are not available in this sandbox, so these tests
 * pin the contract the redesign promises, in the markup itself:
 *  - the title is ONE line (line-clamp-1) and shares that line with the rating;
 *  - area, property type and capacity sit on one icon line, and the area is the
 *    card-safe label — never the ward or street from the address;
 *  - the price and the readiness pill split the card's two halves under a
 *    hairline rule, the pill styled as the emerald chip and placed last (right);
 *  - both halves fall back to a stack on a card too narrow for two columns
 *    (the phone rail), via container queries on the card's own width;
 *  - with no calendar-proven readiness the card prints no pill at all.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StayCard } from '@/components/StayCard';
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

/** The location line is the second paragraph-level row of the body. */
function locationLine(): HTMLElement {
  const pin = document.querySelector('p svg')?.closest('p');
  if (!pin) throw new Error('no icon line rendered');
  return pin as HTMLElement;
}

afterEach(cleanup);

describe('StayCard body — title row', () => {
  it('keeps the title to exactly one line, with the rating on that same line', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const title = screen.getByRole('heading', { level: 3 });
    expect(title.textContent).toBe('Căn Hộ Ban Công Sơn Trà');
    expect(title.className).toContain('line-clamp-1');
    expect(title.className).not.toContain('line-clamp-2');
    // Truncation only works in a flex row if the title may shrink below its
    // content width.
    expect(title.className).toContain('min-w-0');
    // The rating holds the right end of the same row, and never shrinks away.
    const row = title.parentElement as HTMLElement;
    expect(row.className).toContain('items-center');
    expect(row.className).toContain('justify-between');
    expect(row.textContent).toContain('4.9');
    expect(row.textContent).toContain('(44)');
    const rating = row.lastElementChild as HTMLElement;
    expect(rating.className).toContain('shrink-0');
  });

  it('prints the English title with the EN locale', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(
      'Son Tra Horizon Terrace'
    );
    mockLocale = 'vi';
  });

  it('shows no star for a stay with no reviews and no Google score', () => {
    render(
      <StayCard
        stay={makeStay({ guestReviewsAvg: null, guestReviewsCount: 0, googleRating: null })}
        isAuthenticated
      />
    );
    const title = screen.getByRole('heading', { level: 3 });
    expect((title.parentElement as HTMLElement).textContent).not.toContain('(');
  });
});

describe('StayCard body — one area · type · capacity line', () => {
  it('merges the broad area, the short property type and the capacity', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const line = locationLine();
    const text = line.textContent ?? '';
    expect(text).toContain('Bán đảo Sơn Trà, Đà Nẵng');
    expect(text).toContain('Căn hộ');
    expect(text).toContain('4 khách');
    // Two icons on that line: the pin for the area, the house for the type.
    expect(line.querySelectorAll('svg')).toHaveLength(2);
    for (const svg of Array.from(line.querySelectorAll('svg'))) {
      expect(svg.getAttribute('class')).toContain('h-3.5');
      expect(svg.getAttribute('class')).toContain('w-3.5');
    }
    expect(line.className).toContain('text-[#53635D]');
  });

  it('never puts the ward or street from the stored address on the card', () => {
    render(
      <StayCard
        stay={makeStay({
          neighborhoodEn: 'Ward 4 Pine Hill, Da Lat',
          neighborhoodVi: 'Đồi Thông Phường 4, Đà Lạt',
          destinationNameEn: 'Da Lat',
          destinationNameVi: 'Đà Lạt',
          propertyType: 'eco_lodge',
        })}
        isAuthenticated
      />
    );
    const text = locationLine().textContent ?? '';
    expect(text).toContain('Đà Lạt');
    expect(text).toContain('Nhà gỗ');
    for (const leaked of ['Phường', 'Đồi Thông', 'Ward', 'Pine Hill']) {
      expect(text, `card leaked "${leaked}"`).not.toContain(leaked);
    }
  });

  it('reserves the type and capacity for cards wide enough to read them', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const line = locationLine();
    // The area keeps the whole line on a narrow card; type + capacity come back
    // at 19rem of card width (a phone rail card is ~154px).
    // Children of the line: pin icon, area span, type segment, guests segment.
    const segments = Array.from(line.querySelectorAll(':scope > span')).slice(1);
    for (const segment of segments) {
      expect(segment.className).toContain('hidden');
      expect(segment.className).toContain('@min-[19rem]:flex');
    }
    expect((line.firstElementChild as HTMLElement).className).not.toContain('hidden');
  });

  it('drops a segment the stay has no data for instead of printing a guess', () => {
    render(<StayCard stay={makeStay({ maxGuests: 0 })} isAuthenticated />);
    expect(locationLine().textContent).not.toContain('khách');
  });
});

describe('StayCard body — price left, readiness right', () => {
  it('splits price and pill under a hairline rule, pill last', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const divider = Array.from(document.querySelectorAll('div')).find((el) =>
      el.className.includes('border-t border-[#E5DFD3]')
    ) as HTMLElement | undefined;
    expect(divider, 'no border-t divider above the price block').toBeTruthy();
    const row = divider!.firstElementChild as HTMLElement;
    // Two columns once the card is wide enough, stacked below that.
    expect(row.className).toContain('flex-col');
    expect(row.className).toContain('@min-[19rem]:flex-row');
    expect(row.className).toContain('@min-[19rem]:justify-between');

    const priceCol = row.firstElementChild as HTMLElement;
    const pill = row.lastElementChild as HTMLElement;
    expect(priceCol.textContent).toContain('9.968.000 ₫');
    expect(priceCol.textContent).toContain('/ 7 đêm');
    // Intl's vi-VN short date is dd-MM, exactly the label the card promises.
    expect(pill.textContent).toContain('Sẵn sàng từ 01-12');

    // The7-night rate leads large and bold, the30-night rate follows quieter.
    const week = priceCol.querySelector('span') as HTMLElement;
    expect(week.className).toContain('font-bold');
    expect(week.className).toContain('text-[16px]');
    expect(week.className).toContain('@min-[19rem]:text-[17px]');
    const month = priceCol.lastElementChild as HTMLElement;
    expect(month.textContent).toContain('27.888.000 ₫');
    expect(month.textContent).toContain('/ 30 đêm');
    expect(month.className).toContain('text-[12px]');
    expect(month.className).toContain('text-[#53635D]');
    expect(month.className).not.toContain('font-bold');
  });

  it('styles the readiness chip as the emerald pill and right-aligns it', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const pill = screen.getByText('Sẵn sàng từ 01-12').closest('span[class*="rounded-full"]') as HTMLElement;
    expect(pill.className).toContain('rounded-full');
    expect(pill.className).toContain('bg-emerald-50');
    expect(pill.className).toContain('text-emerald-700');
    expect(pill.className).toContain('shrink-0');
    expect(pill.querySelectorAll('svg')).toHaveLength(1);
    // Right column: last in the row, and it does not wrap its own words.
    expect((pill.parentElement as HTMLElement).lastElementChild).toBe(pill);
    expect((pill.lastElementChild as HTMLElement).className).toContain('whitespace-nowrap');
  });

  it('reads "Available from Dec 1" with the EN locale', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    expect(screen.getByText('Available from Dec 1')).toBeTruthy();
    expect(locationLine().textContent).toContain('Son Tra Peninsula, Da Nang');
    expect(locationLine().textContent).toContain('4 guests');
    mockLocale = 'vi';
  });

  it('prints no pill when the calendar proves nothing', () => {
    render(
      <StayCard
        stay={makeStay({ isReadyNow: false, earliestAvailableDate: null, hasValidWindow: false })}
        isAuthenticated
      />
    );
    expect(screen.queryByText(/Sẵn sàng từ/)).toBeNull();
    expect(screen.queryByText(/Available from/)).toBeNull();
    // The price still leads; nothing fills the right column with a guess.
    const divider = Array.from(document.querySelectorAll('div')).find((el) =>
      el.className.includes('border-t border-[#E5DFD3]')
    ) as HTMLElement;
    expect((divider.firstElementChild as HTMLElement).children).toHaveLength(1);
  });

  it('keeps a readiness date but no pill for a stay that is not ready soon', () => {
    // isReadyNow false with a real later date: the card must not claim it.
    render(
      <StayCard
        stay={makeStay({ isReadyNow: false, earliestAvailableDate: '2027-03-05' })}
        isAuthenticated
      />
    );
    expect(screen.queryByText(/Sẵn sàng từ/)).toBeNull();
  });
});

describe('StayCard photo strip — dots, no arrows', () => {
  it('keeps the dots and drops the arrows that sat on the photo', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    // The fixture's hero + one gallery photo become two dots, the first active.
    const dots = screen.getAllByRole('button', { name: /^Ảnh \d/ });
    expect(dots).toHaveLength(2);
    expect(dots[0].className).toContain('w-4');
    expect(dots[1].className).toContain('w-1.5');
    // Nothing overlays the image with a chevron any more — neither the card's
    // own photo arrows nor the rail's row arrows.
    expect(screen.queryByLabelText('Ảnh trước')).toBeNull();
    expect(screen.queryByLabelText('Ảnh tiếp theo')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang trái')).toBeNull();
    expect(screen.queryByLabelText('Cuộn sang phải')).toBeNull();
    // Swiping still works: the scroll-snap strip is still there.
    const strip = dots[0].closest('div[class*="absolute"]')?.parentElement
      ?.querySelector('div[class*="snap-x"]');
    expect(strip).toBeTruthy();
    expect(strip!.className).toContain('snap-mandatory');
  });
});
