// @vitest-environment jsdom
/**
 * Section 6 of the host listing editor ("Giới thiệu khu vực xung quanh") read
 * 100% English to a Vietnamese host — and would have read 100% Vietnamese to an
 * English one.
 *
 * The cause was a one-line inversion: the local helper was declared
 * `t = (en, vi) => isVi ? vi : en` while all 45 call sites in the file pass
 * (Vietnamese, English). Every string in the panel came out in the wrong
 * language, and because the panel is the only place in the codebase with a
 * `t(en, vi)` helper, nothing else looked suspicious enough to catch it.
 *
 * Pinned here at both ends: the same markup must show Vietnamese under
 * `locale: 'vi'` and English under `locale: 'en'`, for the strings a host meets
 * first — the two step headings, the search field, and the buttons.
 */
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
  }),
}));

import { HostLocalPlacesPanel } from '@/components/host/HostLocalPlacesPanel';

const STAY_ID = '40000000-0000-4000-8000-000000000001';

function jsonResponse(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 400, json: async () => payload } as unknown as Response;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/local-places')) {
        return jsonResponse({ links: [], suggestions: [] });
      }
      return jsonResponse({ places: [] });
    })
  );
});

describe('HostLocalPlacesPanel · section 6 speaks the host language', () => {
  it('renders Vietnamese for a Vietnamese host', async () => {
    mockLocale = 'vi';
    const { container } = render(<HostLocalPlacesPanel stayId={STAY_ID} />);
    await waitFor(() =>
      expect(container.textContent).toContain('1. Giới thiệu địa điểm có sẵn')
    );

    const text = container.textContent ?? '';
    expect(text).toContain('2. Đề xuất địa điểm mới');
    expect(text).toContain('Tìm địa điểm đã được xác minh');
    expect(text).toContain('Thêm địa điểm');
    // …and not the English it used to show instead.
    expect(text).not.toContain('Recommend an existing place');
    expect(text).not.toContain('Propose a new place');
    expect(text).not.toContain('Search verified places');
  });

  it('renders English for an English host', async () => {
    mockLocale = 'en';
    const { container } = render(<HostLocalPlacesPanel stayId={STAY_ID} />);
    await waitFor(() =>
      expect(container.textContent).toContain('1. Recommend an existing place')
    );

    const text = container.textContent ?? '';
    expect(text).toContain('2. Propose a new place');
    expect(text).toContain('Search verified places');
    expect(text).not.toContain('Giới thiệu địa điểm có sẵn');
    expect(text).not.toContain('Đề xuất địa điểm mới');
  });

  it('keeps the status labels bilingual too', async () => {
    // The status map is a separate { en, vi } record read with an explicit
    // isVi branch, so it was already correct — pinned so a future refactor of
    // `t()` cannot "unify" it into the inverted shape.
    mockLocale = 'vi';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/local-places')) {
          return jsonResponse({
            links: [],
            suggestions: [
              {
                id: 'sug-1',
                placeId: null,
                name: 'Cà phê Lâm',
                category: 'cafe',
                status: 'pending',
                address: '12 Nguyễn Thái Học',
                googleMapsUrl: null,
                noteVi: '',
                noteEn: '',
                createdAt: '2026-11-30T00:00:00.000Z',
              },
            ],
          });
        }
        return jsonResponse({ places: [] });
      })
    );
    const { container } = render(<HostLocalPlacesPanel stayId={STAY_ID} />);
    await waitFor(() => expect(container.textContent).toContain('Chờ duyệt'));
    expect(container.textContent).not.toContain('Pending review');
  });
});
