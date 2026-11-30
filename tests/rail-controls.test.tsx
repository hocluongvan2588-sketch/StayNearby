// @vitest-environment jsdom
/**
 * Rail controls: arrows are rendered only when the rail can actually scroll in
 * that direction. jsdom reports zero layout, so the scroll metrics are stubbed
 * on the element prototype before render.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rail } from '@/components/Rail';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({ locale: 'vi' }),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Metrics = { scrollWidth: number; clientWidth: number };

function stubMetrics(metrics: Metrics) {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get: () => metrics.scrollWidth,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => metrics.clientWidth,
  });
}

function renderRail(items: number) {
  return render(
    <Rail ariaLabel="Test rail">
      {Array.from({ length: items }, (_, i) => (
        <div key={i}>item {i}</div>
      ))}
    </Rail>
  );
}

describe('Rail controls', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (HTMLElement.prototype as any).scrollWidth;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (HTMLElement.prototype as any).clientWidth;
  });

  it('renders no arrows when every item already fits', async () => {
    stubMetrics({ scrollWidth: 800, clientWidth: 800 });
    renderRail(2);
    await waitFor(() => expect(screen.queryByLabelText('Cuộn sang phải')).toBeNull());
    expect(screen.queryByLabelText('Cuộn sang trái')).toBeNull();
  });

  it('offers only the forward arrow at the start of a scrollable rail', async () => {
    stubMetrics({ scrollWidth: 1600, clientWidth: 800 });
    renderRail(6);
    await waitFor(() => expect(screen.getByLabelText('Cuộn sang phải')).toBeTruthy());
    expect(screen.queryByLabelText('Cuộn sang trái')).toBeNull();
  });
});
