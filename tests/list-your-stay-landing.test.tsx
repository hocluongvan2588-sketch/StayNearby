// @vitest-environment jsdom
/**
 * The /list-your-stay landing page follows Booking's conversion skeleton with
 * our own truths: one goal (start a draft in the host console), a CTA after
 * every benefit block, a return door for hosts with a draft in progress,
 * market numbers that carry their sources on the card, and a FAQ that closes
 * into the same CTA. The old seven-field application form — the second,
 * parallel intake flow — is gone: the page renders no <form> at all.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

let mockLocale: 'vi' | 'en' = 'vi';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    hostCommissionPct: 0,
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

describe('ListYourStayClient · Booking-style skeleton, our truths', () => {
  it('sends signed-out visitors through auth and renders no application form', () => {
    mockLocale = 'vi';
    const { container, getAllByTestId, queryByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    const ctas = getAllByTestId('primary-cta');
    expect(ctas.length).toBeGreaterThanOrEqual(4);
    for (const cta of ctas) {
      expect(cta.getAttribute('href')).toBe('/login?next=/host/listings/create');
    }
    expect(queryByTestId('resume-draft-cta')).toBeNull();
    // The parallel intake form is gone for good.
    expect(container.querySelector('form')).toBeNull();
  });

  it('points signed-in hosts at the editor and opens the draft return door', () => {
    mockLocale = 'vi';
    const { getAllByTestId } = render(
      <ListYourStayClient user={HOST} draftStayId="stay-draft-42" />
    );
    for (const cta of getAllByTestId('primary-cta')) {
      expect(cta.getAttribute('href')).toBe('/host/listings/create');
    }
    const resumes = getAllByTestId('resume-draft-cta');
    expect(resumes.length).toBeGreaterThanOrEqual(2);
    for (const cta of resumes) {
      expect(cta.getAttribute('href')).toBe('/host/listings/create?stay=stay-draft-42');
    }
  });

  it('shows three market stats, each carrying its source', () => {
    mockLocale = 'vi';
    const { getAllByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    const stats = getAllByTestId('market-stat');
    expect(stats).toHaveLength(3);
    const text = stats.map((s) => s.textContent).join(' | ');
    expect(text).toContain('Tổng cục Thống kê Việt Nam');
    expect(text).toContain('MBO Partners');
    expect(text).toContain('Airbnb');
  });

  it('answers the four host questions and closes into the same CTA', () => {
    mockLocale = 'en';
    const { getAllByTestId, getByText } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    expect(getAllByTestId('faq-item')).toHaveLength(4);
    expect(getByText('What does it cost to list?')).toBeTruthy();
    expect(getByText('Ready for your first weekly guest?')).toBeTruthy();
  });

  it('rotates the property type in the headline', () => {
    mockLocale = 'en';
    const { getByTestId } = render(
      <ListYourStayClient user={null} draftStayId={null} />
    );
    expect(getByTestId('rotating-type').textContent).toBe('apartment');
  });
});
