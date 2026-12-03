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
function fold(value: string): string {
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
 * Public "open the area in Maps" link for a stay.
 *
 * Same privacy rule as the card label above: the query is the neighbourhood and
 * city NAME — never the stay's coordinates or street address — so a public page
 * cannot be turned into a pin on the building.
 *
 * The segments go through `formatStayLocationLabel`, which dedupes. Joining the
 * raw strings instead produced "Ong Lang Coast, Phu Quoc, Phu Quoc, Vietnam" for
 * every neighbourhood that already names its own city, while the heading right
 * above the link showed the deduped label.
 */
export function buildStayAreaMapsUrl(
  neighborhoodName: string | null | undefined,
  destinationName: string | null | undefined
): string {
  const query = formatStayLocationLabel([neighborhoodName, destinationName, 'Vietnam']);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
