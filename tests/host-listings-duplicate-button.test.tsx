// @vitest-environment jsdom
/**
 * The duplicate button sits on every listing card next to edit and delete:
 * one tap POSTs /api/host/stays/:id/duplicate and drops the host straight
 * into the editor of the brand-new draft. On refusal the server's sentence
 * is shown and nothing navigates.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostStaySummary } from '@/modules/host';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
  }),
}));

import { HostListingsClient } from '@/components/host/HostListingsClient';

function stay(id: string, titleVi: string, titleEn: string): HostStaySummary {
  return {
    id,
    slug: `slug-${id}`,
    status: 'live',
    heroImage: '/api/uploads/stays/x/hero.jpg',
    galleryImages: [],
    titleVi,
    titleEn,
    neighborhoodVi: 'Hải Châu',
    neighborhoodEn: 'Hai Chau',
    destinationNameVi: 'Đà Lạt',
    destinationNameEn: 'Da Lat',
    propertyType: 'apartment',
    wholesale7Vnd: 0,
    rooms: [],
  } as unknown as HostStaySummary;
}

const STAYS = [stay('10000000-0000-4000-8000-000000000001', 'Căn gác mùa xuân', 'Spring Loft')];

let navigated = '';
let fetchMock: ReturnType<typeof vi.fn>;

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (url: string) => {
      navigated = url;
    },
  }),
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mockLocale = 'vi';
  navigated = '';
  fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, id: 'new-draft-id' }),
  })) as unknown as ReturnType<typeof vi.fn>;
  vi.stubGlobal('fetch', fetchMock);
});

describe('HostListingsClient · duplicate button', () => {
  it('posts to the duplicate route and opens the new draft editor', async () => {
    const { getAllByTestId } = render(<HostListingsClient initialStays={STAYS} />);
    const buttons = getAllByTestId('duplicate-stay');
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    fireEvent.click(buttons[0]!);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/host/stays/10000000-0000-4000-8000-000000000001/duplicate',
        { method: 'POST' }
      )
    );
    await waitFor(() => expect(navigated).toBe('/host/listings/new-draft-id'));
  });

  it('shows the server refusal and stays put when the copy fails', async () => {
    fetchMock = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ ok: false, error: { message: 'Không thể nhân bản chỗ ở này.' } }),
    })) as unknown as ReturnType<typeof vi.fn>;
    vi.stubGlobal('fetch', fetchMock);

    const { getAllByTestId, findByText } = render(
      <HostListingsClient initialStays={STAYS} />
    );
    fireEvent.click(getAllByTestId('duplicate-stay')[0]!);

    expect(await findByText('Không thể nhân bản chỗ ở này.')).toBeTruthy();
    expect(navigated).toBe('');
  });
});
