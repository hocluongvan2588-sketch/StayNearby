'use client';

import { Children, type ReactNode } from 'react';

/**
 * Generic horizontal rail (Airbnb pattern): two full items plus a sliver of
 * the third on mobile (w-[44%] with a 12px gap leaves ~30px of the next card
 * at the right edge on a 390px phone), three at md, four at lg. Native
 * scroll-snap so touch swipe and trackpad scrolling work; items bleed to the
 * screen margin so the next card peeks exactly like the Airbnb app — that peek
 * is the invitation to scroll, no overlay arrows on top of the photos. The gap
 * is one step tighter than the section rhythm because square thumbnails already
 * carry the visual weight; a wide gap next to them read as holes.
 */
export function Rail({
  children,
  ariaLabel,
  itemClassName = 'w-[44%] shrink-0 snap-start md:w-[31%] lg:w-[23%]',
}: {
  children: ReactNode;
  ariaLabel?: string;
  itemClassName?: string;
}) {
  return (
    <div
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
    >
      <div className="-mr-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 pr-4 [scrollbar-width:none] sm:-mr-6 sm:pr-6 lg:-mr-8 lg:pr-8 [&::-webkit-scrollbar]:hidden">
        {Children.map(children, (child) => (
          <div className={itemClassName}>{child}</div>
        ))}
      </div>
    </div>
  );
}
