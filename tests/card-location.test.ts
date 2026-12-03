/**
 * Card location labels — what a stay card is allowed to reveal.
 *
 * The contract these tests pin:
 *  - a card shows the city, or a broad public area plus the city; it never
 *    shows the ward, street, hill or building from stays.neighborhood_*,
 *    because an exact address lets a guest find the stay on a map and book
 *    around the platform;
 *  - the public areas are an allowlist, so an unlisted neighbourhood — every
 *    apartment onboarded from now on, until someone widens the list — falls
 *    back to the city alone instead of guessing;
 *  - the label never repeats the city inside itself and never mixes languages:
 *    VI output comes from the Vietnamese area name, EN from the English one;
 *  - the same rule runs for both locales, so switching language cannot leak a
 *    detail the other language hid.
 */
import { describe, expect, it } from 'vitest';
import {
  buildStayAreaMapsUrl,
  formatCardLocation,
  type CardLocationStay,
} from '@/lib/card-location';
import { formatStayLocationLabel } from '@/lib/i18n';

/** The eleven live stays' stored addresses, as they are in production. */
const LIVE_ADDRESSES: Array<CardLocationStay & { slug: string }> = [
  {
    slug: 'da-lat-misty-pine-sanctuary',
    neighborhoodEn: 'Ward 4 Pine Hill, Da Lat',
    neighborhoodVi: 'Đồi Thông Phường 4, Đà Lạt',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
  },
  {
    slug: 'tuyen-lam-valley-work-villa-da-lat',
    neighborhoodEn: 'Tuyen Lam Lake Ridge, Ward 4, Da Lat',
    neighborhoodVi: 'Thung Lũng Tuyền Lâm, Phường 4, Đà Lạt',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
  },
  {
    slug: 'xuan-huong-lake-loft-da-lat',
    neighborhoodEn: 'Ward 1 Central Lake, Da Lat',
    neighborhoodVi: 'Phường 1 Hồ Xuân Hương, Đà Lạt',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
  },
  {
    slug: 'my-khe-coastal-atelier-da-nang',
    neighborhoodEn: 'An Thuong, Ngu Hanh Son, Da Nang',
    neighborhoodVi: 'An Thượng, Ngũ Hành Sơn, Đà Nẵng',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
  },
  {
    slug: 'han-river-dragon-loft-da-nang',
    neighborhoodEn: 'An Hai Tay, Son Tra, Da Nang',
    neighborhoodVi: 'An Hải Tây, Sơn Trà, Đà Nẵng',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
  },
  {
    slug: 'son-tra-peninsula-terrace-da-nang',
    neighborhoodEn: 'Son Tra Peninsula, Da Nang',
    neighborhoodVi: 'Bán đảo Sơn Trà, Đà Nẵng',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
  },
  {
    slug: 'tay-ho-jade-residence-hanoi',
    neighborhoodEn: 'Quang An, Tay Ho, Hanoi',
    neighborhoodVi: 'Quảng An, Tây Hồ, Hà Nội',
    destinationNameEn: 'Hanoi',
    destinationNameVi: 'Hà Nội',
  },
  {
    slug: 'thao-dien-founders-coliving-saigon',
    neighborhoodEn: 'Thao Dien, Thu Duc, Ho Chi Minh City',
    neighborhoodVi: 'Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh',
    destinationNameEn: 'Ho Chi Minh City',
    destinationNameVi: 'TP. Hồ Chí Minh',
  },
  {
    slug: 'cam-chau-lantern-garden-villa-hoi-an',
    neighborhoodEn: 'Cam Chau, Hoi An',
    neighborhoodVi: 'Cẩm Châu, Hội An',
    destinationNameEn: 'Hoi An',
    destinationNameVi: 'Hội An',
  },
  {
    slug: 'perfume-river-suites-2ad6e4',
    neighborhoodEn: 'Hoi An',
    neighborhoodVi: 'Hội An',
    destinationNameEn: 'Hoi An',
    destinationNameVi: 'Hội An',
  },
  {
    slug: 'phu-quoc-emerald-bay-work-villa',
    neighborhoodEn: 'Ong Lang Coast, Phu Quoc',
    neighborhoodVi: 'Bãi Ông Lang, Phú Quốc',
    destinationNameEn: 'Phu Quoc',
    destinationNameVi: 'Phú Quốc',
  },
];

describe('formatCardLocation — the broad area a card may show', () => {
  it('labels every live stay with the city or a broad public area', () => {
    const expected: Record<string, { vi: string; en: string }> = {
      'da-lat-misty-pine-sanctuary': { vi: 'Đà Lạt', en: 'Da Lat' },
      'tuyen-lam-valley-work-villa-da-lat': { vi: 'Đà Lạt', en: 'Da Lat' },
      'xuan-huong-lake-loft-da-lat': { vi: 'Đà Lạt', en: 'Da Lat' },
      'my-khe-coastal-atelier-da-nang': { vi: 'Đà Nẵng', en: 'Da Nang' },
      'han-river-dragon-loft-da-nang': { vi: 'Sơn Trà, Đà Nẵng', en: 'Son Tra, Da Nang' },
      'son-tra-peninsula-terrace-da-nang': {
        vi: 'Bán đảo Sơn Trà, Đà Nẵng',
        en: 'Son Tra Peninsula, Da Nang',
      },
      'tay-ho-jade-residence-hanoi': { vi: 'Tây Hồ, Hà Nội', en: 'Tay Ho, Hanoi' },
      'thao-dien-founders-coliving-saigon': { vi: 'Thảo Điền, TP.HCM', en: 'Thao Dien, HCMC' },
      'cam-chau-lantern-garden-villa-hoi-an': { vi: 'Cẩm Châu, Hội An', en: 'Cam Chau, Hoi An' },
      'perfume-river-suites-2ad6e4': { vi: 'Hội An', en: 'Hoi An' },
      'phu-quoc-emerald-bay-work-villa': {
        vi: 'Bãi Ông Lang, Phú Quốc',
        en: 'Ong Lang Coast, Phu Quoc',
      },
    };
    for (const stay of LIVE_ADDRESSES) {
      const want = expected[stay.slug];
      expect(want, `no expectation written for ${stay.slug}`).toBeTruthy();
      expect(formatCardLocation(stay, 'vi'), stay.slug).toBe(want.vi);
      expect(formatCardLocation(stay, 'en'), stay.slug).toBe(want.en);
    }
  });

  it('never leaks a ward, street or fine-grained locality onto a card', () => {
    // Words that identify a specific place rather than an area a guest would
    // already know from a guidebook.
    const forbidden = [
      'ward',
      'phường',
      'đồi thông',
      'pine hill',
      'tuyen lam',
      'tuyền lâm',
      'xuan huong',
      'xuân hương',
      'an thuong',
      'an thượng',
      'an hai tay',
      'an hải tây',
      'ngu hanh son',
      'ngũ hành sơn',
      'quang an',
      'quảng an',
      'thu duc',
      'thủ đức',
      'central lake',
      'hồ xuân hương',
    ];
    for (const stay of LIVE_ADDRESSES) {
      for (const locale of ['vi', 'en'] as const) {
        const label = formatCardLocation(stay, locale).toLowerCase();
        for (const word of forbidden) {
          expect(label, `${stay.slug} (${locale}) leaked "${word}"`).not.toContain(word);
        }
      }
    }
  });

  it('falls back to the city for an area nobody allowlisted', () => {
    // The default every newly onboarded apartment hits: an unknown locality is
    // withheld, not printed.
    const unknown: CardLocationStay = {
      neighborhoodEn: '12 Le Loi Street, Ward 7, Da Lat',
      neighborhoodVi: '12 đường Lê Lợi, Phường 7, Đà Lạt',
      destinationNameEn: 'Da Lat',
      destinationNameVi: 'Đà Lạt',
    };
    expect(formatCardLocation(unknown, 'vi')).toBe('Đà Lạt');
    expect(formatCardLocation(unknown, 'en')).toBe('Da Lat');
  });

  it('does not repeat the city or print an empty area', () => {
    const cityOnly: CardLocationStay = {
      neighborhoodEn: 'Da Nang',
      neighborhoodVi: 'Đà Nẵng',
      destinationNameEn: 'Da Nang',
      destinationNameVi: 'Đà Nẵng',
    };
    expect(formatCardLocation(cityOnly, 'vi')).toBe('Đà Nẵng');

    const noNeighborhood: CardLocationStay = {
      neighborhoodEn: null,
      neighborhoodVi: null,
      destinationNameEn: 'Hoi An',
      destinationNameVi: 'Hội An',
    };
    expect(formatCardLocation(noNeighborhood, 'vi')).toBe('Hội An');
    expect(formatCardLocation(noNeighborhood, 'en')).toBe('Hoi An');
  });

  it('matches the public area in either language of the stored address', () => {
    // A host who filled in only one language still gets the right area label,
    // because the rule reads both neighbourhood columns.
    const viOnly: CardLocationStay = {
      neighborhoodEn: null,
      neighborhoodVi: 'Bán đảo Sơn Trà, Đà Nẵng',
      destinationNameEn: 'Da Nang',
      destinationNameVi: 'Đà Nẵng',
    };
    expect(formatCardLocation(viOnly, 'vi')).toBe('Bán đảo Sơn Trà, Đà Nẵng');
    expect(formatCardLocation(viOnly, 'en')).toBe('Son Tra Peninsula, Da Nang');

    const enOnly: CardLocationStay = {
      neighborhoodEn: 'Cam Chau, Hoi An',
      neighborhoodVi: null,
      destinationNameEn: 'Hoi An',
      destinationNameVi: 'Hội An',
    };
    expect(formatCardLocation(enOnly, 'vi')).toBe('Cẩm Châu, Hội An');
    expect(formatCardLocation(enOnly, 'en')).toBe('Cam Chau, Hoi An');
  });
});

/**
 * The public "Open area in Google Maps" link on the detail page.
 *
 * Same privacy rule as the card label: it searches by place NAME, never by the
 * stay's coordinates, and never reveals more than the heading directly above it
 * already shows. The dedupe matters because a stored neighbourhood usually
 * names its own city — the raw join produced
 * "Ong Lang Coast, Phu Quoc, Phu Quoc, Vietnam" on the live Phu Quoc stay.
 */
describe('buildStayAreaMapsUrl', () => {
  const query = (url: string) => decodeURIComponent(url.split('query=')[1] ?? '');

  it('does not repeat a city the neighbourhood already names', () => {
    expect(query(buildStayAreaMapsUrl('Ong Lang Coast, Phu Quoc', 'Phu Quoc'))).toBe(
      'Ong Lang Coast, Phu Quoc, Vietnam'
    );
    expect(query(buildStayAreaMapsUrl('Tây Hồ, Hà Nội', 'Hà Nội'))).toBe(
      'Tây Hồ, Hà Nội, Vietnam'
    );
  });

  it('keeps area and city when they really differ', () => {
    expect(query(buildStayAreaMapsUrl('Thảo Điền', 'Ho Chi Minh City'))).toBe(
      'Thảo Điền, Ho Chi Minh City, Vietnam'
    );
  });

  it('falls back to the city alone with no neighbourhood on file', () => {
    expect(query(buildStayAreaMapsUrl('', 'Da Lat'))).toBe('Da Lat, Vietnam');
    expect(query(buildStayAreaMapsUrl(null, 'Da Lat'))).toBe('Da Lat, Vietnam');
    expect(query(buildStayAreaMapsUrl(undefined, undefined))).toBe('Vietnam');
  });

  it('searches by name, never by coordinates', () => {
    const url = buildStayAreaMapsUrl('Ward 4 Pine Hill, Da Lat', 'Da Lat');
    expect(url).not.toMatch(/\d+\.\d+/); // no lat/lng pair anywhere in the URL
    expect(url.startsWith('https://www.google.com/maps/search/?api=1&query=')).toBe(true);
  });

  it('reveals nothing the "Where you will be" heading does not already show', () => {
    for (const [hood, city] of [
      ['Ward 4 Pine Hill, Da Lat', 'Da Lat'],
      ['Ong Lang Coast, Phu Quoc', 'Phu Quoc'],
      ['Bán đảo Sơn Trà, Đà Nẵng', 'Đà Nẵng'],
      ['', 'Hoi An'],
    ] as Array<[string, string]>) {
      const heading = formatStayLocationLabel([hood, city]);
      expect(query(buildStayAreaMapsUrl(hood, city))).toBe(`${heading}, Vietnam`);
    }
  });
});
