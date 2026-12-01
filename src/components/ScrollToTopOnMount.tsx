'use client';

import { useLayoutEffect } from 'react';

/**
 * Kills the "one frame mid-page, then jump to the top" flash guests see when
 * they open a stay from a list.
 *
 * On a client-side navigation the document keeps the PREVIOUS page's scroll
 * offset — the guest clicked a card halfway down /stays, so the detail page
 * paints a frame at that same offset before the router's own scroll management
 * puts it back at the top. A layout effect runs before paint, so the first
 * frame the guest sees is already the top of the page.
 *
 * Two guards keep this from fighting the browser on real document loads:
 *  - `readyState === 'complete'` is only true once the document has finished
 *    loading, i.e. on a client-side navigation; during an initial load React
 *    hydrates while it is still 'loading'/'interactive';
 *  - a reload or a back/forward document load keeps the browser's own scroll
 *    restoration, which matters on the long checkout form.
 */
export function ScrollToTopOnMount() {
  useLayoutEffect(() => {
    if (document.readyState !== 'complete') return;
    const nav = performance.getEntriesByType(
      'navigation'
    )[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === 'reload' || nav?.type === 'back_forward') return;
    window.scrollTo(0, 0);
  }, []);
  return null;
}
