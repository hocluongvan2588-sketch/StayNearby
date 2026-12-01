// @vitest-environment jsdom
/**
 * Destination pages list stays in a GRID, not a slider — and they page by
 * ROWS, so "5 rows then a next page" means the same thing on a phone (5 × 2
 * cards) and on a desktop (5 × 3 cards).
 *
 * Pinned here:
 *  - row-based paging, and that the card-count paging /stays uses is unchanged;
 *  - a destination page gets the /stays filter panel, pushing to its OWN path
 *    (never back to /stays);
 *  - the city select navigates between destinations instead of writing a
 *    `destination=` param that would contradict the path;
 *  - embedded mode prints no <h1> — the destination page owns the heading.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaginatedStayGrid } from '@/components/PaginatedStayGrid';
import { SearchStaysClient, type SearchFilterState } from '@/components/SearchStaysClient';
import type { DestinationSummary, LifestyleItem, StayCardItem } from '@/modules/catalog';

const pushSpy = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: pushSpy }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: 'vi',
    formatMoney: (vnd: number) => `${vnd} ₫`,
    platformConfig: {
      defaultMinNights: 7,
      serviceFeeRate: 0.12,
      vatDiscountRate: 0.05,
      premiumRewardRate: 0.02,
    },
  }),
}));
// The card body has its own suite; here only "how many cards, in which grid".
vi.mock('@/components/StayCard', () => ({
  StayCard: ({ stay }: { stay: StayCardItem }) => (
    <article data-testid="stay-card">{stay.titleEn}</article>
  ),
}));

let wideScreen = false;
const scrollSpy = vi.fn();
beforeEach(() => {
  wideScreen = false;
  pushSpy.mockClear();
  scrollSpy.mockClear();
  // jsdom has no scrollIntoView; paging scrolls the grid head back into view.
  Element.prototype.scrollIntoView = scrollSpy as unknown as Element['scrollIntoView'];
  // Row paging reads the lg breakpoint through matchMedia, which jsdom lacks.
  window.matchMedia = ((query: string) => ({
    matches: wideScreen,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function makeStays(count: number): StayCardItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `stay-${i + 1}`,
    slug: `stay-${i + 1}`,
    titleEn: `Stay ${i + 1}`,
    titleVi: `Chỗ ở ${i + 1}`,
  })) as unknown as StayCardItem[];
}

const destinations = [
  { id: 'd1', slug: 'da-lat', nameVi: 'Đà Lạt', nameEn: 'Da Lat' },
  { id: 'd2', slug: 'hoi-an', nameVi: 'Hội An', nameEn: 'Hoi An' },
] as unknown as DestinationSummary[];
const lifestyles = [
  { id: 'l1', slug: 'remote-work', nameVi: 'Làm việc từ xa', nameEn: 'Remote work' },
] as unknown as LifestyleItem[];

const baseFilters: SearchFilterState = {
  destination: 'da-lat',
  lifestyle: 'all',
  checkIn: '2026-12-07',
  nights: 7,
  minWifi: '',
  wifiVerified: false,
  workReady: false,
  workspace: false,
  chair: false,
  monitor: false,
  booth: false,
  kitchen: false,
  laundry: false,
  pet: false,
  sort: 'featured',
};

const cards = () => screen.queryAllByTestId('stay-card');
const pager = () => screen.getByRole('navigation', { name: 'Phân trang danh sách chỗ ở' });
const nextButton = () =>
  screen.getByRole('button', { name: 'Trang tiếp theo' }) as HTMLButtonElement;
const prevButton = () => screen.getByRole('button', { name: 'Trang trước' }) as HTMLButtonElement;

/** The panel's labels are plain text (not wired to htmlFor), so selects are
 *  found by an option only they carry. */
function selectWithOption(optionValue: string): HTMLSelectElement {
  const found = screen
    .getAllByRole('combobox')
    .find((el) =>
      Array.from(el.querySelectorAll('option')).some((o) => o.value === optionValue)
    );
  if (!found) throw new Error(`no <select> offering "${optionValue}"`);
  return found as HTMLSelectElement;
}

/**
 * The grid the cards sit DIRECTLY in — not the panel's layout grid (which also
 * contains them) and not the quick-pick grids (which contain none).
 */
function staysGrid(container: HTMLElement): HTMLElement {
  const grid = Array.from(container.querySelectorAll('.grid')).find((el) =>
    Array.from(el.children).some((child) => child.getAttribute('data-testid') === 'stay-card')
  );
  if (!grid) throw new Error('no stays grid rendered');
  return grid as HTMLElement;
}

function checkbox(labelText: string): HTMLInputElement {
  const input = screen
    .getByText(labelText)
    .closest('label')
    ?.querySelector('input[type="checkbox"]');
  if (!input) throw new Error(`no checkbox for "${labelText}"`);
  return input as HTMLInputElement;
}

function renderClient(overrides: {
  stays?: StayCardItem[];
  filters?: SearchFilterState;
  embedded?: boolean;
  basePath?: string;
}) {
  return render(
    <SearchStaysClient
      stays={overrides.stays ?? makeStays(12)}
      destinations={destinations}
      lifestyles={lifestyles}
      filters={overrides.filters ?? baseFilters}
      savedIds={[]}
      isAuthenticated={false}
      basePath={overrides.basePath}
      embedded={overrides.embedded}
    />
  );
}

const embedded = (stays = makeStays(12), filters = baseFilters) =>
  renderClient({ stays, filters, embedded: true, basePath: '/destinations/da-lat' });

describe('PaginatedStayGrid rows mode', () => {
  const rowsProps = { rowsPerPage: 5, colsPerPage: { base: 2, wide: 3 } } as const;

  it('shows 5 rows of 2 cards on a phone, then a next page', () => {
    render(<PaginatedStayGrid stays={makeStays(12)} {...rowsProps} />);
    expect(cards()).toHaveLength(10);
    expect(pager().textContent).toContain('1');
    expect(pager().textContent).toContain('2');

    fireEvent.click(nextButton());
    expect(cards()).toHaveLength(2);
    // No jest-dom here: read the disabled property straight off the buttons.
    expect(prevButton().disabled).toBe(false);
    expect(nextButton().disabled).toBe(true);
    // A new page starts at the top of the grid, not wherever the guest was.
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  });

  it('shows 5 rows of 3 cards from lg up', () => {
    wideScreen = true;
    render(<PaginatedStayGrid stays={makeStays(17)} {...rowsProps} />);
    // 17 stays: a full 15-card page, then the last 2.
    expect(cards()).toHaveLength(15);
    fireEvent.click(nextButton());
    expect(cards()).toHaveLength(2);
  });

  it('hides the pager when one page holds everything', () => {
    wideScreen = true;
    render(<PaginatedStayGrid stays={makeStays(12)} {...rowsProps} />);
    expect(cards()).toHaveLength(12);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('resets to page 1 when the result set changes', () => {
    const { rerender } = render(<PaginatedStayGrid stays={makeStays(12)} {...rowsProps} />);
    fireEvent.click(nextButton());
    expect(cards()).toHaveLength(2);

    rerender(<PaginatedStayGrid stays={makeStays(4)} {...rowsProps} />);
    expect(cards()).toHaveLength(4);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('still pages by card count when no rows are asked for (/stays)', () => {
    render(<PaginatedStayGrid stays={makeStays(12)} />);
    expect(cards()).toHaveLength(9);
    fireEvent.click(nextButton());
    expect(cards()).toHaveLength(3);
  });
});

describe('SearchStaysClient embedded on a destination page', () => {
  it('brings the /stays filters without taking over the heading', () => {
    const { container } = embedded();
    // The destination page owns the h1; this prints a status line instead.
    expect(container.querySelector('h1')).toBeNull();
    expect(screen.getByText(/12 chỗ ở sẵn sàng cho 7 đêm/)).toBeTruthy();

    // The very same controls /stays offers.
    expect(screen.getByText('Bộ lọc chỗ ở')).toBeTruthy();
    expect(container.querySelector('input[type="date"]')).toBeTruthy();
    expect(screen.getByText('1 tuần')).toBeTruthy();
    expect(screen.getByText('1 tháng')).toBeTruthy();
    expect(screen.getByText('Làm việc từ xa')).toBeTruthy();
    expect(checkbox('Bếp riêng đầy đủ')).toBeTruthy();
    expect(selectWithOption('300')).toBeTruthy(); // Wi-Fi speed
  });

  it('lays cards out in 2 columns (3 from lg), 5 rows a page', () => {
    const { container } = embedded();
    const grid = staysGrid(container);
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('lg:grid-cols-3');
    expect(cards()).toHaveLength(10);
    expect(pager()).toBeTruthy();
  });

  it('keeps filter changes on the destination path', () => {
    embedded(makeStays(3));
    fireEvent.change(selectWithOption('price_asc'), { target: { value: 'price_asc' } });
    expect(pushSpy).toHaveBeenCalledTimes(1);
    const href = pushSpy.mock.calls[0][0] as string;
    expect(href.startsWith('/destinations/da-lat?')).toBe(true);
    expect(href).toContain('sort=price_asc');
    expect(href).toContain('nights=7');
    expect(href).toContain('checkIn=2026-12-07');
    // The city is the route here, never a query param.
    expect(href).not.toContain('destination=');

    fireEvent.click(checkbox('Bếp riêng đầy đủ'));
    const href2 = pushSpy.mock.calls[1][0] as string;
    expect(href2.startsWith('/destinations/da-lat?')).toBe(true);
    expect(href2).toContain('kitchen=1');

    // A week-long stay becomes a month without leaving the page.
    fireEvent.click(screen.getByText('1 tháng'));
    expect((pushSpy.mock.calls[2][0] as string)).toContain('nights=30');
  });

  it('resets filters on the destination page, not on /stays', () => {
    embedded(makeStays(3));
    expect(screen.getByText('Xóa bộ lọc').getAttribute('href')).toBe('/destinations/da-lat');
  });

  it('switching city navigates to that destination', () => {
    embedded(makeStays(3));
    fireEvent.change(selectWithOption('da-lat'), { target: { value: 'hoi-an' } });
    expect(pushSpy).toHaveBeenCalledWith('/destinations/hoi-an');

    fireEvent.change(selectWithOption('da-lat'), { target: { value: 'all' } });
    expect(pushSpy).toHaveBeenLastCalledWith('/stays');
  });

  it('counts the active filters without counting the city', () => {
    embedded(makeStays(3), { ...baseFilters, minWifi: '150', workspace: true });
    expect(screen.getByText('Bộ lọc (2)')).toBeTruthy();
  });

  it('offers the empty state on the destination path when nothing matches', () => {
    embedded([], { ...baseFilters, minWifi: '300' });
    expect(screen.getByText('Chưa có chỗ ở khớp hết tiêu chí bạn chọn')).toBeTruthy();
    expect(screen.getByText('Xem tất cả chỗ ở').getAttribute('href')).toBe(
      '/destinations/da-lat'
    );
  });
});

describe('SearchStaysClient on /stays is unchanged', () => {
  it('keeps its heading, its 9-card page, and its own path', () => {
    const { container } = renderClient({
      filters: { ...baseFilters, destination: 'all', nights: 30 },
    });
    expect(container.querySelector('h1')?.textContent).toContain('12 chỗ ở');
    expect(cards()).toHaveLength(9);
    expect(staysGrid(container).className).toContain('xl:grid-cols-3');
    expect(screen.getByText('Xóa bộ lọc').getAttribute('href')).toBe('/stays');

    fireEvent.change(selectWithOption('price_asc'), { target: { value: 'wifi_desc' } });
    const href = pushSpy.mock.calls[0][0] as string;
    expect(href.startsWith('/stays?')).toBe(true);
    expect(href).toContain('nights=30');

    // On /stays the city IS a query param.
    fireEvent.change(selectWithOption('da-lat'), { target: { value: 'da-lat' } });
    expect(pushSpy.mock.calls[1][0]).toContain('destination=da-lat');
  });
});
