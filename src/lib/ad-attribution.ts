'use client';

/**
 * Advertising events on the client.
 *
 * Everything here reports what the guest's browser really did — a sponsored
 * card entering the viewport, a click on it, a click through to the host's own
 * website — and nothing is inferred. Three rules hold the numbers honest:
 *
 * 1. An event is only sent from a sold advertising surface, with the campaign
 *    id the server itself put on the card. A guest cannot name a campaign the
 *    platform did not serve, and the API re-checks the claim before storing it.
 * 2. Duplicate beacons collapse: one impression per campaign, surface and
 *    browser session; clicks dedupe inside a two-second bucket so a double
 *    fired handler cannot double count, while a guest who really clicks twice
 *    still counts twice.
 * 3. Automated clients are skipped (`navigator.webdriver`), internal sessions
 *    are excluded by the tracker itself, and the host console preview is not an
 *    advertising surface, so it reports nothing at all.
 */
import { captureClientAttribution, trackClientEvent } from '@/lib/attribution';
import type { PlacementKey } from '@/modules/platform-settings';

/** A click handler that fires twice for one gesture collapses inside this window. */
const CLICK_DEDUPE_BUCKET_MS = 2000;

/**
 * How long an advertising click keeps attributing what the guest does next.
 * Past this the visit counts as organic: a detail view an hour later is not
 * "from the ad" in any sense a host could rely on.
 */
const AD_TOUCH_TTL_MS = 30 * 60_000;

const AD_TOUCH_KEY = 'vn_ad_touch';

export interface AdTouch {
  stayId: string;
  placement: PlacementKey;
  sponsorshipId: string;
  at: number;
}

/** True for automated clients; they are not guests and are not counted. */
function isAutomatedClient(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.webdriver === true;
}

function clickBucket(): number {
  return Math.floor(Date.now() / CLICK_DEDUPE_BUCKET_MS);
}

/** A sponsored card entered the guest's viewport on a sold surface. */
export async function trackAdImpression(params: {
  stayId: string;
  placement: PlacementKey;
  sponsorshipId: string;
}): Promise<void> {
  if (isAutomatedClient()) return;
  const { stayId, placement, sponsorshipId } = params;
  await trackClientEvent({
    eventName: 'ad_impression',
    stayId,
    placement,
    sponsorshipId,
    // One impression per campaign, per surface, per session and page: scrolling
    // back up does not sell the same look twice.
    dedupeKey: `adi:${placement}:${sponsorshipId}:${stayId}:${sessionKey()}:${pagePath()}`,
  });
}

/** The guest clicked a sponsored card. */
export async function trackAdClick(params: {
  stayId: string;
  placement: PlacementKey;
  sponsorshipId: string;
}): Promise<void> {
  if (isAutomatedClient()) return;
  const { stayId, placement, sponsorshipId } = params;
  rememberAdTouch({ stayId, placement, sponsorshipId, at: Date.now() });
  await trackClientEvent({
    eventName: 'ad_click',
    stayId,
    placement,
    sponsorshipId,
    dedupeKey: `adc:${placement}:${sponsorshipId}:${stayId}:${sessionKey()}:${clickBucket()}`,
  });
}

/**
 * The guest followed the host's own website link. Reported with the campaign
 * only when this visit really came from one; otherwise it is an organic
 * website click, which is what it is.
 */
export async function trackHostWebsiteClick(params: { stayId: string }): Promise<void> {
  if (isAutomatedClient()) return;
  const touch = readAdTouch(params.stayId);
  await trackClientEvent({
    eventName: 'host_website_click',
    stayId: params.stayId,
    placement: touch?.placement ?? undefined,
    sponsorshipId: touch?.sponsorshipId ?? undefined,
    dedupeKey: `hwc:${params.stayId}:${sessionKey()}:${clickBucket()}`,
  });
}

/**
 * The advertising context of the visit the guest is on: which sponsored card
 * they clicked to get here. Written on an ad click, read by the detail page and
 * the host-website link, and ignored once it is stale or about another listing.
 */
export function rememberAdTouch(touch: AdTouch): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(AD_TOUCH_KEY, JSON.stringify(touch));
  } catch {
    // Storage blocked (private mode): the visit simply counts as organic.
  }
}

export function readAdTouch(stayId: string): AdTouch | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(AD_TOUCH_KEY);
    if (!raw) return null;
    const touch = JSON.parse(raw) as AdTouch;
    if (touch.stayId !== stayId) return null;
    if (!touch.sponsorshipId || !touch.placement) return null;
    if (Date.now() - touch.at > AD_TOUCH_TTL_MS) return null;
    return touch;
  } catch {
    return null;
  }
}

/** The same session key the tracker stamps on the row, so a dedupe key and the
 * event it protects always agree. */
function sessionKey(): string {
  return captureClientAttribution().sessionKey;
}

function pagePath(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search}`.slice(0, 240);
}
