import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { clampPlatformMinNights, POLICY_MIN_NIGHTS } from '@/lib/business-rules';
import { dbQuery, dbTransaction, type DbClient, toNum } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { logAdminAudit, type AdminActorContext } from './admin-rbac';
import { safeRevalidateAll } from '@/lib/revalidate-safe';

export interface PlatformFeeConfig {
  serviceFeeRate: number;
  hostCommissionRate: number;
  vatDiscountRate: number;
  premiumRewardRate: number;
  defaultMinNights: number;
  fxRates: Record<string, number>;
}

export const DEFAULT_PLATFORM_CONFIG: PlatformFeeConfig = {
  serviceFeeRate: 0.12,
  hostCommissionRate: 0,
  vatDiscountRate: 0.05,
  premiumRewardRate: 0.04,
  defaultMinNights: POLICY_MIN_NIGHTS,
  fxRates: {
    VND: 1,
    USD: 25400,
    EUR: 27400,
    GBP: 32000,
    SGD: 18900,
    AUD: 16500,
  },
};

// ---------------------------------------------------------------------------
// Local Discovery ranking config (spec §7): central, adjustable, never
// hardcoded inside components. Stored in platform_settings.key =
// 'local_discovery' as { radiiMeters: { category: meters } }; missing keys
// fall back to DEFAULT_LOCAL_DISCOVERY_RADII.
// ---------------------------------------------------------------------------

export interface LocalDiscoveryConfig {
  radiiMeters: Record<string, number>;
}

export const DEFAULT_LOCAL_DISCOVERY_RADII: Record<string, number> = {
  essential: 500,
  cafe: 1000,
  restaurant: 2000,
  coworking: 3000,
  gym_yoga: 3000,
  transport: 2000,
  shopping: 5000,
  entertainment: 5000,
  event_venue: 5000,
  attraction: 30000,
  experience: 30000,
};

export async function getLocalDiscoveryConfig(): Promise<LocalDiscoveryConfig> {
  try {
    const res = await dbQuery<{ value_json: unknown }>(
      `SELECT value_json FROM platform_settings WHERE key = $1`,
      ['local_discovery']
    );
    const raw = res.rows[0]?.value_json;
    const container =
      raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>)
        ? (raw as { value: unknown }).value
        : raw;
    if (container && typeof container === 'object') {
      const radii = (container as { radiiMeters?: unknown }).radiiMeters;
      if (radii && typeof radii === 'object') {
        const merged: Record<string, number> = { ...DEFAULT_LOCAL_DISCOVERY_RADII };
        for (const [k, v] of Object.entries(radii as Record<string, unknown>)) {
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) merged[k] = n;
        }
        return { radiiMeters: merged };
      }
    }
  } catch {
    // fall through to defaults — ranking must never fail on config lookup
  }
  return { radiiMeters: { ...DEFAULT_LOCAL_DISCOVERY_RADII } };
}

// ---------------------------------------------------------------------------
// Event taxonomy (Community spec §3): categories + organizing languages live
// in platform_settings.key = 'event_taxonomy'; UI reads this accessor only —
// lists are never hardcoded inside components. Defaults mirror migration0015.
// ---------------------------------------------------------------------------

export interface EventTaxonomyEntry {
  slug: string;
  nameEn: string;
  nameVi: string;
}

export interface EventTaxonomy {
  categories: EventTaxonomyEntry[];
  languages: EventTaxonomyEntry[];
}

export const DEFAULT_EVENT_TAXONOMY: EventTaxonomy = {
  categories: [
    { slug: 'social', nameEn: 'Social & Networking', nameVi: 'Giao lưu và kết nối' },
    { slug: 'business', nameEn: 'Business', nameVi: 'Kinh doanh' },
    { slug: 'technology', nameEn: 'Technology', nameVi: 'Công nghệ' },
    { slug: 'food', nameEn: 'Food & Drink', nameVi: 'Ẩm thực' },
    { slug: 'sports', nameEn: 'Sports', nameVi: 'Thể thao' },
    { slug: 'wellness', nameEn: 'Wellness', nameVi: 'Sức khỏe' },
    { slug: 'culture', nameEn: 'Culture', nameVi: 'Văn hóa' },
    { slug: 'language', nameEn: 'Language Exchange', nameVi: 'Giao lưu ngôn ngữ' },
    { slug: 'outdoors', nameEn: 'Outdoors', nameVi: 'Hoạt động ngoài trời' },
    { slug: 'workshop', nameEn: 'Workshop', nameVi: 'Workshop' },
  ],
  languages: [
    { slug: 'en', nameEn: 'English', nameVi: 'Tiếng Anh' },
    { slug: 'vi', nameEn: 'Vietnamese', nameVi: 'Tiếng Việt' },
    { slug: 'mixed', nameEn: 'Mixed', nameVi: 'Đa ngôn ngữ' },
  ],
};

function parseTaxonomy(raw: unknown): EventTaxonomy | null {
  if (!raw || typeof raw !== 'object') return null;
  const container =
    'value' in (raw as Record<string, unknown>)
      ? (raw as { value: unknown }).value
      : raw;
  if (!container || typeof container !== 'object') return null;
  const c = container as { categories?: unknown; languages?: unknown };
  const parseList = (v: unknown): EventTaxonomyEntry[] | null => {
    if (!Array.isArray(v)) return null;
    const out: EventTaxonomyEntry[] = [];
    for (const item of v) {
      if (!item || typeof item !== 'object') return null;
      const i = item as Record<string, unknown>;
      if (typeof i.slug !== 'string' || typeof i.nameEn !== 'string' || typeof i.nameVi !== 'string') {
        return null;
      }
      out.push({ slug: i.slug, nameEn: i.nameEn, nameVi: i.nameVi });
    }
    return out.length > 0 ? out : null;
  };
  const categories = parseList(c.categories);
  const languages = parseList(c.languages);
  if (!categories && !languages) return null;
  return {
    categories: categories ?? DEFAULT_EVENT_TAXONOMY.categories,
    languages: languages ?? DEFAULT_EVENT_TAXONOMY.languages,
  };
}

export async function getEventTaxonomy(): Promise<EventTaxonomy> {
  try {
    const res = await dbQuery<{ value_json: unknown }>(
      `SELECT value_json FROM platform_settings WHERE key = $1`,
      ['event_taxonomy']
    );
    const parsed = parseTaxonomy(res.rows[0]?.value_json);
    if (parsed) return parsed;
  } catch {
    // fall through to defaults — filters must never fail on config lookup
  }
  return {
    categories: [...DEFAULT_EVENT_TAXONOMY.categories],
    languages: [...DEFAULT_EVENT_TAXONOMY.languages],
  };
}

export async function getPlatformFeeConfig(tx?: DbClient): Promise<PlatformFeeConfig> {
  try {
    const exec = tx
      ? <T extends Record<string, unknown>>(s: string, p?: unknown[]) => tx.query<T>(s, p)
      : <T extends Record<string, unknown>>(s: string, p?: unknown[]) => dbQuery<T>(s, p);

    const res = await exec<{ key: string; value_json: unknown }>(
      `SELECT key, value_json FROM platform_settings`
    );
    if (res.rows.length === 0) return DEFAULT_PLATFORM_CONFIG;

    const map = new Map<string, unknown>();
    for (const r of res.rows) map.set(r.key, r.value_json);

    const numVal = (k: string, fallback: number) => {
      const raw = map.get(k);
      if (raw && typeof raw === 'object' && 'value' in raw) {
        return toNum((raw as { value: unknown }).value, fallback);
      }
      if (typeof raw === 'number' || typeof raw === 'string') {
        return toNum(raw, fallback);
      }
      return fallback;
    };

    const fxRaw = map.get('fx_rates');
    const fxRates =
      fxRaw && typeof fxRaw === 'object' && !Array.isArray(fxRaw)
        ? { ...DEFAULT_PLATFORM_CONFIG.fxRates, ...(fxRaw as Record<string, number>) }
        : DEFAULT_PLATFORM_CONFIG.fxRates;

    return {
      serviceFeeRate: numVal('service_fee_rate', DEFAULT_PLATFORM_CONFIG.serviceFeeRate),
      hostCommissionRate: numVal(
        'host_commission_rate',
        DEFAULT_PLATFORM_CONFIG.hostCommissionRate
      ),
      vatDiscountRate: numVal('vat_discount_rate', DEFAULT_PLATFORM_CONFIG.vatDiscountRate),
      premiumRewardRate: numVal('premium_reward_rate', DEFAULT_PLATFORM_CONFIG.premiumRewardRate),
      defaultMinNights: clampPlatformMinNights(
        numVal('default_min_nights', DEFAULT_PLATFORM_CONFIG.defaultMinNights)
      ),
      fxRates,
    };
  } catch {
    return DEFAULT_PLATFORM_CONFIG;
  }
}

export async function updatePlatformFeeConfig(
  actorOrCtx: SessionUser | AdminActorContext,
  input: Partial<PlatformFeeConfig> & { reason?: string }
): Promise<PlatformFeeConfig> {
  const actor = 'user' in actorOrCtx ? actorOrCtx.user : actorOrCtx;
  return dbTransaction(async (tx) => {
    const before = await getPlatformFeeConfig(tx);

    const pairs: Array<[string, unknown]> = [];
    if (typeof input.serviceFeeRate === 'number') {
      if (input.serviceFeeRate < 0 || input.serviceFeeRate > 0.5) {
        throw new AppError('VALIDATION_ERROR', 'Service fee rate must be between 0% and 50%.');
      }
      pairs.push(['service_fee_rate', { value: input.serviceFeeRate }]);
    }
    if (typeof input.hostCommissionRate === 'number') {
      if (input.hostCommissionRate < 0 || input.hostCommissionRate > 0.4) {
        throw new AppError('VALIDATION_ERROR', 'Host commission rate must be between 0% and 40%.');
      }
      pairs.push(['host_commission_rate', { value: input.hostCommissionRate }]);
    }
    if (typeof input.vatDiscountRate === 'number') {
      pairs.push(['vat_discount_rate', { value: input.vatDiscountRate }]);
    }
    if (typeof input.premiumRewardRate === 'number') {
      pairs.push(['premium_reward_rate', { value: input.premiumRewardRate }]);
    }
    if (typeof input.defaultMinNights === 'number') {
      pairs.push(['default_min_nights', { value: clampPlatformMinNights(input.defaultMinNights) }]);
    }
    if (input.fxRates && typeof input.fxRates === 'object') {
      const mergedFx = { ...before.fxRates, ...input.fxRates };
      pairs.push(['fx_rates', mergedFx]);
      for (const [currencyCode, rate] of Object.entries(input.fxRates)) {
        if (typeof rate === 'number' && rate > 0 && currencyCode !== 'VND') {
          await tx.query(
            `INSERT INTO fx_rate_history (id, currency_code, rate_to_vnd, source, created_by)
             VALUES ($1, $2, $3, 'admin_settings', $4)`,
            [crypto.randomUUID(), currencyCode.toUpperCase(), rate, actor.id]
          );
        }
      }
    }

    for (const [key, val] of pairs) {
      await tx.query(
        `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
         VALUES ($1, $2::jsonb, $3, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [key, JSON.stringify(val), actor.id]
      );
    }

    const after = await getPlatformFeeConfig(tx);

    await logAdminAudit(
      {
        actor,
        module: 'system_settings',
        action: 'update_platform_settings',
        entityType: 'platform_settings',
        entityId: 'global',
        before,
        after,
        reason: input.reason || 'Updated system fee or FX configuration',
      },
      tx
    );

    safeRevalidateAll(['/', '/stays', '/deals', '/membership']);
    return after;
  });
}

export async function listPlatformSettingsSnapshot() {
  const [config, fxRes] = await Promise.all([
    getPlatformFeeConfig(),
    dbQuery<{
      id: string;
      currency_code: string;
      rate_to_vnd: string | number;
      source: string;
      effective_from: string;
    }>(`SELECT id, currency_code, rate_to_vnd, source, effective_from FROM fx_rate_history ORDER BY effective_from DESC LIMIT 30`),
  ]);

  return {
    config,
    fxHistory: fxRes.rows.map((h) => ({
      id: String(h.id),
      currencyCode: String(h.currency_code),
      rateToVnd: toNum(h.rate_to_vnd),
      source: String(h.source),
      effectiveFrom: new Date(String(h.effective_from)).toISOString(),
    })),
  };
}

export async function updatePlatformSetting(
  actorOrCtx: SessionUser | AdminActorContext,
  key: string,
  value: unknown,
  reason = ''
): Promise<PlatformFeeConfig> {
  const numVal = (v: unknown): number => {
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && 'value' in v) return Number((v as { value: unknown }).value);
    return Number(v);
  };

  if (key === 'service_fee_rate') {
    return updatePlatformFeeConfig(actorOrCtx, { serviceFeeRate: numVal(value), reason });
  }
  if (key === 'host_commission_rate') {
    return updatePlatformFeeConfig(actorOrCtx, { hostCommissionRate: numVal(value), reason });
  }
  if (key === 'vat_discount_rate') {
    return updatePlatformFeeConfig(actorOrCtx, { vatDiscountRate: numVal(value), reason });
  }
  if (key === 'premium_reward_rate') {
    return updatePlatformFeeConfig(actorOrCtx, { premiumRewardRate: numVal(value), reason });
  }
  if (key === 'default_min_nights') {
    return updatePlatformFeeConfig(actorOrCtx, { defaultMinNights: numVal(value), reason });
  }
  if (key === 'fx_rates' && value && typeof value === 'object') {
    return updatePlatformFeeConfig(actorOrCtx, {
      fxRates: value as Record<string, number>,
      reason,
    });
  }
  throw new AppError('VALIDATION_ERROR', `Unsupported setting key: ${key}`);
}

// ---------------------------------------------------------------------------
// Promotion config (owner reviews 2026-12-06). Whether promotion sales are
// open, and the commercial terms of each advertising placement: periods,
// prices, slots, city scope and rotation. Terms live here, in
// platform_settings key 'promotion', never in the storefront or the host
// console. A missing or legacy row normalises to the terms already in force,
// so an upgrade changes no price.
// ---------------------------------------------------------------------------

/** Placements the codebase really ranks today (see modules/sponsorships.ts). */
export type PlacementKey = 'homepage' | 'search' | 'destination';

export const PLACEMENT_KEYS: PlacementKey[] = ['homepage', 'search', 'destination'];

export interface PromotionPackage {
  days: number;
  priceVnd: number;
}

export interface PromotionPlacementConfig {
  key: PlacementKey;
  enabled: boolean;
  /** How many campaigns may run on this placement at the same time. */
  slots: number;
  /**
   * How many of those slots ONE host may hold at the same time, so a single
   * host cannot buy the whole placement while others are turned away. The
   * number is the admin's to set; raising it is how the admin deliberately
   * allows one host to hold more. A limit of 0 closes the placement to
   * self-serve purchase, which is what an admin does while granting by hand.
   */
  maxPerHost: number;
  /** How often the order of concurrent campaigns on this placement rotates. */
  rotation: 'daily' | 'hourly';
  /** Destination slugs the placement is sold and shown in; empty = every city. */
  cityScope: string[];
  packages: PromotionPackage[];
}

export interface PromotionConfig {
  enabled: boolean;
  /** Ceiling for campaigns running across all placements at once. */
  maxConcurrentCampaigns: number;
  placements: PromotionPlacementConfig[];
}

export const DEFAULT_PROMOTION_PACKAGES: PromotionPackage[] = [
  { days: 7, priceVnd: 990_000 },
  { days: 14, priceVnd: 1_790_000 },
  { days: 30, priceVnd: 2_990_000 },
];

export const DEFAULT_PROMOTION_CONFIG: PromotionConfig = {
  enabled: true,
  maxConcurrentCampaigns: 4,
  placements: PLACEMENT_KEYS.map((key) => ({
    key,
    enabled: true,
    slots: 2,
    // Two slots, one per host by default: the placement stays a shared surface.
    maxPerHost: 1,
    rotation: 'daily' as const,
    cityScope: [],
    packages: DEFAULT_PROMOTION_PACKAGES,
  })),
};

function toPackages(raw: unknown): PromotionPackage[] {
  if (!Array.isArray(raw)) return DEFAULT_PROMOTION_PACKAGES;
  const packages = raw
    .filter(
      (pkg): pkg is PromotionPackage =>
        !!pkg &&
        Number.isFinite(Number((pkg as PromotionPackage).days)) &&
        Number((pkg as PromotionPackage).days) > 0 &&
        Number.isFinite(Number((pkg as PromotionPackage).priceVnd)) &&
        Number((pkg as PromotionPackage).priceVnd) >= 0
    )
    .map((pkg) => ({ days: Number(pkg.days), priceVnd: Number(pkg.priceVnd) }));
  return packages.length > 0 ? packages : DEFAULT_PROMOTION_PACKAGES;
}

/** Accepts the per-placement shape and the legacy flat {enabled, packages}. */
export function normalisePromotionConfig(raw: unknown): PromotionConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_PROMOTION_CONFIG;
  const value = raw as Record<string, unknown>;
  const legacyPackages = toPackages(value.packages);
  const rawPlacements = Array.isArray(value.placements) ? value.placements : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of rawPlacements) {
    if (item && typeof item === 'object' && typeof (item as { key?: unknown }).key === 'string') {
      byKey.set(String((item as { key: string }).key), item as Record<string, unknown>);
    }
  }
  const placements: PromotionPlacementConfig[] = PLACEMENT_KEYS.map((key) => {
    const fallback = DEFAULT_PROMOTION_CONFIG.placements.find((p) => p.key === key)!;
    const item = byKey.get(key);
    if (!item) {
      return { ...fallback, packages: legacyPackages };
    }
    const cityScope = Array.isArray(item.cityScope)
      ? item.cityScope.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : [];
    return {
      key,
      enabled: item.enabled === undefined ? true : Boolean(item.enabled),
      // 0 is a value the admin can really set, and it means the placement is
      // closed to sales: rewriting it to the default would keep selling a
      // surface the platform decided to retire, and would strand the campaigns
      // already running on it without saying so. Only an unreadable number
      // falls back to the default.
      slots:
        Number.isFinite(Number(item.slots)) && Number(item.slots) >= 0
          ? Math.min(Math.floor(Number(item.slots)), 100)
          : fallback.slots,
      // A stored row from before this field existed normalises to the default,
      // so upgrading the config never silently opens a placement to one host.
      maxPerHost:
        Number.isFinite(Number(item.maxPerHost)) && Number(item.maxPerHost) >= 0
          ? Math.min(Math.floor(Number(item.maxPerHost)), 100)
          : fallback.maxPerHost,
      rotation: item.rotation === 'hourly' ? 'hourly' : 'daily',
      cityScope,
      packages: toPackages(item.packages ?? value.packages),
    };
  });
  return {
    enabled: value.enabled === undefined ? true : Boolean(value.enabled),
    maxConcurrentCampaigns:
      Number.isFinite(Number(value.maxConcurrentCampaigns)) && Number(value.maxConcurrentCampaigns) > 0
        ? Math.floor(Number(value.maxConcurrentCampaigns))
        : DEFAULT_PROMOTION_CONFIG.maxConcurrentCampaigns,
    placements,
  };
}

export async function getPromotionConfig(): Promise<PromotionConfig> {
  try {
    const res = await dbQuery<{ value_json: unknown }>(
      `SELECT value_json FROM platform_settings WHERE key = 'promotion'`
    );
    return normalisePromotionConfig(res.rows[0]?.value_json ?? null);
  } catch {
    return DEFAULT_PROMOTION_CONFIG;
  }
}

export function getPlacementConfig(
  config: PromotionConfig,
  key: PlacementKey
): PromotionPlacementConfig | null {
  return config.placements.find((p) => p.key === key) ?? null;
}

export async function updatePromotionConfig(
  actorOrCtx: SessionUser | AdminActorContext,
  next: PromotionConfig,
  reason = ''
): Promise<PromotionConfig> {
  const actor = 'user' in actorOrCtx ? actorOrCtx.user : actorOrCtx;
  const stored = normalisePromotionConfig(next);
  await dbTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO platform_settings (key, value_json, updated_by)
       VALUES ('promotion', $1::jsonb, $2)
       ON CONFLICT (key) DO UPDATE
         SET value_json = EXCLUDED.value_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
      [JSON.stringify(stored), actor.id]
    );
    await logAdminAudit(
      {
        actor,
        module: 'system_settings',
        action: 'update_promotion_config',
        entityType: 'platform_setting',
        entityId: 'promotion',
        after: stored,
        reason,
      },
      tx
    );
  });
  void safeRevalidateAll();
  return stored;
}

export async function getAutomationRules() {
  const res = await dbQuery<{
    id: string;
    rule_key: string;
    name: string;
    trigger_event: string;
    action_type: string;
    action_config: unknown;
    is_active: boolean;
  }>('SELECT * FROM automation_rules ORDER BY created_at ASC');
  return res.rows.map((r) => ({
    id: String(r.id),
    ruleKey: String(r.rule_key),
    name: String(r.name),
    triggerEvent: String(r.trigger_event),
    actionType: String(r.action_type),
    actionConfig: r.action_config,
    isActive: Boolean(r.is_active),
  }));
}

export const listAutomationRules = getAutomationRules;

export async function toggleAutomationRule(
  actorOrCtx: SessionUser | AdminActorContext,
  ruleId: string,
  isActive: boolean
) {
  const actor = 'user' in actorOrCtx ? actorOrCtx.user : actorOrCtx;
  await dbTransaction(async (tx) => {
    const res = await tx.query<{ rule_key: string; is_active: boolean }>(
      'UPDATE automation_rules SET is_active = $1 WHERE id = $2 RETURNING rule_key, is_active',
      [isActive, ruleId]
    );
    if (!res.rows[0]) throw new AppError('NOT_FOUND', 'Automation rule not found.');
    await logAdminAudit(
      {
        actor,
        module: 'system_settings',
        action: 'toggle_automation_rule',
        entityType: 'automation_rule',
        entityId: ruleId,
        after: { ruleKey: res.rows[0].rule_key, isActive },
      },
      tx
    );
  });
  return { ok: true };
}
