'use client';

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePreferences } from './PreferencesProvider';
import { HOME_STAY_RAIL_ITEM } from './stay-card-layout';

/**
 * Generic horizontal rail (Airbnb pattern): two full items plus a sliver of
 * the third on mobile, three at md, four at lg — the widths live in
 * `stay-card-layout` so grids elsewhere on the page match the rail exactly. Native scroll-snap
 * so touch swipe works; hover arrows scroll for pointer devices. Items bleed
 * to the screen margin so the next card peeks exactly like the Airbnb app.
 *
 * Arrows only appear when there is something to scroll to: a rail that fits
 * (few items, or a wide viewport) renders no controls at all, and the left
 * arrow stays hidden until the visitor has scrolled away from the start.
 */
export function Rail({
  children,
  ariaLabel,
  itemClassName = HOME_STAY_RAIL_ITEM,
}: {
  children: ReactNode;
  ariaLabel?: string;
  itemClassName?: string;
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const scrollRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ canLeft: false, canRight: false });
  const itemCount = Children.count(children);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const canLeft = el.scrollLeft > 4;
    const canRight = maxScroll > 4 && el.scrollLeft < maxScroll - 4;
    setEdges((prev) => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Measure after paint so refresh/locale swaps settle before the arrows show.
    const frame = requestAnimationFrame(measure);
    el.addEventListener('scroll', measure, { passive: true });
    // ResizeObserver is missing in older Safari and in jsdom; the scroll
    // listener still keeps the arrows honest there.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    for (const child of Array.from(el.children)) observer?.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [measure, itemCount]);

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
        className="rail-scroll -mr-4 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-1 pr-4 [scrollbar-width:none] sm:-mr-6 sm:pr-6 lg:-mr-8 lg:pr-8 [&::-webkit-scrollbar]:hidden"
      >
        {Children.map(children, (child) => (
          <div className={itemClassName}>{child}</div>
        ))}
      </div>

      {edges.canLeft && (
        <button
          type="button"
          aria-label={isVi ? 'Cuộn sang trái' : 'Scroll left'}
          onClick={() => scrollByDir(-1)}
          className="absolute -left-3 top-[30%] z-10 hidden h-9 w-9 items-center justify-center rounded-full border border-[#E5DFD3] bg-white text-[#17221E] shadow-md opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100 md:flex"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      {edges.canRight && (
        <button
          type="button"
          aria-label={isVi ? 'Cuộn sang phải' : 'Scroll right'}
          onClick={() => scrollByDir(1)}
          className="absolute -right-3 top-[30%] z-10 hidden h-9 w-9 items-center justify-center rounded-full border border-[#E5DFD3] bg-white text-[#17221E] shadow-md opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100 md:flex"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
