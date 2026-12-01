import { clampStayNights } from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import type { SearchFilterState } from '@/components/SearchStaysClient';
import type { SearchStaysFilter } from '@/modules/catalog';

export type StaySortOption = NonNullable<SearchStaysFilter['sort']>;

const SORT_OPTIONS: readonly StaySortOption[] = [
  'featured',
  'wifi_desc',
  'price_asc',
  'savings_desc',
  'rating_desc',
] as const;

/** Next's `searchParams` shape for a page. */
export type RawSearchParams = Record<string, string | string[] | undefined>;

export interface ParsedStaySearch {
  /** URL-driven filter state, ready to hand to `SearchStaysClient`. */
  filters: SearchFilterState;
  /** Query args for `searchStays()`. */
  query: SearchStaysFilter;
  /**
   * `area` narrows the results but is deliberately not part of the filter
   * state: no control in the panel owns it, so it would silently survive a
   * reset. Callers that link areas in should keep it out of `filters`.
   */
  areaSlug: string;
}

/**
 * Shared reader for the stay-search URL params, so `/stays` and the
 * destination pages cannot drift apart — same params, same clamping, same
 * defaults, one place.
 *
 * `defaultNights` differs by page on purpose: the browse page opens on the
 * month tier, a destination page opens on a week (its base package), because
 * dated search drops every stay booked anywhere inside the window and a month
 * window empties a city that still has plenty of short stays free.
 */
export function parseStaySearchParams(
  sp: RawSearchParams,
  opts: { defaultMinNights: number; defaultNights?: number; destination?: string }
): ParsedStaySearch {
  const pick = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) ?? '';

  const destination = opts.destination || pick('destination') || 'all';
  const areaSlug = pick('area') || '';
  const lifestyle = pick('lifestyle') || 'all';
  const checkIn = pick('checkIn') || addDaysIso(getTodayIsoVietnam(), 7);
  const defaultNights = opts.defaultNights ?? 30;
  const nights = clampStayNights(
    Number(pick('nights') || String(defaultNights)) || defaultNights,
    opts.defaultMinNights
  );
  const minWifi = pick('minWifi');
  const wifiVerified = pick('wifiVerified') === '1';
  const workReady = pick('workReady') === '1';
  const workspace = pick('workspace') === '1';
  const chair = pick('chair') === '1';
  const monitor = pick('monitor') === '1';
  const booth = pick('booth') === '1';
  const kitchen = pick('kitchen') === '1';
  const laundry = pick('laundry') === '1';
  const pet = pick('pet') === '1';
  const rawSort = pick('sort') as StaySortOption;
  const sort: StaySortOption = SORT_OPTIONS.includes(rawSort) ? rawSort : 'featured';

  return {
    areaSlug,
    filters: {
      destination,
      lifestyle,
      checkIn,
      nights,
      minWifi,
      wifiVerified,
      workReady,
      workspace,
      chair,
      monitor,
      booth,
      kitchen,
      laundry,
      pet,
      sort,
    },
    query: {
      destination,
      areaSlug: areaSlug || undefined,
      lifestyle,
      checkIn,
      nights,
      minWifiMbps: minWifi ? Number(minWifi) : undefined,
      wifiVerifiedOnly: wifiVerified,
      workReadyOnly: workReady,
      hasWorkspace: workspace,
      hasErgonomicChair: chair,
      hasMonitor: monitor,
      hasCallBooth: booth,
      fullKitchen: kitchen,
      inUnitLaundry: laundry,
      petFriendly: pet,
      sort,
    },
  };
}
