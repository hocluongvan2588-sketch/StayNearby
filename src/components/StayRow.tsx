'use client';

import type { StayCardItem } from '@/modules/catalog';
import { Rail } from './Rail';
import { StayCard } from './StayCard';

/**
 * Horizontal stay rail (Airbnb-style): delegates sizing and scrolling to the
 * shared Rail — two full cards plus a sliver of the third on mobile.
 */
export function StayRow({
  stays,
  savedIds,
  isAuthenticated = false,
}: {
  stays: StayCardItem[];
  savedIds?: string[];
  isAuthenticated?: boolean;
}) {
  const savedSet = new Set(savedIds ?? []);
  return (
    <Rail>
      {stays.map((stay) => (
        <StayCard
          key={stay.id}
          stay={stay}
          initialSaved={savedSet.has(stay.id)}
          isAuthenticated={isAuthenticated}
        />
      ))}
    </Rail>
  );
}
