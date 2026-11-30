import type { Locale } from '@/lib/i18n';
import type { CommunityEvent } from '@/modules/catalog';
import { EventCard } from '../events/EventCard';

/**
 * "Kết nối cộng đồng"
 * - Horizontal Carousel, ~1.2–1.5 cards per screen on mobile.
 * - Priority: image, name, date/time, location, price.
 * - No long description on Homepage.
 */
export function CommunityGrid({ events, locale }: { events: CommunityEvent[]; locale: Locale }) {
  if (events.length === 0) return null;

  // Using a horizontal scroll container with snap-start
  // Width ~80% of screen (1.2 cards) or ~66% (1.5 cards)
  // HOME_STAY_CARD_WIDTH is 43%, so let's use a custom width for events ~80% (w-[80%])
  
  return (
    <div className="relative -mx-4 overflow-hidden sm:-mx-6 lg:-mx-8">
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 px-4 [scrollbar-width:none] sm:px-6 lg:px-8 [&::-webkit-scrollbar]:hidden">
        {events.map((event) => (
          <div key={event.id} className="w-[80%] shrink-0 snap-start md:w-[45%] lg:w-[31%]">
            <EventCard event={event} locale={locale} />
          </div>
        ))}
      </div>
    </div>
  );
}
