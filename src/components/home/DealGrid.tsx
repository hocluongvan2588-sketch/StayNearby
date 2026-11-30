import type { StayCardItem } from '@/modules/catalog';
import { StayCard } from '../StayCard';

/**
 * Long-stay deals as a static 3-up grid — no carousel. The featured rail above
 * already owns the carousel pattern, so this block changes pace instead of
 * repeating it; visitors see every deal at once on desktop.
 */
export function DealGrid({
  stays,
  savedIds,
  isAuthenticated,
}: {
  stays: StayCardItem[];
  savedIds: string[];
  isAuthenticated: boolean;
}) {
  const savedSet = new Set(savedIds);
  return (
    <div className="grid gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
      {stays.map((stay) => (
        <StayCard
          key={stay.id}
          stay={stay}
          initialSaved={savedSet.has(stay.id)}
          isAuthenticated={isAuthenticated}
        />
      ))}
    </div>
  );
}
