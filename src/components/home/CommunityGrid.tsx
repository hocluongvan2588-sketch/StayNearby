import type { Locale } from '@/lib/i18n';
import type { CommunityEvent } from '@/modules/catalog';
import { EventCard } from '../events/EventCard';

/**
 * "Community" — the next real events from the Community module. Renders
 * nothing when no published event is upcoming, so the homepage never shows a
 * placeholder for a calendar that is still empty.
 */
export function CommunityGrid({ events, locale }: { events: CommunityEvent[]; locale: Locale }) {
  if (events.length === 0) return null;
  return (
    <div className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
      {events.map((event) => (
        <EventCard key={event.id} event={event} locale={locale} />
      ))}
    </div>
  );
}
