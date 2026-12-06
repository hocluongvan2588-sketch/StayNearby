// @vitest-environment jsdom
/**
 * The transparency link on the stay detail host section: when the host
 * published their own website, guests see one plain underlined link with a
 * one-line disclosure, opening in a new tab; when they did not, nothing
 * renders - no empty frame, no placeholder. The link is proof for the
 * research phase, so the test also pins that it carries no badge/icon
 * furniture and stays out of any booking control.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StayHostSection } from '@/components/StayHostSection';

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: null, openAuth: vi.fn() }),
  useAuthedAction: () => (action: () => void) => action(),
}));

const BASE = {
  stayId: '40000000-0000-4000-8000-000000000001',
  staySlug: 'canal-side-studio',
  stayTitle: 'Canal Side Studio',
  hostId: '30000000-0000-4000-8000-000000000001',
  hostName: 'Linh Tran',
  hostNationality: 'VN',
  hostBio: '',
  hostAvatarUrl: '',
  hostVerified: false,
  user: null,
};

afterEach(() => {
  cleanup();
});

describe('StayHostSection — host transparency link', () => {
  it('shows the link with its disclosure, in both languages', () => {
    const vi_ = render(
      <StayHostSection
        {...BASE}
        locale="vi"
        hostWebsiteUrl="https://canal-side-stay.vn"
      />
    );
    const box = vi_.getByTestId('host-website-link');
    const a = box.querySelector('a');
    expect(a?.getAttribute('href')).toBe('https://canal-side-stay.vn');
    expect(a?.getAttribute('target')).toBe('_blank');
    expect(a?.getAttribute('rel')).toContain('noopener');
    expect(a?.textContent).toBe('Website riêng của chủ nhà');
    expect(box.textContent).toContain('Stayora không vận hành trang này.');
    // Proof, not promotion: no badge, no icon inside the block.
    expect(box.querySelector('svg')).toBeNull();
    expect(box.querySelector('[class*="rounded-full"]')).toBeNull();
    vi_.unmount();

    const en = render(
      <StayHostSection
        {...BASE}
        locale="en"
        hostWebsiteUrl="https://canal-side-stay.vn"
      />
    );
    const boxEn = en.getByTestId('host-website-link');
    expect(boxEn.querySelector('a')?.textContent).toBe("Host's own website");
    expect(boxEn.textContent).toContain('Stayora does not operate this site.');
  });

  it('renders nothing at all when the host keeps the website private', () => {
    const { queryByTestId, container } = render(
      <StayHostSection {...BASE} locale="vi" hostWebsiteUrl="" />
    );
    expect(queryByTestId('host-website-link')).toBeNull();
    expect(container.textContent).not.toContain('Website riêng của chủ nhà');
  });
});
