import { AppError } from '@/lib/errors';

/**
 * Address autocomplete for the listing editor — free geocoding through the
 * public Nominatim (OpenStreetMap) service, proxied server-side so browsers
 * never call a third party and the Usage-Policy identification headers are
 * set in exactly one place. Vietnam-only, five candidates, cached for ten
 * minutes so a retry never becomes a second upstream call.
 *
 * The chosen candidate is turned into a `https://www.google.com/maps?q=…`
 * link — the exact shape src/lib/google-maps.ts already parses into
 * stays.lat/lng — so picking a suggestion reuses the existing pin path and
 * adds no schema surface at all.
 */
export type AddressCandidate = {
  label: string;
  lat: number;
  lng: number;
  mapsUrl: string;
};

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; candidates: AddressCandidate[] }>();

/** The Maps link shape the existing stays parser already understands. */
export function mapsUrlFor(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

function unavailable(locale: 'vi' | 'en'): AppError {
  return new AppError(
    'UNAVAILABLE',
    locale === 'vi'
      ? 'Tạm thời không tìm được địa chỉ, hãy thử lại hoặc dán link Google Maps.'
      : 'Address search is unavailable right now — try again or paste a Google Maps link.',
    503
  );
}

export async function searchAddresses(
  query: string,
  locale: 'vi' | 'en'
): Promise<AddressCandidate[]> {
  const q = query.trim();
  if (q.length < 4) return [];

  const key = `${locale}:${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.candidates;

  const url =
    `${NOMINATIM_URL}?format=jsonv2&limit=5&countrycodes=vn` +
    `&q=${encodeURIComponent(q)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        // Nominatim Usage Policy: identify the caller, keep the load light.
        'User-Agent': 'VietNomadStays-host-console/1.0 (stay-nearby.vercel.app)',
        'Accept-Language': locale === 'vi' ? 'vi,en' : 'en,vi',
      },
    });
  } catch {
    throw unavailable(locale);
  }
  if (!res.ok) throw unavailable(locale);

  const rows = (await res.json().catch(() => null)) as Array<{
    lat: string;
    lon: string;
    display_name: string;
  }> | null;
  if (!Array.isArray(rows)) throw unavailable(locale);

  const candidates: AddressCandidate[] = rows
    .map((row) => {
      const lat = Number(row.lat);
      const lng = Number(row.lon);
      return {
        label: String(row.display_name ?? ''),
        lat,
        lng,
        mapsUrl: mapsUrlFor(lat, lng),
      };
    })
    .filter((c) => c.label && Number.isFinite(c.lat) && Number.isFinite(c.lng));

  cache.set(key, { at: Date.now(), candidates });
  return candidates;
}

/** Test hook: drop the ten-minute cache so each case sees a fresh upstream. */
export function clearGeocodeCache(): void {
  cache.clear();
}
