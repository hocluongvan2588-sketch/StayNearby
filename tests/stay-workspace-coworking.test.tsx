// @vitest-environment jsdom
/**
 * The workspace section is where the detail page answers "can I actually work
 * from this stay?" — and the nearest coworking distance is the half of that
 * answer the room amenities cannot give (a call, a meeting, a change of scene).
 *
 * It was computed for the card and never printed anywhere. It is printed here
 * rather than on the card because the card has no room left for 102-119px of
 * text (see the width budget in docs/UI_PRINCIPLES.md) and because a distance
 * without a sentence next to it reads as a claim about walking time.
 *
 * Honesty rules pinned below: the number is the host's own declared one, 0 km
 * means on-site rather than "unknown", and a stay with no declared spot shows
 * no line at all instead of a padded-out amenity list.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StayWorkspaceSection } from '@/components/StayWorkspaceSection';
import type { CoworkingSpot } from '@/modules/catalog';

const spot = (name: string, distanceKm: number): CoworkingSpot => ({
  name,
  distanceKm,
  hasCallBooth: false,
  dayPassVnd: 150_000,
  noteEn: '',
  noteVi: '',
});

function makeProps(over: Partial<Parameters<typeof StayWorkspaceSection>[0]> = {}) {
  return {
    hasWorkspace: true,
    hasErgonomicChair: false,
    hasExternalMonitor: false,
    hasCallBooth: false,
    wifiHasService: true,
    wifiDownloadMbps: 610,
    wifiUploadMbps: 480,
    wifiPingMs: null,
    wifiJitterMs: null,
    wifiTestedAt: null,
    wifiTesterNote: null,
    wifiStatus: 'host_declared' as const,
    isWifiVerified: false,
    isWorkReady: true,
    verifiedAt: null,
    speedtestProofUrl: null,
    workspaceVideoUrl: null,
    workspaceSummary: '',
    workspacePhotoUrl: '',
    nearestCoworking: spot('DNC Da Nang', 2.3),
    wifiGuestAvgRating: null,
    wifiGuestReviewCount: 0,
    wifiGuestRecentBookingCount: 0,
    wifiVerifiedByGuests: false,
    locale: 'vi' as const,
    ...over,
  };
}

const labels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('li span:last-child')).map((el) => el.textContent ?? '');

describe('StayWorkspaceSection · nearest coworking', () => {
  it('prints the declared distance in the guest locale', () => {
    const { container } = render(<StayWorkspaceSection {...makeProps()} />);
    expect(labels(container)).toContain('Coworking gần nhất ≈2,3 km — DNC Da Nang');

    const { container: en } = render(
      <StayWorkspaceSection {...makeProps({ locale: 'en' })} />
    );
    expect(labels(en)).toContain('Nearest coworking ≈2.3 km — DNC Da Nang');
  });

  it('reads a short distance in metres, not as 0 km', () => {
    const { container } = render(
      <StayWorkspaceSection {...makeProps({ nearestCoworking: spot('Enouvo Space', 0.4) })} />
    );
    expect(labels(container)).toContain('Coworking gần nhất ≈400 m — Enouvo Space');
  });

  it('says on-site for 0 km instead of printing a meaningless distance', () => {
    for (const locale of ['vi', 'en'] as const) {
      const { container } = render(
        <StayWorkspaceSection
          {...makeProps({ locale, nearestCoworking: spot('In-house Founders Lounge', 0) })}
        />
      );
      const text = labels(container).join(' | ');
      expect(text).toContain('In-house Founders Lounge');
      expect(text).toMatch(locale === 'vi' ? /ngay tại chỗ ở/ : /On-site coworking/);
      expect(text).not.toContain('≈');
      expect(text).not.toContain('0 km');
    }
  });

  it('shows nothing invented when the host declared no coworking spot', () => {
    const { container } = render(
      <StayWorkspaceSection {...makeProps({ nearestCoworking: null })} />
    );
    expect(container.textContent).not.toContain('Coworking');
    // …but the rest of the section still stands on the real Wi-Fi numbers.
    expect(labels(container).length).toBeGreaterThan(0);
  });

  it('renders for a stay whose only work fact is a desk nearby', () => {
    const { container } = render(
      <StayWorkspaceSection
        {...makeProps({
          hasWorkspace: false,
          wifiHasService: null,
          wifiDownloadMbps: null,
          wifiUploadMbps: null,
          isWorkReady: false,
        })}
      />
    );
    expect(container.querySelector('section')).not.toBeNull();
    expect(labels(container)).toEqual(['Coworking gần nhất ≈2,3 km — DNC Da Nang']);
  });
});
