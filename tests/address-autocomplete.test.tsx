// @vitest-environment jsdom
/**
 * The location section's address autocomplete: typing an address surfaces
 * OpenStreetMap suggestions, picking one fills the exact-address field and
 * the Maps link that carries the pin — the host never pastes a link again.
 * Upstream failure degrades to a sentence in the panel, never a silent gap.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressCandidate } from '@/lib/geocode';
import { AddressAutocomplete } from '@/components/host/AddressAutocomplete';

const CANDIDATES: AddressCandidate[] = [
  {
    label: '12 Trần Phú, Phường 3, Đà Lạt, Lâm Đồng, Việt Nam',
    lat: 10.7769,
    lng: 106.7009,
    mapsUrl: 'https://www.google.com/maps?q=10.7769,106.7009',
  },
  {
    label: 'Trần Phú, Phường 5, Đà Lạt, Lâm Đồng, Việt Nam',
    lat: 10.7812,
    lng: 106.699,
    mapsUrl: 'https://www.google.com/maps?q=10.7812,106.699',
  },
];

let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(payload: unknown, ok = true) {
  fetchMock = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => payload,
  })) as unknown as ReturnType<typeof vi.fn>;
  vi.stubGlobal('fetch', fetchMock);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  stubFetch({ ok: true, candidates: CANDIDATES });
});

describe('AddressAutocomplete', () => {
  it('suggests after typing and fills address + maps link on pick', async () => {
    const picked: AddressCandidate[] = [];
    const { getByTestId, getAllByTestId, queryByTestId } = render(
      <AddressAutocomplete locale="vi" onPick={(c) => picked.push(c)} />
    );

    fireEvent.change(getByTestId('address-autocomplete'), {
      target: { value: '12 Tran Phu, Da Lat' },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), {
      timeout: 3000,
    });
    const options = await waitFor(
      () => expect(getAllByTestId('address-option')).toHaveLength(2),
      { timeout: 3000 }
    );
    expect(options).toBeTruthy();

    fireEvent.click(getAllByTestId('address-option')[0]!);
    expect(picked).toHaveLength(1);
    expect(picked[0]!.mapsUrl).toBe('https://www.google.com/maps?q=10.7769,106.7009');
    expect(queryByTestId('address-panel')).toBeNull();
  });

  it('shows the refusal sentence when the upstream is down', async () => {
    stubFetch({ ok: false, error: { message: 'Tạm thời không tìm được địa chỉ, hãy thử lại hoặc dán link Google Maps.' } }, false);
    const { getByTestId, findByText } = render(
      <AddressAutocomplete locale="vi" onPick={() => {}} />
    );
    fireEvent.change(getByTestId('address-autocomplete'), {
      target: { value: '12 Tran Phu, Da Lat' },
    });
    expect(
      await findByText(
        'Tạm thời không tìm được địa chỉ, hãy thử lại hoặc dán link Google Maps.'
      )
    ).toBeTruthy();
  });

  it('is wired into the editor location section, filling both fields', () => {
    const editor = readFileSync(
      join(process.cwd(), 'src/components/host/HostListingEditorClient.tsx'),
      'utf-8'
    );
    expect(editor).toContain('<AddressAutocomplete');
    expect(editor).toContain('setExactAddress(candidate.label.slice(0, 300));');
    expect(editor).toContain('setGoogleMapsUrl(candidate.mapsUrl);');
  });
});
