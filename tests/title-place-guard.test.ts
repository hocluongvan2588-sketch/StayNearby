/**
 * Title place-guard — the allowlist's other half.
 *
 * `card-location.ts` limits what a public card may reveal to the city or an
 * allowlisted broad area. The host-written title sits on the same card, so a
 * title naming a street, ward or lake defeats that allowlist from the field
 * next to it. The contract these tests pin:
 *
 *  - the LIVE PRODUCTION CATALOGUE is the fixture. All eleven live stays are
 *    copied verbatim from the `stays` rows (title, neighbourhood, address,
 *    destination), so the expected verdicts are measured, not invented: five
 *    leak, six pass;
 *  - a name from the stay's own address is a leak, an allowlisted public area
 *    is not — so "Sơn Trà" and "Cẩm Châu" pass while "An Thượng" (a street in
 *    the address of the same city) does not;
 *  - branding is not a place: "Jade Lake Residence" and "Emerald Bay Island
 *    Villa" pass, because a feature word next to an unknown name locates
 *    nothing;
 *  - Vietnamese word order and diacritics are handled: "Hồ Xuân Hương" is
 *    caught by the same rule as "Xuan Huong Lake", and "Hồ Tây" is the public
 *    area the allowlist stores as "Tây Hồ";
 *  - ordinary Vietnamese words and surnames are not admin units or streets:
 *    "quan trọng", "Phương", "Dương" must not block a host from saving.
 */
import { describe, expect, it } from 'vitest';
import { isPublicAreaTerm } from '@/lib/card-location';
import {
  findTitlePlaceLeaks,
  titlePlaceLeakMessage,
  type TitlePlaceGuardInput,
} from '@/lib/title-place-guard';

type LiveStay = TitlePlaceGuardInput & { slug: string; leaks: boolean };

/** The eleven live stays, verbatim from production `stays` (2026-12-03). */
const LIVE_STAYS: LiveStay[] = [
  {
    slug: 'da-lat-misty-pine-sanctuary',
    titleEn: 'Da Lat Misty Pine Sanctuary',
    titleVi: 'Nhà Gỗ Rừng Thông Đà Lạt',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
    neighborhoodEn: 'Ward 4 Pine Hill, Da Lat',
    exactAddress: '09 Trieu Viet Vuong Alley, Ward 4, Da Lat, Lam Dong',
    leaks: false,
  },
  {
    slug: 'tuyen-lam-valley-work-villa-da-lat',
    titleEn: 'Tuyen Lam Valley Work Villa',
    titleVi: 'Biệt Thự Thung Lũng Tuyền Lâm',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
    neighborhoodEn: 'Tuyen Lam Lake Ridge, Ward 4, Da Lat',
    exactAddress: '16 Hoa Phuong Tim Road, Tuyen Lam, Ward 4, Da Lat, Lam Dong',
    leaks: true,
  },
  {
    slug: 'xuan-huong-lake-loft-da-lat',
    titleEn: 'Xuan Huong Lake Work Loft',
    titleVi: 'Studio Hồ Xuân Hương Đà Lạt',
    destinationNameEn: 'Da Lat',
    destinationNameVi: 'Đà Lạt',
    neighborhoodEn: 'Ward 1 Central Lake, Da Lat',
    exactAddress: '28 Ho Tung Mau, Ward 1, Da Lat, Lam Dong',
    leaks: true,
  },
  {
    slug: 'han-river-dragon-loft-da-nang',
    titleEn: 'Han River Dragon Loft',
    titleVi: 'Căn Hộ Gác Lửng Cầu Rồng',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    neighborhoodEn: 'An Hai Tay, Son Tra, Da Nang',
    exactAddress: '312 Tran Hung Dao, An Hai Tay, Son Tra, Da Nang',
    leaks: true,
  },
  {
    slug: 'my-khe-coastal-atelier-da-nang',
    titleEn: 'An Thuong Coastal Atelier',
    titleVi: 'Atelier Biển An Thượng',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    neighborhoodEn: 'An Thuong, Ngu Hanh Son, Da Nang',
    exactAddress: '48 An Thuong 29, My An, Ngu Hanh Son, Da Nang',
    leaks: true,
  },
  {
    slug: 'son-tra-peninsula-terrace-da-nang',
    titleEn: 'Son Tra Horizon Terrace',
    titleVi: 'Căn Hộ Ban Công Sơn Trà',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    neighborhoodEn: 'Son Tra Peninsula, Da Nang',
    exactAddress: '06 Hoang Sa Terrace, Tho Quang, Son Tra, Da Nang',
    leaks: false,
  },
  {
    slug: 'tay-ho-jade-residence-hanoi',
    titleEn: 'Tay Ho Jade Lake Residence',
    titleVi: 'Căn Hộ Jade Hồ Tây',
    destinationNameEn: 'Hanoi',
    destinationNameVi: 'Hà Nội',
    neighborhoodEn: 'Quang An, Tay Ho, Hanoi',
    exactAddress: '18 Xuan Dieu Alley 31, Quang An, Tay Ho, Hanoi',
    leaks: false,
  },
  {
    slug: 'thao-dien-founders-coliving-saigon',
    titleEn: 'Thao Dien Founders House',
    titleVi: 'Nhà Founders Thảo Điền',
    destinationNameEn: 'Ho Chi Minh City',
    destinationNameVi: 'TP. Hồ Chí Minh',
    neighborhoodEn: 'Thao Dien, Thu Duc, Ho Chi Minh City',
    exactAddress: '24 Xuan Thuy, Thao Dien, Thu Duc, Ho Chi Minh City',
    leaks: false,
  },
  {
    slug: 'cam-chau-lantern-garden-villa-hoi-an',
    titleEn: 'Cam Chau Courtyard Villa',
    titleVi: 'Biệt Thự Vườn Cẩm Châu Hội An',
    destinationNameEn: 'Hoi An',
    destinationNameVi: 'Hội An',
    neighborhoodEn: 'Cam Chau, Hoi An',
    exactAddress: '112 Tran Nhan Tong, Cam Chau, Hoi An, Quang Nam',
    leaks: false,
  },
  {
    slug: 'perfume-river-suites-2ad6e4',
    titleEn: 'Perfume River Suites',
    titleVi: 'Suite Sông Hương',
    destinationNameEn: 'Hoi An',
    destinationNameVi: 'Hội An',
    neighborhoodEn: 'Hoi An',
    exactAddress: 'Address unlocked upon confirmation',
    leaks: true,
  },
  {
    slug: 'phu-quoc-emerald-bay-work-villa',
    titleEn: 'Emerald Bay Island Villa',
    titleVi: 'Biệt Thự Biển Đảo Ngọc Phú Quốc',
    destinationNameEn: 'Phu Quoc',
    destinationNameVi: 'Phú Quốc',
    neighborhoodEn: 'Ong Lang Coast, Phu Quoc',
    exactAddress: '77 Ong Lang Coast Road, Cua Duong, Phu Quoc, Kien Giang',
    leaks: false,
  },
];

describe('title place-guard against the live production catalogue', () => {
  it.each(LIVE_STAYS.map((s) => [s.slug, s] as const))(
    '%s is verdict-correct',
    (_slug, stay) => {
      const leaks = findTitlePlaceLeaks(stay);
      expect(leaks.length > 0, JSON.stringify(leaks)).toBe(stay.leaks);
    }
  );

  it('flags exactly the five live listings whose title bypasses the card allowlist', () => {
    const flagged = LIVE_STAYS.filter((s) => findTitlePlaceLeaks(s).length > 0).map((s) => s.slug);
    expect(flagged).toEqual([
      'tuyen-lam-valley-work-villa-da-lat',
      'xuan-huong-lake-loft-da-lat',
      'han-river-dragon-loft-da-nang',
      'my-khe-coastal-atelier-da-nang',
      'perfume-river-suites-2ad6e4',
    ]);
  });

  it('names the offending term in the language the host wrote it', () => {
    const leaks = findTitlePlaceLeaks(
      LIVE_STAYS.find((s) => s.slug === 'my-khe-coastal-atelier-da-nang')!
    );
    const viLeak = leaks.find((l) => l.titleLocale === 'vi');
    const enLeak = leaks.find((l) => l.titleLocale === 'en');
    // Diacritics survive: the message quotes what is on screen, not the folded
    // form the matcher used.
    expect(viLeak?.term).toBe('An Thượng');
    expect(enLeak?.term).toBe('An Thuong');
    expect(viLeak?.kind).toBe('address_token');
  });

  it('catches a Vietnamese-only title through its English address', () => {
    // "Tuyền Lâm" never appears in `exact_address`, which stores "Tuyen Lam".
    const leaks = findTitlePlaceLeaks(
      LIVE_STAYS.find((s) => s.slug === 'tuyen-lam-valley-work-villa-da-lat')!
    );
    const viLeak = leaks.find((l) => l.titleLocale === 'vi');
    expect(viLeak?.term).toBe('Tuyền Lâm');
  });
});

describe('title place-guard rules', () => {
  const base: TitlePlaceGuardInput = {
    titleEn: '',
    titleVi: '',
    destinationNameEn: 'Da Nang',
    destinationNameVi: 'Đà Nẵng',
    neighborhoodEn: 'An Hai Tay, Son Tra, Da Nang',
    exactAddress: '312 Tran Hung Dao, An Hai Tay, Son Tra, Da Nang',
  };
  const check = (titleEn: string, titleVi = '') =>
    findTitlePlaceLeaks({ ...base, titleEn, titleVi }).map((l) => `${l.kind}:${l.term}`);

  it('flags administrative units in either language', () => {
    expect(check('Ward 4 Pine Villa')[0]).toMatch(/^admin_unit:Ward 4/);
    expect(check('', 'Căn Hộ Phường 4 Đà Lạt')[0]).toMatch(/^admin_unit:Phường 4/);
    expect(check('Quiet House, District 3')[0]).toMatch(/^admin_unit:District 3/);
    expect(check('', 'Nhà Quận 3')[0]).toMatch(/^admin_unit:Quận 3/);
  });

  it('flags street and alley markers', () => {
    expect(check('Loft on Xuan Dieu Alley')[0]).toMatch(/^street_marker:/);
    expect(check('', 'Nhà ngõ 31 Tây Hồ')[0]).toMatch(/^street_marker:/);
    expect(check('12 Tran Hung Dao Street View')[0]).toMatch(/^street_marker:/);
  });

  it('does not mistake ordinary Vietnamese for an admin unit or a street', () => {
    // "quan trọng" = important, "Phương" and "Dương" are given names/surnames,
    // "xa" = far. None of these may block a host from saving their listing.
    expect(check('Quan Trong Garden Villa')).toEqual([]);
    expect(check('', 'Villa Quan Trong Da Nang')).toEqual([]);
    expect(check('Phuong Family House')).toEqual([]);
    expect(check('Duong Family Villa')).toEqual([]);
    expect(check('', 'Nha Xa Trung Tam')).toEqual([]);
    expect(check('St Moritz Alpine Lodge')).toEqual([]);
  });

  it('treats an unknown name beside a feature word as branding, not a place', () => {
    expect(check('Jade Lake Residence')).toEqual([]);
    expect(check('Emerald Bay Island Villa')).toEqual([]);
    expect(check('Misty Pine Valley House')).toEqual([]);
    expect(check('', 'Biệt Thự Biển Đảo Ngọc')).toEqual([]);
  });

  it('flags a known place beside a feature word', () => {
    expect(check('Han River Dragon Loft')[0]).toMatch(/^named_feature:/);
    expect(check('', 'Căn Hộ Gác Lửng Cầu Rồng')[0]).toMatch(/^named_feature:/);
    // The gazetteer is destination-scoped: "Xuan Huong" is a Da Lat lake, so the
    // Da Nang base above must not flag it. Same title, right city:
    const daLat: TitlePlaceGuardInput = {
      titleEn: 'Xuan Huong Lake Loft',
      titleVi: 'Studio Hồ Xuân Hương',
      destinationNameEn: 'Da Lat',
      destinationNameVi: 'Đà Lạt',
      neighborhoodEn: 'Ward 1 Central Lake, Da Lat',
      exactAddress: '28 Ho Tung Mau, Ward 1, Da Lat, Lam Dong',
    };
    expect(check('Xuan Huong Lake Loft')).toEqual([]);
    const found = findTitlePlaceLeaks(daLat);
    expect(found.map((l) => `${l.titleLocale}:${l.kind}:${l.term}`)).toEqual([
      'en:named_feature:Xuan Huong',
      'vi:named_feature:Xuân Hương',
    ]);
  });

  it('"Căn Hộ" is an apartment, never a lake', () => {
    // "hộ" folds to "ho", the same string as "hồ" (lake). Without this the most
    // common word in every Vietnamese listing title would flag.
    expect(check('', 'Căn Hộ Ban Công Sơn Trà')).toEqual([]);
    expect(check('', 'Căn Hộ Jade Hồ Tây')).toEqual([]);
    expect(check('Can Ho Studio Son Tra')).toEqual([]);
  });

  it('accepts the allowlisted public area, in either word order', () => {
    expect(isPublicAreaTerm('Hanoi', 'Tây Hồ')).toBe(true);
    expect(isPublicAreaTerm('Hanoi', 'Hồ Tây')).toBe(true); // reversed word order
    expect(isPublicAreaTerm('Hanoi', 'Tay Ho')).toBe(true);
    expect(isPublicAreaTerm('Da Nang', 'Sơn Trà')).toBe(true);
    expect(isPublicAreaTerm('Da Nang', 'Bán đảo Sơn Trà')).toBe(true);
    expect(isPublicAreaTerm('Phu Quoc', 'Bãi Ông Lang')).toBe(true);
    expect(isPublicAreaTerm('Phu Quoc', 'Ong Lang Coast')).toBe(true);
    expect(isPublicAreaTerm('Da Lat', 'Tuyền Lâm')).toBe(false); // no public area in Da Lat
    expect(isPublicAreaTerm('Da Lat', 'Xuân Hương')).toBe(false);
    expect(isPublicAreaTerm('Hanoi', 'Hoàn Kiếm')).toBe(false); // not on the allowlist
  });

  it('flags a name the host filed as their own neighbourhood', () => {
    // Rule 4 needs no gazetteer edit for a name the host already declared.
    const leaks = findTitlePlaceLeaks({
      ...base,
      destinationNameEn: 'Da Lat',
      destinationNameVi: 'Đà Lạt',
      neighborhoodEn: 'Cam Ly Valley, Da Lat',
      exactAddress: '1 Cam Ly, Da Lat',
      titleEn: 'Cam Ly Valley Hideaway',
    });
    expect(leaks.length).toBeGreaterThan(0);
    expect(leaks[0]!.term).toBe('Cam Ly');
  });

  it('ignores a placeholder address instead of reading it as a place', () => {
    // Drafts carry "Address unlocked upon confirmation"; that string must not
    // become a candidate place name.
    const leaks = findTitlePlaceLeaks({
      titleEn: 'Address Unlocked Lodge',
      titleVi: '',
      destinationNameEn: 'Hoi An',
      destinationNameVi: 'Hội An',
      neighborhoodEn: 'Hoi An',
      exactAddress: 'Address unlocked upon confirmation',
    });
    expect(leaks.filter((l) => l.kind === 'address_token')).toEqual([]);
  });

  it('never flags the destination itself', () => {
    expect(check('Da Nang Bay View Apartment')).toEqual([]);
    expect(check('', 'Căn Hộ Trung Tâm Đà Nẵng')).toEqual([]);
  });
});

describe('title place-guard message', () => {
  const leaks = findTitlePlaceLeaks(
    LIVE_STAYS.find((s) => s.slug === 'my-khe-coastal-atelier-da-nang')!
  );

  it('quotes the term and says why, in both languages', () => {
    const en = titlePlaceLeakMessage(
      leaks.filter((l) => l.titleLocale === 'en'),
      'en'
    );
    expect(en).toContain('"An Thuong"');
    expect(en).toMatch(/book around the platform/);

    const vi = titlePlaceLeakMessage(
      leaks.filter((l) => l.titleLocale === 'vi'),
      'vi'
    );
    expect(vi).toContain('"An Thượng"');
    expect(vi).toMatch(/đặt phòng ngoài nền tảng/);
  });

  it('returns an empty string when there is nothing to fix', () => {
    expect(titlePlaceLeakMessage([], 'en')).toBe('');
    expect(titlePlaceLeakMessage([], 'vi')).toBe('');
  });
});
