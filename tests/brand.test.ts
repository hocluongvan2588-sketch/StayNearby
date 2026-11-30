import { describe, expect, it } from 'vitest';

import { BRAND, BRAND_TITLE, stripBrandSuffix } from '@/lib/brand';

describe('brand constants', () => {
  it('keeps the agreed name and tagline', () => {
    expect(BRAND.name).toBe('Stayora');
    expect(BRAND.tagline).toBe('Stay. Work. Live. Explore.');
    expect(BRAND_TITLE).toBe('Stayora | Stay. Work. Live. Explore.');
  });

  it('uses title case for the header lockup', () => {
    expect(BRAND.lockup).toBe('Stay · Work · Live · Explore');
  });

  it('keeps contact addresses on the brand domain', () => {
    expect(BRAND.emailFrom).toBe('Stayora <bookings@stayora.app>');
    expect(BRAND.hostsEmail).toBe('hosts@stayora.app');
    expect(BRAND.emailFrom).toContain(`<${BRAND.hostsEmail.replace('hosts@', 'bookings@')}>`);
  });
});

describe('stripBrandSuffix', () => {
  it('removes a trailing pipe suffix', () => {
    expect(stripBrandSuffix('Da Nang Coworking Guide | Stayora')).toBe('Da Nang Coworking Guide');
    expect(stripBrandSuffix('Cộng đồng | Stayora Community')).toBe('Cộng đồng');
  });

  it('removes a trailing separator suffix', () => {
    expect(stripBrandSuffix('Xác nhận và thanh toán · Stayora')).toBe('Xác nhận và thanh toán');
    expect(stripBrandSuffix('Visa Việt Nam — Stayora')).toBe('Visa Việt Nam');
  });

  it('removes pre-rename suffixes still stored in the CMS', () => {
    expect(stripBrandSuffix('Tay Ho Hanoi Long-Stay Guide | VietNomad Stays')).toBe(
      'Tay Ho Hanoi Long-Stay Guide',
    );
  });

  it('leaves titles without a brand suffix alone', () => {
    expect(stripBrandSuffix('Khai báo chi phí sinh hoạt, cọc và diện tích')).toBe(
      'Khai báo chi phí sinh hoạt, cọc và diện tích',
    );
    expect(stripBrandSuffix('Stayora House rules')).toBe('Stayora House rules');
    expect(stripBrandSuffix('Cẩm nang | Cộng đồng')).toBe('Cẩm nang | Cộng đồng');
  });

  it('never returns an empty title', () => {
    expect(stripBrandSuffix('Stayora')).toBe('Stayora');
    expect(stripBrandSuffix('| Stayora')).toBe('| Stayora');
  });
});
