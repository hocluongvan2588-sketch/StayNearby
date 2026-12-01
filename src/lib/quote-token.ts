import crypto from 'node:crypto';
import { getConfig } from '@/lib/config';

/**
 * P9A — server-side checkout quote.
 *
 * The guest must pay exactly the quote they ticked. The browser never sends a
 * price: it sends the selection, the server prices it, and the numbers travel
 * back inside a signed token. `POST /api/bookings` only accepts a token that
 *   · was signed by this instance (HMAC, constant-time compare),
 *   · belongs to the same user and the same selection,
 *   · has not expired,
 *   · still matches what the listing would charge right now (fingerprint).
 * When the fingerprint moved (host edited a price, a fee, the deposit or the
 * house rules) the booking is refused with QUOTE_CHANGED and the guest has to
 * look at the new numbers and tick again.
 */

export const QUOTE_TOKEN_VERSION = 1;
/** How long a priced quote stays valid before the guest must re-review it. */
export const QUOTE_TTL_MS = 15 * 60 * 1000;

export interface QuoteSelection {
  stayId: string;
  roomId: string;
  packageId: string;
  checkIn: string;
  nights: number;
  /** Adults + children — the number the room maximum is checked against. */
  guestsCount: number;
  /**
   * The rest of the party. Optional so tokens signed before "Who's coming"
   * still verify: a missing field normalizes to zero.
   */
  childrenCount?: number;
  infantsCount?: number;
  petsCount?: number;
  promoCode: string | null;
  useRewardCredit: boolean;
  applyVatFree: boolean;
  extras: string[];
}

export interface QuoteTokenPayload {
  v: number;
  uid: string;
  selection: QuoteSelection;
  fingerprint: string;
  totalVnd: number;
  onlineVnd: number;
  atCheckinVnd: number;
  iat: number;
  exp: number;
}

function signingKey(): Buffer {
  // Derived key: the quote token can never be replayed as a session cookie and
  // vice versa, even though both are signed with AUTH_SECRET.
  const { authSecret } = getConfig();
  return crypto.createHmac('sha256', authSecret).update('vietnomad:quote:v1').digest();
}

function sign(body: string): string {
  return crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
}

export function signQuoteToken(
  payload: Omit<QuoteTokenPayload, 'v' | 'iat' | 'exp'>,
  now = Date.now(),
): { token: string; expiresAt: string } {
  const full: QuoteTokenPayload = {
    v: QUOTE_TOKEN_VERSION,
    ...payload,
    iat: now,
    exp: now + QUOTE_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  return { token: `${body}.${sign(body)}`, expiresAt: new Date(full.exp).toISOString() };
}

export function verifyQuoteToken(
  token: string | null | undefined,
  now = Date.now(),
): QuoteTokenPayload | null {
  if (!token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;

  const expected = sign(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as QuoteTokenPayload;
    if (parsed.v !== QUOTE_TOKEN_VERSION) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < now) return null;
    if (!parsed.uid || !parsed.fingerprint) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function normalizeSelection(selection: QuoteSelection): QuoteSelection {
  return {
    ...selection,
    promoCode: selection.promoCode?.trim().toUpperCase() || null,
    extras: [...new Set(selection.extras.filter(Boolean))].sort(),
    childrenCount: Math.max(0, Math.round(selection.childrenCount ?? 0)),
    infantsCount: Math.max(0, Math.round(selection.infantsCount ?? 0)),
    petsCount: Math.max(0, Math.round(selection.petsCount ?? 0)),
  };
}

export function selectionMatches(a: QuoteSelection, b: QuoteSelection): boolean {
  const left = normalizeSelection(a);
  const right = normalizeSelection(b);
  return (
    left.stayId === right.stayId &&
    left.roomId === right.roomId &&
    left.packageId === right.packageId &&
    left.checkIn === right.checkIn &&
    left.nights === right.nights &&
    left.guestsCount === right.guestsCount &&
    left.childrenCount === right.childrenCount &&
    left.infantsCount === right.infantsCount &&
    left.petsCount === right.petsCount &&
    left.promoCode === right.promoCode &&
    left.useRewardCredit === right.useRewardCredit &&
    left.applyVatFree === right.applyVatFree &&
    left.extras.length === right.extras.length &&
    left.extras.every((id, idx) => id === right.extras[idx])
  );
}

/** Deterministic hash of everything the guest agreed to (prices + terms). */
export function hashQuoteTerms(input: unknown): string {
  return crypto.createHash('sha256').update(stableStringify(input)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
