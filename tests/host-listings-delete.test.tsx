// @vitest-environment jsdom
/**
 * The delete button on /host/listings is the only irreversible control on the
 * page, so the component contract is pinned here: it asks before deleting, it
 * sends DELETE /api/host/stays/:id, it drops the row and confirms in the
 * host's language on success — and when the server refuses (a booked stay is
 * a financial record) the refusal sentence is shown and nothing disappears.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostStaySummary } from '@/modules/host';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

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

function jsonResponse(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 409, json: async () => payload } as unknown as Response;
}

let deleteResponse: { payload: unknown; ok: boolean } = { payload: { ok: true }, ok: true };
let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  // Renders otherwise accumulate in document.body across tests, and a later
  // queryByText would match the previous test's card too.
  cleanup();
});

beforeEach(() => {
  mockLocale = 'vi';
  deleteResponse = { payload: { ok: true }, ok: true };
  fetchMock = vi.fn(async () => jsonResponse(deleteResponse.payload, deleteResponse.ok));
  vi.stubGlobal('fetch', fetchMock);
  vi.restoreAllMocks();
});

describe('HostListingsClient · delete button', () => {
  it('confirms, sends DELETE, drops the row and confirms in Vietnamese', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { container, queryByText } = render(
      <HostListingsClient initialStays={STAYS} />
    );

    const button = container.querySelector('button[aria-label="Xoá chỗ ở"]');
    expect(button).not.toBeNull();
    fireEvent.click(button!);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]![0]).toContain('Căn gác mùa xuân');
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/host/stays/10000000-0000-4000-8000-000000000001', {
        method: 'DELETE',
      })
    );
    await waitFor(() => expect(queryByText('Căn gác mùa xuân')).toBeNull());
    expect(container.textContent).toContain('Đã xoá "Căn gác mùa xuân" khỏi tài khoản của bạn.');
  });

  it('does nothing when the host cancels the confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { container, queryByText } = render(
      <HostListingsClient initialStays={STAYS} />
    );
    fireEvent.click(container.querySelector('button[aria-label="Xoá chỗ ở"]')!);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(queryByText('Căn gác mùa xuân')).not.toBeNull();
  });

  it('shows the server refusal verbatim and keeps the row', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    deleteResponse = {
      ok: false,
      payload: {
        ok: false,
        error: { code: 'CONFLICT', message: 'Chỗ ở này đã có 2 đơn đặt phòng nên không thể xoá.' },
      },
    };
    const { container, queryByText } = render(
      <HostListingsClient initialStays={STAYS} />
    );
    fireEvent.click(container.querySelector('button[aria-label="Xoá chỗ ở"]')!);

    await waitFor(() =>
      expect(container.textContent).toContain('Chỗ ở này đã có 2 đơn đặt phòng nên không thể xoá.')
    );
    expect(queryByText('Căn gác mùa xuân')).not.toBeNull();
  });

  it('labels the button in English for an English host', () => {
    mockLocale = 'en';
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { container } = render(<HostListingsClient initialStays={STAYS} />);
    expect(container.querySelector('button[aria-label="Delete listing"]')).not.toBeNull();
  });
});
