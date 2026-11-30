import { ImageResponse } from 'next/og';
import { BRAND } from '@/lib/brand';

/**
 * Default social card. Palette and geometry follow the existing identity
 * (deep green #0F392E / warm paper #FAF8F3 / amber accent #E6B87A), so the
 * rename does not introduce a second visual language.
 */
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
/** Header/favicon mark, green on transparent, as a data URL for Satori. */
const MARK_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" fill="none" stroke="#164E3F" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18.5L14 7l10 11.5H4z"/><path d="M10.5 21.5a5 5 0 017 0"/></svg>',
)}`;

export const alt = `${BRAND.name} — ${BRAND.tagline}`;

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          background: 'linear-gradient(135deg, #0F392E 0%, #164E3F 55%, #1E5B49 100%)',
          color: '#FAF8F3',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 18,
              background: '#FAF8F3',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Same monogram as the favicon/header, inlined so no extra request is needed. */}
            <img src={MARK_DATA_URL} width={40} height={40} alt="" />
          </div>
          <div style={{ fontSize: 30, letterSpacing: 6, textTransform: 'uppercase', color: '#CDE0D9' }}>
            {BRAND.name}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05, letterSpacing: -1 }}>
            {BRAND.tagline}
          </div>
          <div style={{ fontSize: 28, color: '#CDE0D9', maxWidth: 900, lineHeight: 1.35 }}>
            Weekly and monthly stays for people living and working away from home.
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 24 }}>
          <div style={{ color: '#E6B87A', fontWeight: 600 }}>Starting in Vietnam</div>
          <div style={{ color: '#A8C4BB' }}>stayora.app</div>
        </div>
      </div>
    ),
    size,
  );
}
