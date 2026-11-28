'use client';

import { Children, useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePreferences } from './PreferencesProvider';

/**
 * Generic horizontal rail (Airbnb pattern): two full items plus a sliver of
 * the third on mobile (w-[43%]), three at md, four at lg. Native scroll-snap
 * so touch swipe works; hover arrows scroll for pointer devices. Items bleed
 * to the screen margin so the next card peeks exactly like the Airbnb app.
 */
export function Rail({
  children,
  ariaLabel,
  itemClassName = 'w-[43%] shrink-0 snap-start md:w-[31%] lg:w-[23%]',
}: {
  children: ReactNode;
  ariaLabel?: string;
  itemClassName?: string;
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const scrollRef = useRef<HTMLDivElement>(null);

  function scrollByDir(dir: 1 | -1) {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  }

  return (
    <div
      className="group/row relative"
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
    >
      <div
        ref={scrollRef}
        className="-mr-4 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-1 pr-4 [scrollbar-width:none] sm:-mr-6 sm:pr-6 lg:-mr-8 lg:pr-8 [&::-webkit-scrollbar]:hidden"
      >
        {Children.map(children, (child) => (
          <div className={itemClassName}>{child}</div>
        ))}
      </div>

      <button
        type="button"
        aria-label={isVi ? 'Cuộn sang trái' : 'Scroll left'}
        onClick={() => scrollByDir(-1)}
        className="absolute -left-3 top-[30%] z-10 hidden h-9 w-9 items-center justify-center rounded-full border border-[#E5DFD3] bg-white text-[#17221E] shadow-md opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100 md:flex"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label={isVi ? 'Cuộn sang phải' : 'Scroll right'}
        onClick={() => scrollByDir(1)}
        className="absolute -right-3 top-[30%] z-10 hidden h-9 w-9 items-center justify-center rounded-full border border-[#E5DFD3] bg-white text-[#17221E] shadow-md opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100 md:flex"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}
