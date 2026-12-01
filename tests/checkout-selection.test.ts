import { describe, expect, it } from 'vitest';
import { DEFAULT_STAY_PACKAGE_TIER } from '../src/lib/business-rules';
import {
  buildCheckoutHref,
  MAX_EXTRA_NIGHTS,
  parseCheckoutSelection,
  selectionMatchesHref,
  type CheckoutSelection,
} from '../src/lib/checkout-selection';

const rooms = [
  { id: 'room-a', maxGuests: 2 },
  { id: 'room-b', maxGuests: 6 },
];
const defaultCheckIn = '2026-12-06';

const ctx = { rooms, defaultCheckIn };

describe('checkout selection in the URL', () => {
  it('round-trips a selection through the checkout href', () => {
    const selection: CheckoutSelection = {
      roomId: 'room-b',
      checkIn: '2026-12-20',
      baseTier: 21,
      extraNights: 3,
      adultsCount: 3,
      childrenCount: 1,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 4,
    };
    const href = buildCheckoutHref('my-stay', selection);
    expect(href).toBe(
      '/stays/my-stay/checkout?in=2026-12-20&n=21&x=3&g=4&c=1&room=room-b',
    );

    const parsed = parseCheckoutSelection(
      new URLSearchParams(href.split('?')[1]),
      ctx,
    );
    expect(parsed).toEqual(selection);
  });

  it('omits zero extra nights instead of writing noise', () => {
    const href = buildCheckoutHref('my-stay', {
      roomId: 'room-a',
      checkIn: '2026-12-20',
      baseTier: 7,
      extraNights: 0,
      adultsCount: 1,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 1,
    });
    expect(href).not.toContain('x=');
  });

  it('falls back to the default check-in for a past or malformed date', () => {
    expect(
      parseCheckoutSelection(new URLSearchParams('in=2020-01-01'), ctx).checkIn,
    ).toBe(defaultCheckIn);
    expect(parseCheckoutSelection(new URLSearchParams('in=soon'), ctx).checkIn).toBe(
      defaultCheckIn,
    );
  });

  it('refuses a package tier the product does not sell', () => {
    expect(parseCheckoutSelection(new URLSearchParams('n=9'), ctx).baseTier).toBe(
      DEFAULT_STAY_PACKAGE_TIER,
    );
    expect(parseCheckoutSelection(new URLSearchParams('n=14'), ctx).baseTier).toBe(14);
  });

  it('opens on a week, and still honours an explicit tier or a caller fallback', () => {
    // Guests who land straight on /checkout (no `n` in the URL) must not be
    // handed a month-long quote: the default is the week tier.
    expect(DEFAULT_STAY_PACKAGE_TIER).toBe(7);
    expect(parseCheckoutSelection(new URLSearchParams(''), ctx).baseTier).toBe(7);
    expect(parseCheckoutSelection(new URLSearchParams('n=30'), ctx).baseTier).toBe(30);
    expect(
      parseCheckoutSelection(new URLSearchParams(''), { ...ctx, fallbackTier: 21 }).baseTier,
    ).toBe(21);
  });

  it('clamps guests to the room capacity and falls back to a known room', () => {
    const parsed = parseCheckoutSelection(
      new URLSearchParams('room=room-a&g=9'),
      ctx,
    );
    expect(parsed.roomId).toBe('room-a');
    expect(parsed.guestsCount).toBe(2);

    const unknown = parseCheckoutSelection(new URLSearchParams('room=nope'), ctx);
    expect(unknown.roomId).toBe('room-a');
  });

  it('clamps extra nights into the supported range', () => {
    expect(parseCheckoutSelection(new URLSearchParams('x=-4'), ctx).extraNights).toBe(0);
    expect(parseCheckoutSelection(new URLSearchParams('x=9999'), ctx).extraNights).toBe(
      MAX_EXTRA_NIGHTS,
    );
  });

  it('detects that the current URL already describes the selection', () => {
    const selection: CheckoutSelection = {
      roomId: 'room-a',
      checkIn: '2026-12-06',
      baseTier: 30,
      extraNights: 0,
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 2,
    };
    const search = buildCheckoutHref('x', selection).split('?')[1];
    expect(selectionMatchesHref(search, selection)).toBe(true);
    expect(
      selectionMatchesHref(search, { ...selection, extraNights: 1 }),
    ).toBe(false);
  });
});

describe("who is coming in the URL", () => {
  it('keeps an old guests-only link working as an all-adults party', () => {
    const parsed = parseCheckoutSelection(new URLSearchParams('g=3&room=room-b'), ctx);
    expect(parsed).toMatchObject({
      adultsCount: 3,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 3,
    });
  });

  it('carries children, infants and pets in their own params', () => {
    const selection: CheckoutSelection = {
      roomId: 'room-b',
      checkIn: defaultCheckIn,
      baseTier: 7,
      extraNights: 0,
      adultsCount: 2,
      childrenCount: 2,
      infantsCount: 1,
      petsCount: 1,
      guestsCount: 4,
    };
    const href = buildCheckoutHref('my-stay', selection);
    expect(href).toContain('g=4&c=2&i=1&p=1');
    expect(
      parseCheckoutSelection(new URLSearchParams(href.split('?')[1]), {
        ...ctx,
        petFriendly: true,
      }),
    ).toEqual(selection);
  });

  it('does not write zero parts into the URL', () => {
    const href = buildCheckoutHref('my-stay', {
      roomId: 'room-a',
      checkIn: defaultCheckIn,
      baseTier: 7,
      extraNights: 0,
      adultsCount: 1,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 1,
    });
    expect(href).not.toContain('c=');
    expect(href).not.toContain('i=');
    expect(href).not.toContain('p=');
  });

  it('counts infants toward the party but never toward the room capacity', () => {
    // A room for 2 holds 2 bodies; the infant rides along.
    const parsed = parseCheckoutSelection(
      new URLSearchParams('g=3&c=1&i=1&room=room-a'),
      ctx,
    );
    expect(parsed.guestsCount).toBe(2);
    expect(parsed.adultsCount).toBe(2);
    expect(parsed.childrenCount).toBe(0);
    expect(parsed.infantsCount).toBe(1);
  });

  it('drops pets a stay does not allow, whatever the URL says', () => {
    const parsed = parseCheckoutSelection(new URLSearchParams('g=2&p=3&room=room-b'), ctx);
    expect(parsed.petsCount).toBe(0);
    const allowed = parseCheckoutSelection(new URLSearchParams('g=2&p=3&room=room-b'), {
      ...ctx,
      petFriendly: true,
    });
    expect(allowed.petsCount).toBe(3);
  });

  it('sees that a party change makes the URL stale', () => {
    const selection: CheckoutSelection = {
      roomId: 'room-b',
      checkIn: defaultCheckIn,
      baseTier: 7,
      extraNights: 0,
      adultsCount: 2,
      childrenCount: 1,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 3,
    };
    const search = buildCheckoutHref('x', selection).split('?')[1];
    expect(selectionMatchesHref(search, selection)).toBe(true);
    expect(
      selectionMatchesHref(search, { ...selection, childrenCount: 2, adultsCount: 1, guestsCount: 3 }),
    ).toBe(false);
    expect(selectionMatchesHref(search, { ...selection, infantsCount: 1 })).toBe(false);
  });
});
