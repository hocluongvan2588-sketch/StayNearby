import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { resolveDemoAccess } from '@/lib/demo-accounts';

export interface AppConfig {
  brandName: string;
  appBaseUrl: string;
  /**
   * Where `appBaseUrl` came from — `env` = `NEXT_PUBLIC_APP_URL` is set,
   * `hosting-fallback` = the variable was missing and the runtime (Vercel)
   * supplied its own deployment origin, `dev-default` = localhost outside
   * production. Anything but `env` is a deployment bug worth fixing.
   */
  appBaseUrlSource: AppBaseUrlSource;
  databaseUrl: string;
  pgliteDataDir: string;
  authSecret: string;
  /**
   * `preview` = served from a hosting URL before launch: crawlers are kept out.
   * `live` = the real domain serves customers: indexing is allowed.
   */
  siteEnv: 'preview' | 'live';
  /** Shorthand for `siteEnv === 'live'`; false keeps robots + X-Robots-Tag off. */
  siteIndexable: boolean;
  /**
   * One-click demo login (`NEXT_PUBLIC_ENABLE_DEMO`). Off by default: a real
   * guest must never be handed credentials. `demoAdminLoginEnabled` is a second,
   * separate switch because the admin demo account is the sensitive one.
   */
  demoLoginEnabled: boolean;
  demoAdminLoginEnabled: boolean;
  /** Epoch (ms) before which every session token is rejected — secret rotation. */
  authSessionsValidFrom: number;
  /** Cookies must carry Secure outside local development. */
  secureCookies: boolean;
  defaultLocale: 'en' | 'vi';
  isVercel: boolean;
  conciergeWhatsapp: string;
  resendApiKey: string;
  resendFromEmail: string;
  adminAlertWebhookUrl: string;
  cronSecret: string;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  vietqrBankBin: string;
  vietqrAccountNo: string;
  vietqrAccountName: string;
  vietqrWebhookToken: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  supabaseStorageBucket: string;
  localUploadsDir: string;
  googleClientId: string;
  googleClientSecret: string;
  appleClientId: string;
  appleClientSecret: string;
  appleKeyId: string;
  appleTeamId: string;
  applePrivateKey: string;
  /** Admin accounts must enrol TOTP before touching the BOS (P9B P1-06). */
  adminMfaRequired: boolean;
  /**
   * P1-12 (anh chốt): a live listing must declare area + living costs before it
   * can take bookings. No transition window — enforcement is on in production.
   */
  listingCompletenessRequired: boolean;
}

/**
 * Session signing secret — P9A.
 *
 * There is deliberately NO hardcoded fallback: a repo-visible default secret
 * lets anyone forge a session cookie for any account (including admin). In
 * production the app refuses to start unless the secret is present and strong.
 * Outside production a random secret is generated once and persisted under the
 * git-ignored `.data/` directory, so local logins survive a restart.
 */
const DEV_SECRET_FILE = '.auth-secret-dev';

function isWeakSecret(secret: string): boolean {
  if (!secret) return true;
  if (secret.length < 32) return true;
  if (/dev-secret|change-in-production|changeme|example|placeholder|secret123/i.test(secret)) return true;
  return false;
}

function readOrCreateDevSecret(): string {
  const file = path.join(process.cwd(), '.data', DEV_SECRET_FILE);
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // first run — fall through and create it
  }
  const created = crypto.randomBytes(48).toString('base64url');
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, created, { mode: 0o600 });
  } catch {
    // Read-only filesystem (serverless): the process-local secret below keeps
    // local/dev sessions working for the lifetime of the instance.
  }
  return created;
}

let cachedDevSecret: string | null = null;

function resolveAuthSecret(isProduction: boolean): string {
  const configured = process.env.AUTH_SECRET?.trim() || '';
  if (configured) {
    if (isWeakSecret(configured) && isProduction) {
      throw new Error(
        'AUTH_SECRET is set but too weak for production (minimum 32 characters, no placeholder text). Generate one with `openssl rand -base64 48`.',
      );
    }
    return configured;
  }
  if (isProduction) {
    // Fail closed: never boot production with an implicit signing key.
    throw new Error(
      'AUTH_SECRET is required in production. Generate one with `openssl rand -base64 48` and set it in the deployment environment.',
    );
  }
  if (!cachedDevSecret) cachedDevSecret = readOrCreateDevSecret();
  return cachedDevSecret;
}

/**
 * Where `appBaseUrl` came from. `/api/health` and `preflight-check.ts` report it
 * so a deployment running on the fallback is obvious instead of silent.
 */
export type AppBaseUrlSource = 'env' | 'hosting-fallback' | 'dev-default';

interface ResolvedAppBaseUrl {
  url: string;
  source: AppBaseUrlSource;
}

/**
 * The origin Vercel is serving this deployment from (`project-git-branch-scope.vercel.app`).
 *
 * `VERCEL_URL` wins over `VERCEL_PROJECT_PRODUCTION_URL` on purpose: payment and
 * OAuth redirects must land on the origin the guest is actually on, because the
 * session cookie is scoped to that host. Redirecting a preview-deployment guest
 * to the production alias would drop their session mid-checkout.
 */
function resolveVercelOrigin(isVercel: boolean): string {
  if (!isVercel) return '';
  const host = (process.env.VERCEL_URL || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  // A bare hostname with no dot is not something we can build a canonical URL from.
  if (!host || !host.includes('.') || /\s/.test(host)) return '';
  return `https://${host}`;
}

let appUrlFallbackWarned = false;

/**
 * Public base URL — P9B P1-10.
 *
 * Production has no localhost fallback: a missing/wrong value would emit
 * `http://localhost:3000` in the sitemap and send Stripe redirects to a machine
 * that does not exist. `next build` is exempt because it prerenders in
 * production mode on a machine that legitimately has no public URL.
 *
 * The one exception is a runtime that already knows its own public origin
 * (Vercel). There, a forgotten variable degrades to the deployment URL instead
 * of 500ing every page — same philosophy as `SITE_ENV`: misconfiguration stays
 * on the safe side, it does not take the site down. The fallback origin is a
 * hosting URL, so `resolveSiteEnv()` keeps the site on `preview` (noindex) and a
 * temporary URL can never reach Google. It is still loud: one `console.error`,
 * `appBaseUrlSource: 'hosting-fallback'` in `/api/health`, and a FAIL in the
 * production preflight. Anywhere else (Docker, Cloud Run, a VPS) the origin is
 * unknowable, so it fails closed as before.
 */
function resolveAppBaseUrl(isProduction: boolean, isVercel: boolean): ResolvedAppBaseUrl {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
  const enforce = isProduction && !isBuildPhase;
  if (!configured) {
    if (enforce) {
      const hostingOrigin = resolveVercelOrigin(isVercel);
      if (hostingOrigin) {
        if (!appUrlFallbackWarned) {
          appUrlFallbackWarned = true;
          console.error(
            `[config] NEXT_PUBLIC_APP_URL is missing; using the deployment origin "${hostingOrigin}" instead. ` +
              `The site stays on preview (noindex). Set NEXT_PUBLIC_APP_URL and redeploy: sitemap, canonical links, ` +
              `payment return URLs and OAuth callbacks are all built from it.`,
          );
        }
        return { url: hostingOrigin, source: 'hosting-fallback' };
      }
      throw new Error(
        'NEXT_PUBLIC_APP_URL is required in production (e.g. https://vietnomad.com). Refusing to serve pages with localhost links. ' +
          'Set it in the runtime environment: Vercel → Settings → Environment Variables (Production + Preview) → Redeploy; ' +
          'Docker/Cloud Run → pass -e NEXT_PUBLIC_APP_URL=... when the container runs, not only at build time; ' +
          'local `next start` → put it in .env.local.',
      );
    }
    return { url: 'http://localhost:3000', source: 'dev-default' };
  }
  if (enforce && !/^https:\/\//i.test(configured)) {
    throw new Error(
      `NEXT_PUBLIC_APP_URL must be an https URL in production (got "${configured.slice(0, 60)}").`,
    );
  }
  return { url: configured.replace(/\/+$/, ''), source: 'env' };
}

/** Admin MFA is on by default in production; `ADMIN_MFA_REQUIRED=0` is a documented opt-out. */
function resolveAdminMfaRequired(isProduction: boolean): boolean {
  const raw = process.env.ADMIN_MFA_REQUIRED?.trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off') return false;
  if (raw === '1' || raw === 'true' || raw === 'on') return true;
  return isProduction;
}

/**
 * Declared costs + area are a launch gate, not a nice-to-have: guests cannot be
 * shown "chưa khai báo" prices and then be asked to pay. Enforced in production
 * by default; `LISTING_COMPLETENESS_ENFORCED=0` exists only for scripted demos
 *** and is flagged by preflight.
 */
function resolveListingCompletenessRequired(isProduction: boolean): boolean {
  const raw = process.env.LISTING_COMPLETENESS_ENFORCED?.trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off') return false;
  if (raw === '1' || raw === 'true' || raw === 'on') return true;
  return isProduction;
}

/** `AUTH_SESSIONS_VALID_FROM` (ISO date or epoch seconds) invalidates older sessions. */
function resolveSessionsValidFrom(): number {
  const raw = process.env.AUTH_SESSIONS_VALID_FROM?.trim();
  if (!raw) return 0;
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    // 10-digit values are seconds, 13-digit are milliseconds.
    return asNumber > 10_000_000_000 ? asNumber : asNumber * 1000;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Hosts that belong to a hosting provider's default URL rather than a domain we
 * own. They are fine for testing, wrong for a canonical URL in Google.
 */
const HOSTING_SUFFIXES = [
  '.vercel.app',
  '.now.sh',
  '.netlify.app',
  '.onrender.com',
  '.fly.dev',
  '.up.railway.app',
  '.run.app',
  '.web.app',
  '.firebaseapp.com',
  '.herokuapp.com',
  '.azurewebsites.net',
  '.trycloudflare.com',
  '.ngrok-free.app',
  '.loca.lt',
];

/** True when the origin is localhost, an IP, or a provider-assigned hostname. */
export function isHostingPreviewOrigin(appBaseUrl: string): boolean {
  try {
    const { hostname } = new URL(appBaseUrl);
    if (!hostname) return true;
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
    if (hostname.endsWith('.local')) return true;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) return true;
    return HOSTING_SUFFIXES.some((suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix));
  } catch {
    return true;
  }
}

/**
 * Preview vs live — the launch switch, not a security downgrade.
 *
 * Everything P9 added stays on in both modes (fail-closed URL, strong
 * AUTH_SECRET, quote tokens, snapshot checks). The only difference is whether
 * crawlers may index the site: a temporary hosting URL must never be indexed,
 * so `preview` is the default and `live` has to be stated explicitly.
 *
 * Misconfiguration never takes the site down — a wrong value (or `live` while
 * the origin is still a provider URL) logs an error and stays on preview, which
 * is the safe side of the switch. `/api/health` and the preflight report the
 * resolved value so a silent downgrade is easy to spot.
 */
let lastSiteEnvWarning = '';

/** A config problem must be loud once, not once per request. */
function warnSiteEnvOnce(key: string, message: string): void {
  if (lastSiteEnvWarning === key) return;
  lastSiteEnvWarning = key;
  console.error(message);
}

function resolveSiteEnv(appBaseUrl: string): 'preview' | 'live' {
  // `SITE_ENV` is read at runtime (flip it and restart); `NEXT_PUBLIC_SITE_ENV`
  // is accepted as a fallback but Next inlines `NEXT_PUBLIC_*` at build time.
  const raw = (process.env.SITE_ENV ?? process.env.NEXT_PUBLIC_SITE_ENV)?.trim().toLowerCase();
  if (!raw || raw === 'preview') return 'preview';
  if (raw !== 'live') {
    warnSiteEnvOnce(
      `value:${raw}`,
      `[config] SITE_ENV must be "preview" or "live" (got "${raw}"); staying on preview (noindex).`,
    );
    return 'preview';
  }
  if (isHostingPreviewOrigin(appBaseUrl)) {
    warnSiteEnvOnce(
      `origin:${appBaseUrl}`,
      `[config] SITE_ENV=live ignored: NEXT_PUBLIC_APP_URL is still a hosting/local origin ` +
        `("${appBaseUrl}"). Set the real domain first; staying on preview (noindex).`,
    );
    return 'preview';
  }
  return 'live';
}

/**
 * True when the configured public URL is https (or the app runs on Vercel), in
 * which case session cookies must be `Secure`. Local http dev keeps working.
 */
function resolveSecureCookies(baseUrl: string, isVercel: boolean): boolean {
  if (isVercel) return true;
  try {
    return new URL(baseUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

export function getConfig(): AppConfig {
  const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true';
  const databaseUrl =
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.POSTGRES_URL_NON_POOLING?.trim() ||
    '';

  const configuredPgliteDir =
    process.env.PGLITE_DATA_DIR?.trim() || process.env.VIETNOMAD_DATA_DIR?.trim();
  const pgliteDataDir = configuredPgliteDir
    ? configuredPgliteDir
    : isVercel
      ? '/tmp/vietnomad-pglite'
      : path.join(process.cwd(), '.data', 'vietnomad-pglite');

  const configuredUploadsDir = process.env.LOCAL_UPLOADS_DIR?.trim();
  const localUploadsDir = configuredUploadsDir
    ? configuredUploadsDir
    : isVercel
      ? '/tmp/vietnomad-uploads'
      : path.join(process.cwd(), '.data', 'uploads');

  const isProduction = process.env.NODE_ENV === 'production';
  const resolvedAppBaseUrl = resolveAppBaseUrl(isProduction, isVercel);
  const appBaseUrl = resolvedAppBaseUrl.url;
  const siteEnv = resolveSiteEnv(appBaseUrl);
  const demoAccess = resolveDemoAccess();

  const config: AppConfig = {
    brandName: 'Stayora',
    appBaseUrl,
    appBaseUrlSource: resolvedAppBaseUrl.source,
    siteEnv,
    siteIndexable: siteEnv === 'live',
    demoLoginEnabled: demoAccess.enabled,
    demoAdminLoginEnabled: demoAccess.adminEnabled,
    databaseUrl,
    pgliteDataDir,
    authSecret: '',
    authSessionsValidFrom: resolveSessionsValidFrom(),
    secureCookies: resolveSecureCookies(appBaseUrl, isVercel),
    defaultLocale: process.env.NEXT_PUBLIC_DEFAULT_LOCALE === 'vi' ? 'vi' : 'en',
    isVercel,
    // P1-09 — no invented number: an empty value hides the contact button
    // instead of sending guests to a stranger's WhatsApp.
    conciergeWhatsapp: process.env.NEXT_PUBLIC_CONCIERGE_WHATSAPP?.trim() || '',
    resendApiKey: process.env.RESEND_API_KEY?.trim() || '',
    resendFromEmail:
      process.env.RESEND_FROM_EMAIL?.trim() || 'Stayora <bookings@vietnomad.stays>',
    adminAlertWebhookUrl: process.env.ADMIN_ALERT_WEBHOOK_URL?.trim() || '',
    cronSecret: process.env.CRON_SECRET?.trim() || '',
    stripeSecretKey: process.env.STRIPE_SECRET_KEY?.trim() || '',
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() || '',
    vietqrBankBin: process.env.VIETQR_BANK_BIN?.trim() || '',
    vietqrAccountNo: process.env.VIETQR_ACCOUNT_NO?.trim() || '',
    vietqrAccountName: process.env.VIETQR_ACCOUNT_NAME?.trim() || '',
    vietqrWebhookToken: process.env.VIETQR_WEBHOOK_TOKEN?.trim() || '',
    supabaseUrl:
      (process.env.SUPABASE_URL?.trim() || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '').replace(/\/+$/, ''),
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
    supabaseStorageBucket:
      process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'stay-photos',
    localUploadsDir,
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
    appleClientId: process.env.APPLE_CLIENT_ID?.trim() || '',
    appleClientSecret: process.env.APPLE_CLIENT_SECRET?.trim() || '',
    appleKeyId: process.env.APPLE_KEY_ID?.trim() || '',
    appleTeamId: process.env.APPLE_TEAM_ID?.trim() || '',
    applePrivateKey: process.env.APPLE_PRIVATE_KEY?.trim() || '',
    adminMfaRequired: resolveAdminMfaRequired(isProduction),
    listingCompletenessRequired: resolveListingCompletenessRequired(isProduction),
  };

  // Resolved on first use, not on import: `next build` prerenders pages in
  // production mode, and the build machine must not need the runtime secret.
  // Any code that actually signs or verifies a session still fails closed.
  Object.defineProperty(config, 'authSecret', {
    enumerable: true,
    configurable: true,
    get: () => resolveAuthSecret(isProduction),
  });

  return config;
}

/**
 * Boot-time guard for deployment probes: touch the secret so a production
 * instance without a strong AUTH_SECRET fails its health check instead of
 * serving traffic it cannot secure.
 */
export function assertAuthSecretReady(): void {
  getConfig().authSecret;
}

export function resolveMigrationsDir(): string {
  const candidates = [
    path.join(/*turbopackIgnore: true*/ process.cwd(), 'supabase', 'migrations'),
    path.join(/*turbopackIgnore: true*/ __dirname, '..', '..', '..', 'supabase', 'migrations'),
  ];
  for (const dir of candidates) {
    if (existsSync(/*turbopackIgnore: true*/ dir)) return dir;
  }
  return candidates[0];
}

const dbBootstrapContext = new AsyncLocalStorage<boolean>();

export function runWithDbBootstrap<T>(fn: () => Promise<T>): Promise<T> {
  return dbBootstrapContext.run(true, fn);
}

export function isInDbBootstrap(): boolean {
  return dbBootstrapContext.getStore() === true;
}
