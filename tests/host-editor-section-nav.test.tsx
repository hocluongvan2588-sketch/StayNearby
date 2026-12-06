// @vitest-environment jsdom
/**
 * The editor walks its twelve sections with a bottom bar: "Tiếp theo / Next"
 * advances, "Quay lại / Back" returns. The first section has nothing behind
 * it (no Back) and the preview has nothing ahead (no Next) — the bar never
 * offers a door that does not exist.
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostStaySummary } from '@/modules/host';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
  }),
}));

import { HostListingEditorClient } from '@/components/host/HostListingEditorClient';

const STAY = {
  id: '20000000-0000-4000-8000-000000000001',
  slug: 'spring-loft-200000',
  status: 'draft',
  titleEn: 'Spring Loft',
  titleVi: 'Căn gác mùa xuân',
  subtitleEn: '',
  subtitleVi: '',
  descriptionEn: '',
  descriptionVi: '',
  propertyType: 'apartment',
  destinationId: null,
  neighborhoodEn: '',
  neighborhoodVi: '',
  exactAddress: '',
  googleMapsUrl: null,
  heroImage: '',
  galleryImages: [],
  amenities: [],
  rooms: [],
  cancellationPolicy: 'flexible',
  houseRules: {
    quietHours: '',
    smokingAllowed: '',
    partiesAllowed: '',
    petsNote: '',
    extraGuestNote: '',
    visitorsAllowed: '',
    overnightGuestsAllowed: '',
    additionalRules: '',
  },
} as unknown as HostStaySummary;

afterEach(() => {
  cleanup();
});

describe('Listing editor · section navigation bar', () => {
  it('opens on the first section with Next but no Back', () => {
    mockLocale = 'vi';
    const { queryByTestId, getByTestId } = render(
      <HostListingEditorClient initialStay={STAY} destinations={[]} />
    );
    expect(queryByTestId('section-back')).toBeNull();
    expect(getByTestId('section-next').textContent).toContain('Tiếp theo');
  });

  it('walks forward and back one section at a time', () => {
    mockLocale = 'vi';
    const { queryByTestId, getByTestId } = render(
      <HostListingEditorClient initialStay={STAY} destinations={[]} />
    );
    fireEvent.click(getByTestId('section-next'));
    expect(queryByTestId('section-back')).not.toBeNull();
    expect(queryByTestId('section-next')).not.toBeNull();

    fireEvent.click(getByTestId('section-back'));
    expect(queryByTestId('section-back')).toBeNull();
  });

  it('ends on the preview with Back but no Next', () => {
    mockLocale = 'en';
    const { queryByTestId, getByTestId } = render(
      <HostListingEditorClient initialStay={STAY} destinations={[]} />
    );
    // 13 sections since the featured-placement section joined (2026-12-06).
    for (let i = 0; i < 12; i += 1) {
      const next = queryByTestId('section-next');
      if (!next) break;
      fireEvent.click(next);
    }
    expect(queryByTestId('section-next')).toBeNull();
    const back = getByTestId('section-back');
    expect(back.textContent).toContain('Back');
  });
});
