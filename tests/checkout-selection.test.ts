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
      guestsCount: 4,
    };
    const href = buildCheckoutHref('my-stay', selection);
    expect(href).toBe(
      '/stays/my-stay/checkout?in=2026-12-20&n=21&x=3&g=4&room=room-b',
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
      guestsCount: 2,
    };
    const search = buildCheckoutHref('x', selection).split('?')[1];
    expect(selectionMatchesHref(search, selection)).toBe(true);
    expect(
      selectionMatchesHref(search, { ...selection, extraNights: 1 }),
    ).toBe(false);
  });
});
