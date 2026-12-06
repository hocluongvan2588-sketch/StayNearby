'use client';

/**
 * Advertising surfaces and the exposure measurement on them.
 *
 * A card is only an advertising slot on a surface that is actually sold
 * (home page, search results, destination page). The surface names itself here
 * and the cards inside it inherit that name, so a card rendered anywhere else —
 * the deals rail, a lifestyle rail, a saved list, and above all the preview in
 * the host console — reports nothing. An impression is measured where the guest
 * really saw it, never inferred from what an API returned.
 */
import { createContext, useContext, useEffect, useRef } from 'react';
import type { PlacementKey } from '@/modules/platform-settings';
import { trackAdImpression } from '@/lib/ad-attribution';

const AdvertisingSurfaceContext = createContext<PlacementKey | null>(null);

/** Wraps the listings of one sold advertising surface. */
export function AdvertisingSurface({
  surface,
  children,
}: {
  surface: PlacementKey | undefined;
  children: React.ReactNode;
}) {
  return (
    <AdvertisingSurfaceContext.Provider value={surface ?? null}>
      {children}
    </AdvertisingSurfaceContext.Provider>
  );
}

/** The placement being rendered, or null when this is not an advertising surface. */
export function useAdvertisingSurface(): PlacementKey | null {
  return useContext(AdvertisingSurfaceContext);
}

/**
 * How much of the card has to be on screen, and for how long, before it counts
 * as seen. Half the card for one second is a card a guest actually looked at;
 * a pixel crossing the edge while they scroll past is not. Both numbers are
 * deliberately conservative: an undercount is honest, an overcount is a charge
 * nobody can verify.
 */
export const IMPRESSION_VISIBLE_RATIO = 0.5;
export const IMPRESSION_DWELL_MS = 1000;

export interface AdSlot {
  placement: PlacementKey;
  sponsorshipId: string;
}

/**
 * Watches one advertising slot and reports the first real exposure of it.
 *
 * Fires at most once per mounted card, only when an IntersectionObserver exists
 * (no observer, no measurement — never a guessed impression), and only while
 * the card is a sponsored slot on a sold surface.
 */
export function useAdExposure(params: {
  stayId: string;
  slot: AdSlot | null;
}): React.MutableRefObject<HTMLElement | null> {
  const { stayId, slot } = params;
  const ref = useRef<HTMLElement | null>(null);
  const seenRef = useRef(false);
  const placement = slot?.placement ?? null;
  const sponsorshipId = slot?.sponsorshipId ?? null;

  useEffect(() => {
    if (!placement || !sponsorshipId || seenRef.current) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    let dwell: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= IMPRESSION_VISIBLE_RATIO) {
          if (dwell || seenRef.current) return;
          dwell = setTimeout(() => {
            if (seenRef.current) return;
            seenRef.current = true;
            void trackAdImpression({ stayId, placement, sponsorshipId });
            observer.disconnect();
          }, IMPRESSION_DWELL_MS);
          return;
        }
        if (dwell) {
          clearTimeout(dwell);
          dwell = null;
        }
      },
      { threshold: [0, IMPRESSION_VISIBLE_RATIO, 1] }
    );
    observer.observe(node);

    return () => {
      if (dwell) clearTimeout(dwell);
      observer.disconnect();
    };
  }, [placement, sponsorshipId, stayId]);

  return ref;
}
