'use client';

import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { StayCardItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';
import { StayCard } from './StayCard';

/** The breakpoint where a rail/grid card row gains its third column (lg). */
const WIDE_SCREEN_QUERY = '(min-width: 1024px)';

function subscribeWideScreen(onChange: () => void) {
  const mq = window.matchMedia(WIDE_SCREEN_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
const getWideScreen = () => window.matchMedia(WIDE_SCREEN_QUERY).matches;

interface PaginatedStayGridProps {
  stays: StayCardItem[];
  savedIds?: string[];
  isAuthenticated?: boolean;
  gapClass?: string;
  /** Column classes — callers with a sidebar pass a denser grid. */
  colsClass?: string;
  perPage?: number;
  /**
   * Page by ROWS instead of cards: with `colsPerPage`, one page holds exactly
   * `rowsPerPage` rows on every screen (2 columns on a phone, 3 on desktop →
   * 10 or 15 cards), so "5 rows then a next page" reads the same everywhere.
   * The counts must match what `colsClass` renders, and `wide` must be the
   * column count from `lg` (1024px) up.
   */
  rowsPerPage?: number;
  colsPerPage?: { base: number; wide: number };
}

export function PaginatedStayGrid(props: PaginatedStayGridProps) {
  const staysKey = props.stays.map((s) => s.id).join('|');
  return <PaginatedStayGridInner key={staysKey} {...props} />;
}

function PaginatedStayGridInner({
  stays,
  savedIds = [],
  isAuthenticated = false,
  gapClass = 'gap-6',
  colsClass = 'md:grid-cols-2 lg:grid-cols-3',
  perPage = 9,
  rowsPerPage,
  colsPerPage,
}: PaginatedStayGridProps) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const [page, setPage] = useState(1);
  const topRef = useRef<HTMLDivElement>(null);
  const isWide = useSyncExternalStore(subscribeWideScreen, getWideScreen, () => false);

  // Row-based paging overrides `perPage`; a page then holds as many cards as
  // the grid has columns at the current width.
  const effectivePerPage =
    rowsPerPage && colsPerPage ? rowsPerPage * (isWide ? colsPerPage.wide : colsPerPage.base) : perPage;

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);
  const totalPages = Math.max(1, Math.ceil(stays.length / effectivePerPage));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * effectivePerPage;
  const visibleStays = stays.slice(startIdx, startIdx + effectivePerPage);

  function goToPage(nextPage: number) {
    const clamped = Math.max(1, Math.min(nextPage, totalPages));
    if (clamped === currentPage) return;
    setPage(clamped);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div ref={topRef} className="scroll-mt-24">
      <div className={`grid ${gapClass} ${colsClass}`}>
        {visibleStays.map((stay) => (
          <StayCard
            key={stay.id}
            stay={stay}
            initialSaved={savedSet.has(stay.id)}
            isAuthenticated={isAuthenticated}
          />
        ))}
      </div>

      {totalPages > 1 && (
        <nav
          aria-label={isVi ? 'Phân trang danh sách chỗ ở' : 'Stays pagination'}
          className="mt-8 flex items-center justify-center"
        >
          <div className="inline-flex items-center gap-1 rounded-full border border-[#E5DFD3] bg-white px-2 py-1.5 shadow-sm">
            <button
              type="button"
              onClick={() => goToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              aria-label={isVi ? 'Trang trước' : 'Previous page'}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#164E3F] transition hover:bg-[#E7F1EC] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[54px] text-center text-sm font-semibold tabular-nums text-[#17221E]">
              <span className="text-[#164E3F]">{currentPage}</span>
              <span className="mx-1 text-[#53635D]">/</span>
              <span>{totalPages}</span>
            </span>
            <button
              type="button"
              onClick={() => goToPage(currentPage + 1)}
              disabled={currentPage >= totalPages}
              aria-label={isVi ? 'Trang tiếp theo' : 'Next page'}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#164E3F] transition hover:bg-[#E7F1EC] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
