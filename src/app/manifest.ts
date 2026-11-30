import type { MetadataRoute } from 'next';
import { BRAND } from '@/lib/brand';

/**
 * PWA manifest. Colours match the existing palette (#164E3F deep green on
 * #FAF8F3 warm paper) — the identity is unchanged, only the name is.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${BRAND.name} — ${BRAND.tagline}`,
    short_name: BRAND.name,
    description:
      'Weekly and monthly stays for people living and working away from home. Starting in Vietnam.',
    start_url: '/',
    display: 'standalone',
    background_color: '#FAF8F3',
    theme_color: '#164E3F',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  };
}
