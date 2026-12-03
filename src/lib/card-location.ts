import { formatStayLocationLabel, type Locale } from './i18n';

/**
 * Card-safe location labels.
 *
 * A stay card may reveal the city or a broad, well-known area — never a ward,
 * street, hill or building. With the exact address a guest can look the stay up
 * on a map and book around the platform.
 *
 * Nothing on the public site carries that address, this card included: the
 * detail page never receives `stays.exact_address` (the catalog query does not
 * select it) and prints "shared right after booking confirmation" instead. The
 * only gate is a committed booking — `unlockAddress` in `modules/bookings.ts`
 * releases the address on the member dashboard once the stay is RESERVED_LOCKED.
 *
 * The public area of a destination is an allowlist on purpose. No string rule
 * can tell "Bán đảo Sơn Trà" (a whole peninsula — fine to show) from "Đồi
 * Thông Phường 4" (one hill in one ward — not fine), because both are just
 * words in `stays.neighborhood_*`. A stay whose area is not listed shows its
 * city only, which is the safe default for every apartment onboarded from now
 * on: it can never leak detail by accident, and widening an area later is a
 * one-line change here.
 */

interface PublicArea {
  /** Tested against both language neighbourhood strings; first match wins. */
  match: RegExp;
  vi: string;
  en: string;
}

/** Keyed by the destination's English name, as stored in `destinations.name_en`. */
const PUBLIC_AREAS: Record<string, PublicArea[]> = {
  'Da Nang': [
    // The peninsula is a whole district-sized area; the district name alone is
    // the fallback for a stay on its foot (An Hai Tay, near the Han river).
    {
      match: /bán đảo sơn trà|son tra peninsula/i,
      vi: 'Bán đảo Sơn Trà',
      en: 'Son Tra Peninsula',
    },
    { match: /sơn trà|son tra/i, vi: 'Sơn Trà', en: 'Son Tra' },
  ],
  'Hoi An': [{ match: /cẩm châu|cam chau/i, vi: 'Cẩm Châu', en: 'Cam Chau' }],
  'Ho Chi Minh City': [
    { match: /thảo điền|thao dien/i, vi: 'Thảo Điền', en: 'Thao Dien' },
  ],
  Hanoi: [{ match: /tây hồ|tay ho/i, vi: 'Tây Hồ', en: 'Tay Ho' }],
  'Phu Quoc': [
    { match: /ông lang|ong lang/i, vi: 'Bãi Ông Lang', en: 'Ong Lang Coast' },
  ],
  // Da Lat: every locality on file (Ward 4 Pine Hill, Tuyen Lam Lake Ridge,
  // the Ward 1 lakefront) is fine-grained, so its cards say "Đà Lạt" only.
};

export interface CardLocationStay {
  neighborhoodEn?: string | null;
  neighborhoodVi?: string | null;
  destinationNameEn: string;
  destinationNameVi: string;
}

/** Drop diacritics and case so "Hà Nội" and "Ha Noi" compare equal. */
export function fold(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

/**
 * "Bán đảo Sơn Trà, Đà Nẵng" — the broadest label the card is allowed to show.
 * Falls back to the city whenever no public area matches, and never repeats the
 * city inside itself ("Hà Nội, Hà Nội").
 */
export function formatCardLocation(
  stay: CardLocationStay,
  locale: Locale
): string {
  const isVi = locale === 'vi';
  const cityRaw = (isVi ? stay.destinationNameVi : stay.destinationNameEn).trim();
  // The stored city name is long; the card uses the everyday short form.
  const city = /hồ chí minh|ho chi minh/i.test(cityRaw)
    ? isVi
      ? 'TP.HCM'
      : 'HCMC'
    : cityRaw;

  const haystack = `${stay.neighborhoodEn ?? ''} ${stay.neighborhoodVi ?? ''}`;
  const area = (PUBLIC_AREAS[stay.destinationNameEn.trim()] ?? []).find((rule) =>
    rule.match.test(haystack)
  );
  if (!area) return city;

  const areaLabel = isVi ? area.vi : area.en;
  const foldedCity = fold(city);
  const foldedArea = fold(areaLabel);
  if (
    !foldedArea ||
    foldedCity.includes(foldedArea) ||
    foldedArea.includes(foldedCity)
  ) {
    return city;
  }
  return `${areaLabel}, ${city}`;
}

/**
 * Would the card allowlist show this term for this destination?
 *
 * The title place-guard reuses the very same allowlist the card renders from,
 * so a name a card may print ("Tây Hồ") can never be a violation in a title,
 * and a name the card withholds ("Tuyền Lâm") is one. Comparison is diacritic-
 * free and word-order-free: the allowlist stores "Tây Hồ" while hosts and
 * guests alike say "Hồ Tây", and both spellings fold to the same token set.
 */
export function isPublicAreaTerm(destinationNameEn: string, term: string): boolean {
  const rules = PUBLIC_AREAS[destinationNameEn.trim()] ?? [];
  if (rules.length === 0) return false;
  const foldedTermTokens = new Set(fold(term).split(/[^a-z0-9]+/).filter(Boolean));
  if (foldedTermTokens.size === 0) return false;
  return rules.some((rule) => {
    if (rule.match.test(term)) return true;
    // Word-order-insensitive fallback: "Hồ Tây" vs the stored "Tây Hồ".
    const ruleTokens = new Set(
      `${fold(rule.vi)} ${fold(rule.en)}`.split(/[^a-z0-9]+/).filter(Boolean)
    );
    for (const token of foldedTermTokens) {
      if (!ruleTokens.has(token)) return false;
    }
    return true;
  });
}

/**
 * Public "open the area in Maps" link, built from the ALREADY ALLOWLISTED area
 * label — the same string the card and the detail headline print.
 *
 * Same privacy rule as the card label above: the query is the area and city
 * NAME — never the stay's coordinates, ward or street — so a public page
 * cannot be turned into a pin on the building. Passing the raw neighbourhood
 * here (as an older version did) put "Tuyen Lam Lake Ridge, Ward 4" into a
 * URL any guest could click, which defeated the allowlist one click down.
 *
 * The segments go through `formatStayLocationLabel`, which flattens commas and
 * dedupes, so "Son Tra, Da Nang" + "Da Nang" + "Vietnam" becomes
 * "Son Tra, Da Nang, Vietnam" and never "Da Nang, Da Nang".
 */
export function buildStayAreaMapsUrlFromLabel(
  areaLabel: string | null | undefined,
  destinationName: string | null | undefined
): string {
  const query = formatStayLocationLabel([areaLabel, destinationName, 'Vietnam']);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
