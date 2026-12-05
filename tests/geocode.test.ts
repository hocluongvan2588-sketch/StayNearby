/**
 * Address autocomplete backend: OpenStreetMap Nominatim proxied server-side.
 * The lock covers the Usage-Policy shape of the upstream call (Vietnam-only,
 * five candidates, identifying User-Agent, host locale), the ten-minute cache
 * that keeps a retry off the upstream, the refusal to guess on upstream
 * failure, and — the hinge of the whole feature — that the Maps link a picked
 * candidate produces is exactly what src/lib/google-maps.ts parses into
 * stays.lat/lng, so autocomplete and the existing pin path are one path.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';
import {
  clearGeocodeCache,
  mapsUrlFor,
  searchAddresses,
} from '@/lib/geocode';
import { isGoogleMapsUrl, parseGoogleMapsCoords } from '@/lib/google-maps';

const NOMINATIM_ROWS = [
  {
    lat: '10.776900',
    lon: '106.700900',
    display_name: '12 Trần Phú, Phường 3, Đà Lạt, Lâm Đồng, Việt Nam',
  },
  {
    lat: '10.781200',
    lon: '106.699000',
    display_name: 'Trần Phú, Phường 5, Đà Lạt, Lâm Đồng, Việt Nam',
  },
];

function stubFetch(payload: unknown, ok = true) {
  const mock = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => payload,
  }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  clearGeocodeCache();
  vi.unstubAllGlobals();
});

describe('searchAddresses (Nominatim proxy)', () => {
  it('ignores queries too short to be an address without calling upstream', async () => {
    const mock = stubFetch(NOMINATIM_ROWS);
    await expect(searchAddresses('12', 'vi')).resolves.toEqual([]);
    expect(mock).not.toHaveBeenCalled();
  });

  it('asks Nominatim for Vietnam-only candidates in the host locale', async () => {
    const mock = stubFetch(NOMINATIM_ROWS);
    const out = await searchAddresses('12 Tran Phu, Da Lat', 'vi');

    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toContain('nominatim.openstreetmap.org/search');
    expect(url).toContain('countrycodes=vn');
    expect(url).toContain('format=jsonv2');
    expect(url).toContain('limit=5');
    expect(url).toContain(encodeURIComponent('12 Tran Phu, Da Lat'));
    expect(init.headers['User-Agent']).toContain('VietNomadStays');
    expect(init.headers['Accept-Language']).toBe('vi,en');

    expect(out).toHaveLength(2);
    expect(out[0]!.label).toBe('12 Trần Phú, Phường 3, Đà Lạt, Lâm Đồng, Việt Nam');
    expect(out[0]!.lat).toBe(10.7769);
    expect(out[0]!.lng).toBe(106.7009);
  });

  it('serves an identical retry from cache, not from upstream', async () => {
    const mock = stubFetch(NOMINATIM_ROWS);
    await searchAddresses('12 Tran Phu, Da Lat', 'en');
    await searchAddresses('12 Tran Phu, Da Lat', 'en');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('refuses to guess when the upstream is down', async () => {
    stubFetch({ error: 'upstream' }, false);
    await expect(searchAddresses('12 Tran Phu, Da Lat', 'vi')).rejects.toBeInstanceOf(AppError);
    try {
      await searchAddresses('12 Tran Phu, Da Lat', 'vi');
    } catch (err) {
      expect((err as AppError).code).toBe('UNAVAILABLE');
    }
  });

  it('produces Maps links the existing stays parser reads back exactly', () => {
    const url = mapsUrlFor(10.7769, 106.7009);
    expect(url).toBe('https://www.google.com/maps?q=10.7769,106.7009');
    expect(isGoogleMapsUrl(url)).toBe(true);
    expect(parseGoogleMapsCoords(url)).toEqual({ lat: 10.7769, lng: 106.7009 });
  });
});
