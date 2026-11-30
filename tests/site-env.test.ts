/**
 * Preview vs live — the launch switch for indexing.
 *
 * Before the domain exists the app runs on a hosting URL (Vercel). That URL
 * must never be indexed, so `preview` is the default and every page says
 * `noindex, nofollow`. P9's fail-closed checks stay exactly as they were: a
 * missing/`http://` public URL still throws in production; only the crawler
 * policy differs between the two modes.
 */
import { describe, expect, it, vi } from 'vitest';
import { getConfig, isHostingPreviewOrigin } from '@/lib/config';
import { robotsMetadata, robotsPolicy } from '@/lib/seo';

const originalEnv = { ...process.env };

function setEnv(overrides: Record<string, string | undefined>) {
  process.env.AUTH_SECRET = 'H'.repeat(48);
  process.env.NEXT_PUBLIC_APP_URL = 'https://vietnomad.com';
  delete process.env.SITE_ENV;
  delete process.env.NEXT_PUBLIC_SITE_ENV;
  delete process.env.NEXT_PHASE;
  // The hosting-origin fallback must not leak into assertions that expect a throw.
  delete process.env.VERCEL;
  delete process.env.VERCEL_URL;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function restoreEnv() {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, originalEnv);
}

function withNodeEnv<T>(value: string, fn: () => T): T {
  const previous = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
  try {
    return fn();
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = previous;
  }
}

describe('preview / live site mode', () => {
  it('defaults to preview so a hosting URL is never indexed', () => {
    setEnv({});
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.siteEnv).toBe('preview');
      expect(cfg.siteIndexable).toBe(false);
      expect(robotsMetadata(cfg)).toMatchObject({ index: false, follow: false });
      expect(robotsPolicy(cfg)).toEqual({ rules: [{ userAgent: '*', disallow: '/' }] });
    } finally {
      restoreEnv();
    }
  });

  it('serves pages normally on a hosting URL while preview', () => {
    setEnv({ NEXT_PUBLIC_APP_URL: 'https://stay-nearby.vercel.app' });
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      // The P9 guard is about links, not about refusing a hosting URL.
      expect(cfg.appBaseUrl).toBe('https://stay-nearby.vercel.app');
      expect(cfg.siteEnv).toBe('preview');
      expect(cfg.secureCookies).toBe(true);
    } finally {
      restoreEnv();
    }
  });

  it('opens indexing once the real domain is live', () => {
    setEnv({ SITE_ENV: 'live' });
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.siteEnv).toBe('live');
      expect(cfg.siteIndexable).toBe(true);
      expect(robotsMetadata(cfg)).toMatchObject({ index: true, follow: true });
      const policy = robotsPolicy(cfg);
      expect(policy.sitemap).toBe('https://vietnomad.com/sitemap.xml');
      expect(JSON.stringify(policy)).toContain('/admin');
    } finally {
      restoreEnv();
    }
  });

  it('ignores live on a provider URL instead of taking the site down', () => {
    setEnv({
      SITE_ENV: 'live',
      NEXT_PUBLIC_APP_URL: 'https://stay-nearby.vercel.app',
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.siteEnv).toBe('preview');
      expect(cfg.siteIndexable).toBe(false);
      expect(cfg.appBaseUrl).toBe('https://stay-nearby.vercel.app');
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/SITE_ENV=live ignored/i));
    } finally {
      error.mockRestore();
      restoreEnv();
    }
  });

  it('falls back to preview instead of throwing outside production', () => {
    setEnv({
      SITE_ENV: 'live',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cfg = withNodeEnv('development', () => getConfig());
      expect(cfg.siteEnv).toBe('preview');
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
      restoreEnv();
    }
  });

  it('still honours the public fallback name', () => {
    setEnv({ NEXT_PUBLIC_SITE_ENV: 'live' });
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.siteEnv).toBe('live');
    } finally {
      restoreEnv();
    }
  });

  it('falls back to preview on a typo and says so', () => {
    setEnv({ SITE_ENV: 'launch' });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.siteEnv).toBe('preview');
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/must be "preview" or "live"/i));
    } finally {
      error.mockRestore();
      restoreEnv();
    }
  });

  it('keeps P9 fail-closed: no production without an https public URL', () => {
    setEnv({ NEXT_PUBLIC_APP_URL: undefined });
    try {
      expect(() => withNodeEnv('production', () => getConfig())).toThrow(
        /NEXT_PUBLIC_APP_URL is required in production/i,
      );
      setEnv({ NEXT_PUBLIC_APP_URL: 'http://stay-nearby.vercel.app' });
      expect(() => withNodeEnv('production', () => getConfig())).toThrow(
        /must be an https URL in production/i,
      );
    } finally {
      restoreEnv();
    }
  });

  it('recognises provider-hosted and local origins', () => {
    expect(isHostingPreviewOrigin('https://stay-nearby.vercel.app')).toBe(true);
    expect(isHostingPreviewOrigin('https://vietnomad.vercel.app')).toBe(true);
    expect(isHostingPreviewOrigin('http://localhost:3000')).toBe(true);
    expect(isHostingPreviewOrigin('http://127.0.0.1:3000')).toBe(true);
    expect(isHostingPreviewOrigin('https://vietnomad.com')).toBe(false);
    expect(isHostingPreviewOrigin('https://www.vietnomad.com')).toBe(false);
    expect(isHostingPreviewOrigin('not a url')).toBe(true);
  });
});

describe('public URL when the variable is missing', () => {
  it('serves from the deployment origin instead of 500ing on Vercel', () => {
    setEnv({
      NEXT_PUBLIC_APP_URL: undefined,
      VERCEL: '1',
      VERCEL_URL: 'stay-nearby-git-main-acme.vercel.app',
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.appBaseUrl).toBe('https://stay-nearby-git-main-acme.vercel.app');
      // Named so /api/health and the preflight can flag the missing variable.
      expect(cfg.appBaseUrlSource).toBe('hosting-fallback');
      // A hosting origin is never indexable, so the fallback cannot leak into Google.
      expect(cfg.siteEnv).toBe('preview');
      expect(cfg.siteIndexable).toBe(false);
      expect(cfg.secureCookies).toBe(true);
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/NEXT_PUBLIC_APP_URL is missing/i));
    } finally {
      error.mockRestore();
      restoreEnv();
    }
  });

  it('prefers this deployment over the production alias', () => {
    setEnv({
      NEXT_PUBLIC_APP_URL: undefined,
      VERCEL: '1',
      VERCEL_URL: 'stay-nearby-git-branch-acme.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'stay-nearby.vercel.app',
    });
    try {
      // Session cookies are host-scoped: a checkout redirect must come back here.
      expect(withNodeEnv('production', () => getConfig()).appBaseUrl).toBe(
        'https://stay-nearby-git-branch-acme.vercel.app',
      );
    } finally {
      restoreEnv();
    }
  });

  it('still fails closed where the runtime cannot report its own origin', () => {
    setEnv({ NEXT_PUBLIC_APP_URL: undefined });
    try {
      expect(() => withNodeEnv('production', () => getConfig())).toThrow(
        /NEXT_PUBLIC_APP_URL is required in production/i,
      );
    } finally {
      restoreEnv();
    }
  });

  it('refuses a VERCEL_URL that is not a public hostname', () => {
    setEnv({ NEXT_PUBLIC_APP_URL: undefined, VERCEL: '1', VERCEL_URL: 'localhost' });
    try {
      expect(() => withNodeEnv('production', () => getConfig())).toThrow(
        /NEXT_PUBLIC_APP_URL is required in production/i,
      );
    } finally {
      restoreEnv();
    }
  });

  it('reports an explicitly configured URL as env-sourced', () => {
    setEnv({});
    try {
      const cfg = withNodeEnv('production', () => getConfig());
      expect(cfg.appBaseUrlSource).toBe('env');
      expect(cfg.appBaseUrl).toBe('https://vietnomad.com');
    } finally {
      restoreEnv();
    }
  });
});
