import {
  DEFAULT_STAY_PACKAGE_TIER,
  STAY_PACKAGE_TIERS,
  type StayPackageTier,
} from './business-rules';

/**
 * The guest's booking selection travels from the stay page to the checkout
 * page inside the URL. That makes refresh, deep links and the browser Back
 * button work without a second copy of the booking state:
 *
 *   /stays/<slug>/checkout?in=2026-12-06&n=7&x=0&g=2&room=<uuid>
 *
 * Everything that is not a booking input (promo code, host note, extras) is a
 * checkout option and lives in sessionStorage — see `useBookingSelection`.
 *
 * Parsing is deliberately defensive: a hand-edited or stale URL can never make
 * the page quote a stay the listing does not offer.
 */

export const MAX_EXTRA_NIGHTS = 60;

export interface CheckoutSelection {
  roomId: string | null;
  checkIn: string;
  baseTier: StayPackageTier;
  extraNights: number;
  guestsCount: number;
}

export interface SelectionParseContext {
  rooms: Array<{ id: string; maxGuests: number }>;
  /** Today (Vietnam) — a past check-in falls back to the default date. */
  defaultCheckIn: string;
  fallbackTier?: StayPackageTier;
}

type RawParams = Pick<URLSearchParams, 'get'> | Record<string, string | string[] | undefined>;

function readRaw(params: RawParams, key: string): string | null {
  if (typeof (params as URLSearchParams).get === 'function') {
    return (params as URLSearchParams).get(key);
  }
  const value = (params as Record<string, string | string[] | undefined>)[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === 'string' ? value : null;
}

function toInt(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function isIsoDate(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function isTier(value: number | null): value is StayPackageTier {
  return value !== null && (STAY_PACKAGE_TIERS as readonly number[]).includes(value);
}

export function parseCheckoutSelection(
  params: RawParams,
  context: SelectionParseContext,
): CheckoutSelection {
  const rooms = context.rooms;
  const requestedRoom = readRaw(params, 'room');
  const room = rooms.find((r) => r.id === requestedRoom) ?? rooms[0] ?? null;

  const rawCheckIn = readRaw(params, 'in');
  const checkIn =
    isIsoDate(rawCheckIn) && rawCheckIn >= context.defaultCheckIn
      ? rawCheckIn
      : context.defaultCheckIn;

  const tier = toInt(readRaw(params, 'n'));
  const baseTier: StayPackageTier = isTier(tier)
    ? tier
    : (context.fallbackTier ?? DEFAULT_STAY_PACKAGE_TIER);

  const extra = toInt(readRaw(params, 'x')) ?? 0;
  const extraNights = Math.min(MAX_EXTRA_NIGHTS, Math.max(0, extra));

  const maxGuests = Math.max(1, room?.maxGuests ?? 1);
  const guests = toInt(readRaw(params, 'g')) ?? 1;
  const guestsCount = Math.min(maxGuests, Math.max(1, guests));

  return {
    roomId: room?.id ?? null,
    checkIn,
    baseTier,
    extraNights,
    guestsCount,
  };
}

export function buildCheckoutHref(slug: string, selection: CheckoutSelection): string {
  const params = new URLSearchParams();
  params.set('in', selection.checkIn);
  params.set('n', String(selection.baseTier));
  if (selection.extraNights > 0) params.set('x', String(selection.extraNights));
  params.set('g', String(selection.guestsCount));
  if (selection.roomId) params.set('room', selection.roomId);
  return `/stays/${encodeURIComponent(slug)}/checkout?${params.toString()}`;
}

/** True when the URL already describes this exact selection. */
export function selectionMatchesHref(
  search: string,
  selection: CheckoutSelection,
): boolean {
  const params = new URLSearchParams(search);
  return (
    (params.get('in') ?? '') === selection.checkIn &&
    (params.get('n') ?? '') === String(selection.baseTier) &&
    (params.get('x') ?? '0') === String(selection.extraNights) &&
    (params.get('g') ?? '1') === String(selection.guestsCount) &&
    (params.get('room') ?? selection.roomId ?? '') === (selection.roomId ?? '')
  );
}
