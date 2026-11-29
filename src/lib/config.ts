import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  brandName: string;
  appBaseUrl: string;
  databaseUrl: string;
  pgliteDataDir: string;
  authSecret: string;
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
 * Public base URL — P9B P1-10.
 *
 * Production has no localhost fallback: a missing/wrong value would emit
 * `http://localhost:3000` in the sitemap and send Stripe redirects to a machine
 * that does not exist. `next build` is exempt because it prerenders in
 * production mode on a machine that legitimately has no public URL.
 */
function resolveAppBaseUrl(isProduction: boolean): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
  if (!configured) {
    if (isProduction && !isBuildPhase) {
      throw new Error(
        'NEXT_PUBLIC_APP_URL is required in production (e.g. https://vietnomad.com). Refusing to serve pages with localhost links.',
      );
    }
    return 'http://localhost:3000';
  }
  if (isProduction && !isBuildPhase && !/^https:\/\//i.test(configured)) {
    throw new Error(
      `NEXT_PUBLIC_APP_URL must be an https URL in production (got "${configured.slice(0, 60)}").`,
    );
  }
  return configured.replace(/\/+$/, '');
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
  const appBaseUrl = resolveAppBaseUrl(isProduction);

  const config: AppConfig = {
    brandName: 'VietNomad Stays',
    appBaseUrl,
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
      process.env.RESEND_FROM_EMAIL?.trim() || 'VietNomad Stays <bookings@vietnomad.stays>',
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
