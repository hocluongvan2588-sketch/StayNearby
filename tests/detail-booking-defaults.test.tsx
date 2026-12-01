// @vitest-environment jsdom
/**
 * The stay page's booking widget opens on a WEEK, not a month.
 *
 * Guests landing on a detail page are still comparing, so the quote they see
 * first is the 7-night one; the month stays one pick away in "Stay length"
 * (and on the card's "/ 30 đêm" line). The checkout URL default is pinned
 * separately in tests/checkout-selection.test.ts — both read the same
 * DEFAULT_STAY_PACKAGE_TIER, so neither can drift back to 30 on its own.
 *
 * Also pinned: a listing whose own minimum stay is longer than a week never
 * quotes fewer nights than it allows. The tier still reads 7, but the total is
 * lifted to the minimum and the field prints that minimum.
 */
import { renderHook } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { useBookingSelection } from '@/components/booking/useBookingSelection';
import { DEFAULT_STAY_PACKAGE_TIER, STAY_PACKAGE_TIERS } from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { EMPTY_DEPOSIT } from '@/lib/living-costs';
import type { StayDetail } from '@/modules/catalog';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: 'vi',
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
    premiumRewardPct: 2,
    platformConfig: {
      defaultMinNights: 7,
      serviceFeeRate: 0.12,
      vatDiscountRate: 0.05,
      premiumRewardRate: 0.02,
    },
  }),
}));

beforeAll(() => {
  // The optional extras list is fetched on mount; this test only cares about
  // nights, so answer it with nothing.
  vi.stubGlobal('fetch', () =>
    Promise.resolve({ ok: true, json: () => Promise.resolve({ services: [] }) })
  );
});

/** The smallest stay the booking hook can price. */
function makeStay(overrides: Partial<StayDetail> = {}): StayDetail {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'da-lat-misty-pine-sanctuary',
    propertyType: 'villa',
    defaultMinNights: 7,
    houseRules: '',
    petFriendly: false,
    checkinFrom: '14:00',
    checkoutBefore: '11:00',
    cancellationPolicy: 'moderate',
    livingCosts: { version: 1, items: {}, other: [], deposit: EMPTY_DEPOSIT },
    rooms: [
      {
        id: 'room-a',
        maxGuests: 4,
        packages: [
          {
            id: 'pkg-a',
            nameEn: 'Monthly',
            nameVi: 'Theo tháng',
            descriptionEn: '',
            descriptionVi: '',
            validFrom: '2026-01-01',
            validTo: '2027-12-31',
            wholesale7Vnd: 7_000_000,
            wholesale14Vnd: 13_000_000,
            wholesale21Vnd: 19_000_000,
            wholesale30Vnd: 25_000_000,
            compare30Vnd: null,
            extraNightVnd: 950_000,
            dealMonthLabel: '',
          },
        ],
        unavailableDates: [],
        customPricesByDate: {},
        minNightsByDate: {},
      },
    ],
    ...overrides,
  } as unknown as StayDetail;
}

function render(args: Parameters<typeof useBookingSelection>[0]) {
  return renderHook(() => useBookingSelection(args)).result.current;
}

describe('booking opens on the week tier', () => {
  it('sells a week as the default stay length', () => {
    expect(DEFAULT_STAY_PACKAGE_TIER).toBe(7);
    expect(STAY_PACKAGE_TIERS).toContain(DEFAULT_STAY_PACKAGE_TIER);
  });

  it('quotes 7 nights on a stay page with no selection in the URL', () => {
    const ctl = render({ stay: makeStay(), user: null });
    expect(ctl.baseTier).toBe(7);
    expect(ctl.totalNights).toBe(7);
    expect(ctl.extraNights).toBe(0);
    expect(ctl.checkOut).toBe(addDaysIso(ctl.checkIn, 7));
    // The 7-night wholesale price, not the month one.
    expect(ctl.quote?.nights).toBe(7);
    expect(ctl.quote?.wholesaleTotalVnd).toBe(7_000_000);
  });

  it('still honours a longer tier the guest asked for', () => {
    const month = render({ stay: makeStay(), user: null, initial: { baseTier: 30 } });
    expect(month.totalNights).toBe(30);

    const withExtras = render({
      stay: makeStay(),
      user: null,
      initial: { baseTier: 14, extraNights: 3 },
    });
    expect(withExtras.totalNights).toBe(17);
  });

  it('never quotes below the listing own minimum stay', () => {
    const ctl = render({ stay: makeStay({ defaultMinNights: 14 }), user: null });
    expect(ctl.baseTier).toBe(7);
    expect(ctl.minNights).toBe(14);
    expect(ctl.extraNightsFloor).toBe(7);
    expect(ctl.totalNights).toBe(14);
    expect(ctl.checkOut).toBe(addDaysIso(ctl.checkIn, 14));
  });

  it('keeps the platform-wide default check-in a week out', () => {
    const ctl = render({ stay: makeStay(), user: null });
    expect(ctl.checkIn).toBe(addDaysIso(getTodayIsoVietnam(), 7));
  });
});
