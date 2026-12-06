// @vitest-environment jsdom
/**
 * The redesigned /list-your-stay: an editorial host landing page. Calls to
 * action live only in the hero and the closing band, the draft return door
 * follows the signed-in host, every money claim is platform truth read from
 * preferences, and the page carries the Stayora brand name alone. The old
 * card strips, rotating headline, market-stat band and application form are
 * gone — asserted here so they stay gone.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

let mockLocale: 'vi' | 'en' = 'vi';
let mockCommission = 0;

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    hostCommissionPct: mockCommission,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
  }),
}));

import { ListYourStayClient } from '@/components/ListYourStayClient';

const HOST = {
  id: '30000000-0000-4000-8000-000000000001',
  role: 'host',
  email: 'host@vietnomad.demo',
} as unknown as SessionUser;

afterEach(() => {
  cleanup();
});

describe('ListYourStayClient · editorial host landing', () => {
  it('keeps the CTA in the hero and the closing band, and sends signed-out visitors through auth', () => {
    mockLocale = 'vi';
    mockCommission = 0;
    const { container, getAllByTestId, queryByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    const ctas = getAllByTestId('primary-cta');
    expect(ctas).toHaveLength(2);
    for (const cta of ctas) {
      expect(cta.getAttribute('href')).toBe('/login?next=/host/listings/create');
    }
    expect(queryByTestId('resume-draft-cta')).toBeNull();
    // The parallel intake form never comes back.
    expect(container.querySelector('form')).toBeNull();
    // The conversion-era furniture is gone for good.
    expect(queryByTestId('market-stat')).toBeNull();
    expect(queryByTestId('rotating-type')).toBeNull();
  });

  it('points signed-in hosts at the editor and opens the draft return door in both CTA zones', () => {
    mockLocale = 'vi';
    const { getAllByTestId } = render(
      <ListYourStayClient user={HOST} draftStayId="stay-draft-42" />
    );
    for (const cta of getAllByTestId('primary-cta')) {
      expect(cta.getAttribute('href')).toBe('/host/listings/create');
    }
    const resumes = getAllByTestId('resume-draft-cta');
    expect(resumes).toHaveLength(2);
    for (const cta of resumes) {
      expect(cta.getAttribute('href')).toBe('/host/listings/create?stay=stay-draft-42');
    }
  });

  it('speaks Vietnamese like a host platform, under the Stayora name alone', () => {
    mockLocale = 'vi';
    mockCommission = 0;
    const { container, getByText, getAllByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    expect(getByText('Đón khách lưu trú dài ngày cùng Stayora')).toBeTruthy();
    expect(getByText('Vì sao chủ nhà chọn Stayora?')).toBeTruthy();
    expect(getByText('Vẫn bán phòng trên các kênh bạn đang dùng')).toBeTruthy();
    expect(getAllByTestId('faq-item')).toHaveLength(7);
    expect(getByText('Stayora thu bao nhiêu hoa hồng từ chủ nhà?')).toBeTruthy();
    // Commission truth reads from preferences: zero means zero, in words.
    expect(container.textContent).toContain('không thu hoa hồng chủ nhà');
    // Brand-leak guard: the old name must not appear anywhere on the page.
    expect(container.textContent).not.toContain('VietNomad');
  });

  it('reads English naturally and keeps the seven host questions', () => {
    mockLocale = 'en';
    mockCommission = 0;
    const { container, getByText, getAllByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    expect(getByText('Host longer stays with Stayora')).toBeTruthy();
    expect(getByText('Keep your existing booking channels')).toBeTruthy();
    expect(getByText('How to get started')).toBeTruthy();
    expect(getByText('List your stay on Stayora')).toBeTruthy();
    expect(getAllByTestId('faq-item')).toHaveLength(7);
    expect(getByText('How much commission does Stayora take from hosts?')).toBeTruthy();
    expect(container.textContent).toContain('charges hosts no commission');
    // Brand-leak guard: the old name must not appear anywhere on the page.
    expect(container.textContent).not.toContain('VietNomad');
  });

  it('states the commission as configured when it is not zero', () => {
    mockLocale = 'en';
    mockCommission = 8;
    const { container } = render(<ListYourStayClient user={null} draftStayId={null} />);
    expect(container.textContent).toContain('8% host commission');
    expect(container.textContent).toContain('takes 8% commission on each completed booking');
    expect(container.textContent).not.toContain('no commission');
  });

  it('promises calendar sync without promising perfection', () => {
    mockLocale = 'vi';
    mockCommission = 0;
    const { container } = render(<ListYourStayClient user={null} draftStayId={null} />);
    const text = container.textContent ?? '';
    expect(text).toContain('hạn chế trùng lịch');
    expect(text).not.toContain('loại bỏ mọi');
    expect(text).not.toContain('Listing ID');
    expect(text).not.toContain('autosave');
  });
});
