import { z } from 'zod';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { requireAdminPermission } from '@/modules/admin-rbac';
import {
  PLACEMENT_KEYS,
  getPromotionConfig,
  updatePromotionConfig,
} from '@/modules/platform-settings';
import {
  REPORT_RANGES,
  advertisingByPlacement,
  type PlacementAdvertising,
  type ReportRange,
} from '@/modules/ad-events';
import { listOpenDeliveryAlerts } from '@/modules/promotion-integrity';
import {
  campaignMetrics,
  getPromotionCap,
  grantSponsorship,
  listAllCampaigns,
  listPlacementCities,
  listPromotableStays,
} from '@/modules/sponsorships';

const placementEnum = z.enum(PLACEMENT_KEYS as [string, ...string[]]);

const grantSchema = z.object({
  stayId: z.string().uuid(),
  placement: placementEnum,
  days: z.number().int().positive(),
  scheduledStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

const configSchema = z.object({
  enabled: z.boolean(),
  maxConcurrentCampaigns: z.number().int().min(0).max(100),
  placements: z
    .array(
      z.object({
        key: placementEnum,
        enabled: z.boolean(),
        slots: z.number().int().min(0).max(100),
        // How many of those slots one host may hold. The admin sets it, and it
        // is the only way one host ever holds more than the default of one.
        maxPerHost: z.number().int().min(0).max(100),
        rotation: z.enum(['daily', 'hourly']),
        cityScope: z.array(z.string().min(1).max(80)),
        packages: z
          .array(
            z.object({ days: z.number().int().positive(), priceVnd: z.number().int().min(0) })
          )
          .min(1),
      })
    )
    .min(1),
});

/** Commercial control room for the promotion line. */
export async function GET() {
  try {
    await requireAdminPermission('campaigns', 'view');
    const [config, campaigns, stays, cap, cities, deliveryAlerts] = await Promise.all([
      getPromotionConfig(),
      listAllCampaigns(),
      listPromotableStays(),
      getPromotionCap(),
      listPlacementCities(),
      // Campaigns that are paid for and running but cannot be shown right now.
      listOpenDeliveryAlerts(),
    ]);
    const withMetrics = await Promise.all(
      campaigns.map(async (campaign) => ({ campaign, metrics: await campaignMetrics(campaign.id) }))
    );
    const advertising = {} as Record<ReportRange, PlacementAdvertising[]>;
    await Promise.all(
      REPORT_RANGES.map(async (range) => {
        advertising[range] = await advertisingByPlacement({ range });
      })
    );
    return okJson({
      config,
      campaigns: withMetrics,
      stays,
      cap,
      cities,
      advertising,
      deliveryAlerts,
    });
  } catch (err) {
    return errJson(err);
  }
}

/** Grant a free campaign. It costs nothing and runs from its start. */
export async function POST(req: Request) {
  try {
    const actor = await requireAdminPermission('campaigns', 'create');
    const raw = await req.json().catch(() => ({}));
    const parsed = grantSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Choose a stay, an advertising placement and a period to grant.'
      );
    }
    const granted = await grantSponsorship(actor.user, {
      stayId: parsed.data.stayId,
      placement: parsed.data.placement as (typeof PLACEMENT_KEYS)[number],
      days: parsed.data.days,
      scheduledStart: parsed.data.scheduledStart ?? null,
    });
    return okJson({ sponsorship: granted }, 201);
  } catch (err) {
    return errJson(err);
  }
}

/** Placement terms: on/off, periods, prices, slots, city scope, rotation. */
export async function PUT(req: Request) {
  try {
    const actor = await requireAdminPermission('campaigns', 'edit');
    const raw = await req.json().catch(() => ({}));
    const parsed = configSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Each placement needs a slot count, a rotation and at least one package with a positive period.'
      );
    }
    const next = await updatePromotionConfig(
      actor,
      {
        enabled: parsed.data.enabled,
        maxConcurrentCampaigns: parsed.data.maxConcurrentCampaigns,
        placements: parsed.data.placements.map((p) => ({
          ...p,
          key: p.key as (typeof PLACEMENT_KEYS)[number],
        })),
      },
      'Promotion placement config updated'
    );
    return okJson({ config: next });
  } catch (err) {
    return errJson(err);
  }
}
