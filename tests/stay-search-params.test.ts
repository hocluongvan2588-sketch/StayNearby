/**
 * One parser for the stay-search URL, so /stays and the destination pages can
 * never drift apart: same params, same clamping, same defaults.
 *
 * The two pages differ on purpose, and both differences are pinned here:
 *  - the destination page takes its city from the route (`destination` opt),
 *    ignoring any `destination=` in the query, and never puts the city back
 *    into the state that gets re-serialized;
 *  - it opens on a week, because dated search drops every stay booked on any
 *    night of the window and a month window empties cities that still have
 *    plenty of short stays free.
 */
import { describe, expect, it } from 'vitest';
import { MAX_NIGHTS } from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { parseStaySearchParams } from '@/lib/stay-search-params';

const platform = { defaultMinNights: 7 };
const nextWeek = addDaysIso(getTodayIsoVietnam(), 7);

describe('parseStaySearchParams', () => {
  it('gives /stays its usual opening state', () => {
    const { filters, query, areaSlug } = parseStaySearchParams({}, {
      ...platform,
      defaultNights: 30,
    });

    expect(filters).toEqual({
      destination: 'all',
      lifestyle: 'all',
      checkIn: nextWeek,
      nights: 30,
      minWifi: '',
      wifiVerified: false,
      workReady: false,
      workspace: false,
      chair: false,
      monitor: false,
      booth: false,
      kitchen: false,
      laundry: false,
      pet: false,
      sort: 'featured',
    });
    expect(areaSlug).toBe('');
    // The query the catalogue gets is the same story, spelled for SQL.
    expect(query.destination).toBe('all');
    expect(query.areaSlug).toBeUndefined();
    expect(query.checkIn).toBe(nextWeek);
    expect(query.nights).toBe(30);
    expect(query.minWifiMbps).toBeUndefined();
    expect(query.sort).toBe('featured');
  });

  it('opens a destination page on a week and takes the city from the route', () => {
    const { filters, query } = parseStaySearchParams(
      { destination: 'hoi-an' }, // a stale param must not beat the path
      { ...platform, defaultNights: 7, destination: 'da-lat' }
    );
    expect(filters.destination).toBe('da-lat');
    expect(query.destination).toBe('da-lat');
    expect(filters.nights).toBe(7);
    expect(query.nights).toBe(7);
  });

  it('reads every filter the panel can set', () => {
    const { filters, query } = parseStaySearchParams(
      {
        lifestyle: 'remote-work',
        checkIn: '2027-01-05',
        nights: '21',
        minWifi: '150',
        wifiVerified: '1',
        workReady: '1',
        workspace: '1',
        chair: '1',
        monitor: '1',
        booth: '1',
        kitchen: '1',
        laundry: '1',
        pet: '1',
        sort: 'price_asc',
      },
      platform
    );

    expect(filters.lifestyle).toBe('remote-work');
    expect(filters.checkIn).toBe('2027-01-05');
    expect(filters.nights).toBe(21);
    expect(filters.minWifi).toBe('150');
    expect([
      filters.wifiVerified,
      filters.workReady,
      filters.workspace,
      filters.chair,
      filters.monitor,
      filters.booth,
      filters.kitchen,
      filters.laundry,
      filters.pet,
    ]).toEqual(Array(9).fill(true));
    expect(filters.sort).toBe('price_asc');

    expect(query.minWifiMbps).toBe(150);
    expect(query.wifiVerifiedOnly).toBe(true);
    expect(query.workReadyOnly).toBe(true);
    expect(query.hasWorkspace).toBe(true);
    expect(query.hasErgonomicChair).toBe(true);
    expect(query.hasMonitor).toBe(true);
    expect(query.hasCallBooth).toBe(true);
    expect(query.fullKitchen).toBe(true);
    expect(query.inUnitLaundry).toBe(true);
    expect(query.petFriendly).toBe(true);
    expect(query.sort).toBe('price_asc');
  });

  it('treats anything but "1" as off', () => {
    const { filters } = parseStaySearchParams(
      { kitchen: 'true', pet: '0', workspace: '' },
      platform
    );
    expect(filters.kitchen).toBe(false);
    expect(filters.pet).toBe(false);
    expect(filters.workspace).toBe(false);
  });

  it('clamps nights into what the platform sells', () => {
    expect(parseStaySearchParams({ nights: '3' }, platform).filters.nights).toBe(7);
    expect(parseStaySearchParams({ nights: '9999' }, platform).filters.nights).toBe(MAX_NIGHTS);
    // Junk falls back to the page's own default, not to the other page's.
    expect(
      parseStaySearchParams({ nights: 'abc' }, { ...platform, defaultNights: 7 }).filters.nights
    ).toBe(7);
    expect(
      parseStaySearchParams({ nights: 'abc' }, { ...platform, defaultNights: 30 }).filters.nights
    ).toBe(30);
  });

  it('refuses a sort the panel does not offer', () => {
    expect(parseStaySearchParams({ sort: 'deal_savings_desc' }, platform).filters.sort).toBe(
      'featured'
    );
    expect(parseStaySearchParams({ sort: 'DROP TABLE' }, platform).filters.sort).toBe('featured');
    expect(parseStaySearchParams({ sort: 'rating_desc' }, platform).filters.sort).toBe(
      'rating_desc'
    );
  });

  it('keeps area out of the filter state but in the query', () => {
    const { filters, query, areaSlug } = parseStaySearchParams(
      { area: 'thao-dien' },
      { ...platform, destination: 'ho-chi-minh' }
    );
    expect(areaSlug).toBe('thao-dien');
    expect(query.areaSlug).toBe('thao-dien');
    expect(Object.keys(filters)).not.toContain('area');
  });

  it('takes the first value when a param is repeated', () => {
    const { filters } = parseStaySearchParams(
      { checkIn: ['2027-02-01', '2027-03-01'], nights: ['14', '21'] },
      platform
    );
    expect(filters.checkIn).toBe('2027-02-01');
    expect(filters.nights).toBe(14);
  });
});
