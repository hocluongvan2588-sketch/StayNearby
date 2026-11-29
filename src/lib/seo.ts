import type { Metadata, MetadataRoute } from 'next';
import type { AppConfig } from '@/lib/config';

/**
 * Indexing policy — one place, two states.
 *
 * `preview` (default until the real domain exists): robots.txt disallows
 * everything, every page carries `noindex, nofollow`, and next.config sends
 * `X-Robots-Tag` too, so a temporary hosting URL never ends up in Google.
 * `live`: normal indexing plus the sitemap.
 *
 * Nothing here touches the money path: pricing, quote tokens, snapshots and
 * payment sandbox/live selection are unaffected by this switch.
 */
const PREVIEW_METADATA: Metadata['robots'] = {
  index: false,
  follow: false,
  nocache: true,
  googleBot: {
    index: false,
    follow: false,
    noimageindex: true,
    'max-snippet': -1,
    'max-image-preview': 'none',
  },
};

const LIVE_METADATA: Metadata['robots'] = {
  index: true,
  follow: true,
  googleBot: {
    index: true,
    follow: true,
    'max-snippet': -1,
    'max-image-preview': 'large',
  },
};

/** Pages that stay out of the index even after launch. */
const PRIVATE_PATHS = ['/admin', '/api', '/dashboard', '/host', '/login', '/register'];

export function robotsMetadata(cfg: AppConfig): Metadata['robots'] {
  return cfg.siteIndexable ? LIVE_METADATA : PREVIEW_METADATA;
}

export function robotsPolicy(cfg: AppConfig): MetadataRoute.Robots {
  if (!cfg.siteIndexable) {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: PRIVATE_PATHS }],
    sitemap: `${cfg.appBaseUrl}/sitemap.xml`,
    host: cfg.appBaseUrl,
  };
}
