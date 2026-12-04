// @vitest-environment jsdom
/**
 * "Cannot read properties of undefined (reading 'service')" — step 4b of the
 * host listing editor (Dịch vụ bổ sung), on adding a service such as motorbike
 * rental.
 *
 * `okJson()` in src/lib/http.ts spreads its payload at the top level
 * (`{ ok: true, service }`); there is no `data` envelope anywhere in this API.
 * The extras panel read `json.data.service.id`, so the line threw AFTER the POST
 * had already created the row: the host saw a JavaScript error, the list never
 * reloaded, and the service they had just added looked like it had not been
 * added. Retrying was harmless only because the upsert is idempotent on
 * (stay, catalog item).
 *
 * Pinned behaviourally rather than by reading the source: click "Thêm", and the
 * row must turn into an editable service with no error banner. A test that only
 * asserted the absence of `json.data` would pass while the panel stayed broken.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostStayExtrasSection } from '@/components/host/HostStayExtrasSection';

const STAY_ID = '40000000-0000-4000-8000-000000000001';
const CATALOG_ID = '70000000-0000-4000-8000-000000000001';
const SERVICE_ID = '80000000-0000-4000-8000-000000000001';

const catalogItem = {
  id: CATALOG_ID,
  key: 'motorbike_rental',
  nameEn: 'Motorbike rental',
  nameVi: 'Thuê xe máy',
  allowedUnits: ['day', 'trip'],
  enabled: true,
};

const serviceRow = {
  id: SERVICE_ID,
  catalogId: CATALOG_ID,
  catalogKey: 'motorbike_rental',
  nameEn: 'Motorbike rental',
  nameVi: 'Thuê xe máy',
  allowedUnits: ['day', 'trip'],
  enabled: true,
  priceVnd: 150_000,
  priceUnit: 'day',
  isIncluded: false,
  descriptionEn: '',
  descriptionVi: '',
  conditionsEn: '',
  conditionsVi: '',
  depositVnd: null,
  leadTimeHours: null,
  providerType: 'host',
  changeCancelEn: '',
  changeCancelVi: '',
  activeRequestCount: 0,
};

function jsonResponse(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 400, json: async () => payload } as unknown as Response;
}

let declared: unknown[] = [];
let posted: unknown[] = [];

beforeEach(() => {
  declared = [];
  posted = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/service-catalog')) {
        return jsonResponse({ catalog: [catalogItem] });
      }
      if (url.includes('/api/host/services') && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        // Exactly what the route sends: okJson({ service }, 201) — flat, no
        // `data` wrapper.
        return jsonResponse({ ok: true, service: serviceRow });
      }
      if (url.includes('/api/host/services')) {
        // The list reflects reality as soon as the POST landed, so the reload
        // the handler triggers cannot race the test.
        return jsonResponse({ ok: true, services: posted.length > 0 ? [serviceRow] : declared });
      }
      return jsonResponse({ ok: true });
    })
  );
});

describe('Host extras (4b) · adding a service does not throw', () => {
  it('adds the service, reloads the list and shows no error', async () => {
    const { container } = render(<HostStayExtrasSection stayId={STAY_ID} isVi />);

    const addButton = await screen.findByRole('button', { name: /Thêm/i });
    fireEvent.click(addButton);

    // The POST went out with the catalog item and a usable price unit…
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      stayId: STAY_ID,
      catalogId: CATALOG_ID,
      enabled: true,
      priceUnit: 'day',
      isIncluded: false,
    });

    // …and the row came back as a declared service that opened straight into
    // its editor. Both halves depend on the line that used to throw: the
    // expanded id comes from the POST response, and the reload happens after it.
    // Before the fix the host saw a JavaScript error and the button stayed on
    // "Thêm" behind it.
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: /^Đóng$/i }).length).toBeGreaterThan(0)
    );
    expect(container.textContent).toContain('Đang cung cấp dịch vụ này');
    expect(container.textContent).toContain('150.000₫');
    expect(container.textContent).not.toContain('Cannot read properties');
    expect(container.textContent).not.toContain('undefined');
  });

  it('opens the editor of the service it just created', async () => {
    const { container } = render(<HostStayExtrasSection stayId={STAY_ID} isVi />);
    fireEvent.click(await screen.findByRole('button', { name: /Thêm/i }));

    // The editor is keyed off the id the POST returned — the exact value the
    // broken line was reaching for — so it can only be open if that read worked.
    await waitFor(() => expect(container.textContent).toContain('Giá (VND)'));
    expect(container.textContent).toContain('Đơn vị');
    expect(container.textContent).toContain('Tiền đặt cọc (VND)');
    expect(screen.queryAllByRole('button', { name: /^Lưu$/i }).length).toBeGreaterThan(0);

    // And closing it leaves the declared service in place rather than reverting
    // to "Chưa khai báo".
    // The expanded editor has its own close affordance too, so take the row's.
    fireEvent.click(screen.queryAllByRole('button', { name: /^Đóng$/i })[0]!);
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: /Chỉnh sửa/i }).length).toBeGreaterThan(0)
    );
    expect(container.textContent).not.toContain('Chưa khai báo');
  });
});
