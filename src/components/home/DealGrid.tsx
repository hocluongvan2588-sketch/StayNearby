import type { StayCardItem } from '@/modules/catalog';
import { StayCard } from '../StayCard';
import { HOME_STAY_CARD_WIDTH } from '../stay-card-layout';

/**
 * Long-stay deals: Horizontal Carousel (2.2 cards on mobile)
 * Reusing StayCard for both sections.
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
  
  // Using Rail-like structure for mobile horizontal carousel (2.2 cards)
  // The prompt says: "Sử dụng Horizontal Carousel, không sử dụng grid hai cột cố định."
  // "Hiển thị hai thẻ đầy đủ và một phần thẻ thứ ba ở mép phải màn hình (2.2 cards)."
  // "Cho phép vuốt ngang tự nhiên bằng ngón tay, hỗ trợ scroll-snap."
  // "Không hiển thị nút điều hướng trái/phải trên mobile."
  
  // We reuse the Rail component logic or implement a simple scroll container
  // Since StayRow already uses Rail and HOME_STAY_CARD_WIDTH, we can use a similar structure.
  
  return (
    <div className="relative -mx-4 overflow-hidden sm:-mx-6 lg:-mx-8">
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 px-4 [scrollbar-width:none] sm:px-6 lg:px-8 [&::-webkit-scrollbar]:hidden">
        {stays.map((stay) => (
          <div key={stay.id} className={`${HOME_STAY_CARD_WIDTH} shrink-0 snap-start`}>
            <StayCard
              stay={stay}
              initialSaved={savedSet.has(stay.id)}
              isAuthenticated={isAuthenticated}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
