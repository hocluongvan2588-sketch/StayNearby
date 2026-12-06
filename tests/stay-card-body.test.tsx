// @vitest-environment jsdom
/**
 * Stay card (DOM-level): the content architecture, pinned in the markup.
 *
 * Real-browser screenshots are not available in this sandbox, so these tests
 * pin the contract class by class. The design was settled against Airbnb,
 * Booking.com and Trip.com: all three keep photo → area → social proof → price
 * WITH ITS BASIS → property facts, and all three put one differentiating badge
 * on the photo. VietNomad's difference is that the stay is verified for working
 * and let by the week or month, so the card must answer "can I work here, and
 * what does a week cost?" without a bare number anywhere.
 *
 *  - photo: SQUARE, generous radius, the top-left badge stack (Wi-Fi speed
 *    first, the deal chip directly beneath it — owner decision 2026-12-05),
 *    heart top-right as the only control, carousel dots bottom-centre owning
 *    the whole bottom edge. The deal label is always worded ("Giảm 33%"), the
 *    compact "−33%" form having retired with the dot collision it existed for;
 *  - row 1: the host's own title, one line;
 *  - row 2: the card-safe area (`formatCardLocation`, never the ward or street)
 *    plus the readiness chip;
 *  - row 3: type · capacity always, bedrooms and the real work-setup icons from
 *    17rem and the work-ready verdict from 23rem — declared data or
 *    nothing, never an invented count or an icon for a missing amenity;
 *  - row 4: price and rating star on ONE row that cannot wrap, the price always
 *    with its basis ("/7 đêm" narrow, "/ 7 đêm" wide), the monthly total from
 *    24rem truncating rather than pushing the star off the row, and no deal
 *    percentage in it;
 *  - thresholds are the CARD's own width, measured on the real surfaces: phone
 *    rails ~158-182px and tablet rails ~231px stay on the compact tier, desktop
 *    rails and the 4-column grid ~286-287px take the 17rem tier, and the
 *    3-column grid at ~384-392px takes the 24rem one. The deal badge lives in
 *    the top-left stack, so its label no longer answers to the dots;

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
    sponsored: false,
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
const row1 = () => body().querySelector('h3') as HTMLElement;
/** The body's three text rows, in DOM order: area, property/work facts, price. */
const paragraphs = () => Array.from(body().querySelectorAll(':scope > p')) as HTMLElement[];
const row2 = () => paragraphs()[0]!;
const row3 = () => paragraphs()[1]!;
const row4 = () => body().querySelector('div') as HTMLElement;

afterEach(() => {
  mockLocale = 'vi';
  cleanup();
});

describe('StayCard photo — square, rounded, badged in the doctrine positions', () => {
  it('is a square with a generous radius', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    expect(p.className).toContain('aspect-square');
    expect(p.className).not.toContain('aspect-[4/3]');
    expect(p.className).toContain('rounded-[1.25rem]');
  });

  it('stacks the deal chip under the Wi-Fi badge, top-left, per the 2026-12-05 decision', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const p = photo();
    expect(p.textContent).toContain('610 Mbps');
    expect(p.textContent).toContain('Giảm 33%');

    // One pointer-transparent column at the top-left, capped so it can never
    // reach the heart.
    const stack = p.querySelector(
      'div[class*="absolute"][class*="top-2.5"][class*="flex-col"]'
    ) as HTMLElement | null;
    expect(stack, 'badge stack missing from the top-left').toBeTruthy();
    expect(stack!.className).toContain('left-2.5');
    expect(stack!.className).toContain('pointer-events-none');
    expect(stack!.className).toContain('max-w-[calc(100%-4.25rem)]');

    // Wi-Fi first, the deal directly beneath it — in that order, one family.
    expect(stack!.children).toHaveLength(2);
    const wifi = stack!.children[0] as HTMLElement;
    const deal = stack!.children[1] as HTMLElement;
    expect(wifi.className).toContain('bg-[#164E3F]');
    expect(wifi.textContent).toContain('610 Mbps');
    expect(deal.className).toContain('bg-[#C25E28]');
    expect(deal.textContent).toContain('Giảm 33%');

    // The worded label is the only label now: the compact form retired with
    // the dot collision it existed for.
    expect(p.textContent).not.toContain('−33%');

    // The bottom edge belongs to the dots alone: nothing badged bottom-left.
    expect(p.querySelector('span[class*="bottom-2.5"]')).toBeNull();

    // The dots keep bottom-centre, the heart is the only control, no arrows.
    expect(p.querySelector('[class*="bottom-2.5"][class*="left-1/2"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lưu chỗ ở' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Ảnh \d/ })).toHaveLength(2);
    expect(screen.queryByLabelText('Ảnh trước')).toBeNull();
    expect(screen.queryByLabelText('Ảnh tiếp theo')).toBeNull();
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

    // No measured speed -> no Wi-Fi badge (never 0, never assumed)… and the
    // stack collapses to the deal chip alone, still top-left.
    render(<StayCard stay={makeStay({ wifiDownloadMbps: null })} isAuthenticated />);
    expect(photo().textContent).not.toContain('Mbps');
    const dealOnly = photo().querySelector(
      'div[class*="absolute"][class*="top-2.5"][class*="flex-col"]'
    ) as HTMLElement | null;
    expect(dealOnly, 'deal-only stack missing').toBeTruthy();
    expect(dealOnly!.children).toHaveLength(1);
    expect((dealOnly!.children[0] as HTMLElement).className).toContain('bg-[#C25E28]');
    cleanup();

    // …and with nothing to show, no badge is laid over the photo at all: the
    // heart and the dots are the only things left on the image.
    render(
      <StayCard stay={makeStay({ wifiDownloadMbps: null, isDealFeatured: false })} isAuthenticated />
    );
    expect(photo().querySelectorAll('span[class*="absolute"]')).toHaveLength(0);
    expect(
      photo().querySelector('div[class*="absolute"][class*="top-2.5"][class*="flex-col"]')
    ).toBeNull();
  });
});

describe('StayCard body — four rows', () => {
  it('row 1 is the host title alone, one line', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const title = row1();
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
    expect(row1().textContent).toBe('Son Tra Horizon Terrace');
  });

  it('row 2 is the card-safe area, never the ward or street', () => {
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
    const text = row2().textContent ?? '';
    expect(text).toContain('Đà Lạt');
    for (const leaked of ['Phường', 'Đồi Thông', 'Ward', 'Pine Hill']) {
      expect(text, `card leaked "${leaked}"`).not.toContain(leaked);
    }
  });

  it('keeps Wi-Fi out of the body now that the photo carries it', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    // No duplicate: the speed is a badge over the photo, not body text.
    expect(row2().textContent).not.toContain('Mbps');
    expect(body().textContent).not.toContain('Mbps');
    // Line 2 is the area plus the readiness chip and nothing else.
    expect(row2().textContent).toContain('Bán đảo Sơn Trà, Đà Nẵng');

    const pill = Array.from(row2().querySelectorAll('span')).find((el) =>
      el.textContent?.includes('Sẵn sàng từ 01-12')
    ) as HTMLElement | undefined;
    expect(pill, 'readiness chip missing from the body').toBeTruthy();
    expect(pill!.className).toContain('hidden');
    expect(pill!.className).toContain('@min-[17rem]:inline-flex');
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

  it('row 3 states the property type and capacity, at every width', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const facts = row3();
    expect(facts.textContent).toContain('Căn hộ');
    expect(facts.textContent).toContain('4 khách');
    // Type and capacity are the part that never hides: they answer "does this
    // fit me", which is what a card exists to settle.
    const lead = facts.firstElementChild as HTMLElement;
    expect(lead.className).toContain('truncate');
    expect(lead.className).not.toContain('hidden');
  });

  it('row 3 adds the sleeping configuration and the real work setup', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const facts = row3();
    // Bedrooms win when the host declared them…
    const bedrooms = Array.from(facts.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('2 PN')
    ) as HTMLElement | undefined;
    expect(bedrooms).toBeTruthy();
    expect(bedrooms!.className).toContain('hidden');
    expect(bedrooms!.className).toContain('@min-[17rem]:inline-flex');

    // Floor area is NOT on the card: the measured budget says row 3 needs
    // 366-383px on a 384px surface already, and no competitor prints m² on a
    // search result — it belongs to the detail page, which still shows it.
    expect(facts.textContent).not.toContain('m²');

    // Only what this stay really has: the fixture declares an ergonomic chair
    // and no monitor, no booth — so exactly one icon, and it is named.
    const icons = Array.from(facts.querySelectorAll('svg[role="img"]'));
    expect(icons).toHaveLength(1);
    expect(icons[0]!.getAttribute('aria-label')).toBe('Ghế công thái học');

    // is_work_ready is derived (VIETNOMAD_CERTIFIED + workspace), so it earns
    // words rather than another icon — on wide cards only.
    const chip = Array.from(facts.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('Sẵn sàng làm việc')
    ) as HTMLElement | undefined;
    expect(chip).toBeTruthy();
    expect(chip!.className).toContain('hidden');
    expect(chip!.className).toContain('@min-[23rem]:inline-flex');
  });

  it('row 3 falls back to bed count when no bedroom count exists', () => {
    // The real shape of the data: every live production stay fills beds_count
    // and none fills bedrooms, so the sleeping configuration has to come from
    // beds or the card loses a fact all three competitors show.
    render(<StayCard stay={makeStay({ bedrooms: null, bedsCount: 2 })} isAuthenticated />);
    const facts = row3();
    expect(facts.textContent).toContain('2 giường');
    expect(facts.textContent).not.toContain('PN');
    cleanup();

    mockLocale = 'en';
    render(<StayCard stay={makeStay({ bedrooms: null, bedsCount: 1 })} isAuthenticated />);
    expect(row3().textContent).toContain('1 bed');
    expect(row3().textContent).not.toContain('1 beds');
  });

  it('row 3 invents nothing when the host declared nothing', () => {
    render(
      <StayCard
        stay={makeStay({
          bedrooms: null,
          areaSqm: null,
          bedsCount: 0,
          maxGuests: 0,
          hasErgonomicChair: false,
          hasExternalMonitor: false,
          hasCallBooth: false,
          isWorkReady: false,
        })}
        isAuthenticated
      />
    );
    const text = row3().textContent ?? '';
    expect(text).toContain('Căn hộ'); // the type is always known
    expect(text).not.toContain('PN');
    expect(text).not.toContain('giường');
    expect(text).not.toContain('m²');
    expect(text).not.toContain('khách');
    expect(text).not.toContain('Sẵn sàng làm việc');
    expect(row3().querySelectorAll('svg[role="img"]')).toHaveLength(0);
  });


  it('row 4 keeps price, its basis and the star on one row that cannot wrap', () => {
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const row = row4();
    const text = row.textContent ?? '';
    expect(text).toContain('9.968.000 ₫');
    expect(text).toContain('4.9');
    // Never a bare number: this product sells weeks and months, so a total
    // without its basis reads as a nightly rate. Two spellings of one fact, one
    // per width, and never both visible at once.
    const narrowBasis = Array.from(row.querySelectorAll('span')).find(
      (el) => el.textContent === '/7 đêm'
    ) as HTMLElement | undefined;
    expect(narrowBasis, 'compact basis missing').toBeTruthy();
    expect(narrowBasis!.className).toContain('@min-[17rem]:hidden');
    const wideBasis = Array.from(row.querySelectorAll('span')).find(
      (el) => el.textContent === '/ 7 đêm'
    ) as HTMLElement | undefined;
    expect(wideBasis, 'wide basis missing').toBeTruthy();
    expect(wideBasis!.className).toContain('hidden');
    expect(wideBasis!.className).toContain('@min-[17rem]:inline');
    // The deal percentage is over the photo, so this row can never read the
    // ordinary week-vs-month step as a discount…
    expect(text).not.toContain('−33%');
    expect(text).not.toContain('33%');
    // …and the row itself cannot wrap under the star.
    const price = row.firstElementChild as HTMLElement;
    expect(price.className).not.toContain('flex-wrap');
    expect(row.className).toContain('flex');
    expect(row.className).toContain('justify-between');
    expect(row.className).toContain('items-baseline');
    // The monthly total returns last, at 24rem, and truncates rather than
    // pushing the star off the row.
    const month = Array.from(row.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('27.888.000 ₫')
    ) as HTMLElement | undefined;
    expect(month, 'monthly total missing').toBeTruthy();
    expect(month!.className).toContain('hidden');
    expect(month!.className).toContain('@min-[24rem]:flex');
    expect(month!.className).toContain('min-w-0');
    expect(month!.querySelector('[class*="truncate"]')).toBeTruthy();
    // The star holds the right end and never shrinks away.
    const rating = row.lastElementChild as HTMLElement;
    expect(rating.className).toContain('shrink-0');
    expect(rating.textContent).toContain('4.9');
    const count = Array.from(rating.querySelectorAll('span')).find((el) =>
      el.textContent?.includes('(44)')
    ) as HTMLElement | undefined;
    expect(count).toBeTruthy();
    expect(count!.className).toContain('hidden');
    expect(count!.className).toContain('@min-[17rem]:inline');
    // No hairline rule above the price: four rows, no furniture.
    expect(body().querySelector('[class*="border-t"]')).toBeNull();
  });

  it('shows no star for a stay with no reviews and no Google score', () => {
    render(
      <StayCard
        stay={makeStay({ guestReviewsAvg: null, guestReviewsCount: 0, googleRating: null })}
        isAuthenticated
      />
    );
    expect(row4().textContent).not.toContain('4.9');
    expect(row4().querySelector('svg[class*="star" i]')).toBeNull();
  });

  it('reads the EN rows: basis, area and property facts', () => {
    mockLocale = 'en';
    render(<StayCard stay={makeStay()} isAuthenticated />);
    const text = row4().textContent ?? '';
    expect(text).toContain('/7 nights');
    expect(text).toContain('/ 7 nights');
    expect(row2().textContent).toContain('Son Tra Peninsula, Da Nang');
    const facts = row3().textContent ?? '';
    expect(facts).toContain('Apartment');
    expect(facts).toContain('4 guests');
    expect(facts).toContain('2 bedrooms');
    expect(facts).toContain('Work-ready');
    expect(screen.getByLabelText('Ergonomic chair')).toBeTruthy();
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

  it('labels a paid placement on the card, in both languages, and never without one', () => {
    mockLocale = 'vi';
    const vi = render(<StayCard stay={makeStay({ sponsored: true })} isAuthenticated />);
    expect(vi.getByTestId('sponsored-chip').textContent).toBe('Nổi bật · tài trợ');
    vi.unmount();

    mockLocale = 'en';
    const en = render(<StayCard stay={makeStay({ sponsored: true })} isAuthenticated />);
    expect(en.getByTestId('sponsored-chip').textContent).toBe('Featured · sponsored');
    en.unmount();

    mockLocale = 'vi';
    const plain = render(<StayCard stay={makeStay()} isAuthenticated />);
    expect(plain.queryByTestId('sponsored-chip')).toBeNull();
  });
});
