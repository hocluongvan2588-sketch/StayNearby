import { formatCountNoun, type Locale } from './i18n';

/**
 * Who is coming — the Airbnb "Who's coming" panel, as data.
 *
 * One rule decides everything else: `guests_count` on a booking stays the
 * capacity number, and it is adults + children. Infants are under 2 and do not
 * occupy a bed, so they never count toward the room maximum; pets are not
 * people, so they never count toward it either — they are only allowed where
 * the stay says `pet_friendly`, and they drive the host's `per_pet_stay` cost.
 *
 * Both the widget and the checkout page mount `useBookingSelection`, and the
 * server re-derives the same invariant inside the booking transaction, so a
 * hand-edited URL cannot book more bodies than the room allows.
 */
export interface PartyComposition {
  /** Ages 13+. Always at least 1 — a booking with nobody in it is not a booking. */
  adultsCount: number;
  /** Ages 2-12. Counts toward the room capacity. */
  childrenCount: number;
  /** Under 2. Never counts toward the room capacity. */
  infantsCount: number;
  /** Only where the stay allows pets. Never counts toward the room capacity. */
  petsCount: number;
}

/** Nobody travels with 6 infants or 6 dogs on a weekly-stay platform. */
export const MAX_INFANTS = 5;
export const MAX_PETS = 5;

export const EMPTY_PARTY: PartyComposition = {
  adultsCount: 1,
  childrenCount: 0,
  infantsCount: 0,
  petsCount: 0,
};

function toCount(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.round(value) : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** The number of bodies that occupy a bed: what the room maximum applies to. */
export function partyGuestsCount(party: PartyComposition): number {
  return Math.max(0, party.adultsCount) + Math.max(0, party.childrenCount);
}

/**
 * Force a party inside what the listing allows. Children are trimmed before
 * adults, so a stale deep link ("4 guests" on a room for 2) lands on 2 adults
 * rather than on an empty booking.
 */
export function clampParty(
  party: Partial<PartyComposition> | null | undefined,
  options: { maxGuests: number; petsAllowed: boolean }
): PartyComposition {
  const maxGuests = Math.max(1, Math.round(options.maxGuests || 1));
  const infantsCount = toCount(party?.infantsCount, 0, MAX_INFANTS, 0);
  const petsCount = options.petsAllowed ? toCount(party?.petsCount, 0, MAX_PETS, 0) : 0;
  const adultsCount = toCount(party?.adultsCount, 1, maxGuests, 1);
  const childrenCount = toCount(party?.childrenCount, 0, Math.max(0, maxGuests - adultsCount), 0);
  return { adultsCount, childrenCount, infantsCount, petsCount };
}

/** Full composition, for the checkout summary and the host's booking card. */
export function formatPartyLabel(party: PartyComposition, locale: Locale): string {
  const parts: string[] = [
    formatCountNoun(party.adultsCount, 'adult', 'adults', 'người lớn', locale),
  ];
  if (party.childrenCount > 0) {
    parts.push(formatCountNoun(party.childrenCount, 'child', 'children', 'trẻ em', locale));
  }
  if (party.infantsCount > 0) {
    parts.push(formatCountNoun(party.infantsCount, 'infant', 'infants', 'em bé', locale));
  }
  if (party.petsCount > 0) {
    parts.push(formatCountNoun(party.petsCount, 'pet', 'pets', 'thú cưng', locale));
  }
  return parts.join(' · ');
}

/**
 * The collapsed field label: the capacity number a guest recognises from the
 * listing ("2 guests"), plus only the parts that change what the host prepares
 * — infants and pets. Children are already inside the guest count.
 */
export function formatPartyShort(party: PartyComposition, locale: Locale): string {
  const parts: string[] = [
    formatCountNoun(partyGuestsCount(party), 'guest', 'guests', 'khách', locale),
  ];
  if (party.infantsCount > 0) {
    parts.push(formatCountNoun(party.infantsCount, 'infant', 'infants', 'em bé', locale));
  }
  if (party.petsCount > 0) {
    parts.push(formatCountNoun(party.petsCount, 'pet', 'pets', 'thú cưng', locale));
  }
  return parts.join(' · ');
}

export const PARTY_ROW_LABELS = {
  adults: { vi: 'Người lớn', en: 'Adults', viHint: '13 tuổi trở lên', enHint: 'Ages 13+' },
  children: { vi: 'Trẻ em', en: 'Children', viHint: '2 – 12 tuổi', enHint: 'Ages 2 – 12' },
  infants: { vi: 'Em bé', en: 'Infants', viHint: 'Dưới 2 tuổi', enHint: 'Under 2' },
  pets: { vi: 'Thú cưng', en: 'Pets', viHint: '', enHint: '' },
} as const;

/**
 * Composition from a stored booking row. Rows created before "Who's coming"
 * only carry the head count, so those guests are all adults.
 */
export function partyFromCounts(counts: {
  guestsCount?: number | null;
  adultsCount?: number | null;
  childrenCount?: number | null;
  infantsCount?: number | null;
  petsCount?: number | null;
}): PartyComposition {
  const guests = Math.max(0, Math.round(counts.guestsCount ?? 0));
  const childrenCount = Math.max(0, Math.round(counts.childrenCount ?? 0));
  const declaredAdults = Math.max(0, Math.round(counts.adultsCount ?? 0));
  return {
    adultsCount: Math.max(1, declaredAdults || Math.max(1, guests - childrenCount)),
    childrenCount,
    infantsCount: Math.max(0, Math.round(counts.infantsCount ?? 0)),
    petsCount: Math.max(0, Math.round(counts.petsCount ?? 0)),
  };
}
