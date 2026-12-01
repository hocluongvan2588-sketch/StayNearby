// @vitest-environment jsdom
/**
 * Opening a stay from a list used to paint one frame halfway down the page
 * before jumping to the top: the document keeps the previous route's scroll
 * offset until the router's own (post-paint) scroll handling runs.
 *
 * These pin the replacement — scroll BEFORE paint, and only on a client-side
 * navigation, so a reload or a back/forward document load keeps the browser's
 * own scroll restoration.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollToTopOnMount } from '@/components/ScrollToTopOnMount';

let scrollToSpy: ReturnType<typeof vi.fn>;

function setDocumentState(readyState: DocumentReadyState, navigationType?: string) {
  Object.defineProperty(document, 'readyState', {
    value: readyState,
    configurable: true,
    writable: true,
  });
  performance.getEntriesByType = vi.fn(
    () => (navigationType ? [{ type: navigationType }] : [])
  ) as unknown as typeof performance.getEntriesByType;
}

beforeEach(() => {
  scrollToSpy = vi.fn();
  window.scrollTo = scrollToSpy as unknown as typeof window.scrollTo;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ScrollToTopOnMount', () => {
  it('scrolls to the top before paint on a client-side navigation', () => {
    setDocumentState('complete', 'navigate');
    const { container } = render(<ScrollToTopOnMount />);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    // It is a behaviour-only component: it adds nothing to the page.
    expect(container.firstChild).toBeNull();
  });

  it('leaves the initial document load to the browser', () => {
    setDocumentState('loading', 'navigate');
    render(<ScrollToTopOnMount />);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('keeps scroll restoration on a reload, even if hydration lands late', () => {
    setDocumentState('complete', 'reload');
    render(<ScrollToTopOnMount />);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('keeps scroll restoration on a back/forward document load', () => {
    setDocumentState('complete', 'back_forward');
    render(<ScrollToTopOnMount />);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });
});
