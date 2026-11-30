import type { StayCardItem } from '@/modules/catalog';
import { StayCard } from '../StayCard';
import { HOME_STAY_CARD_WIDTH } from '../stay-card-layout';

/**
 * Long-stay deals as a static, wrapped row — no carousel. The featured rail
 * above already owns the carousel pattern, so this block changes pace instead
 * of repeating it; visitors see every deal at once without scrolling.
 *
 * Cards use the same width token as the rail (`HOME_STAY_CARD_WIDTH`), so a
 * deal card is exactly as big as a featured card, and three deals leave the
 * fourth slot empty instead of stretching across the row.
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
    <div className="flex flex-wrap gap-x-4 gap-y-8">
      {stays.map((stay) => (
        <div key={stay.id} className={`${HOME_STAY_CARD_WIDTH} shrink-0`}>
          <StayCard
            stay={stay}
            initialSaved={savedSet.has(stay.id)}
            isAuthenticated={isAuthenticated}
          />
        </div>
      ))}
    </div>
  );
}
