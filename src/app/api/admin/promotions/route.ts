import { z } from 'zod';
import { AppError } from '@/lib/errors';
import { requireAdminPermission } from '@/modules/admin-rbac';
import { errJson, okJson } from '@/lib/http';
import { getPromotionConfig, updatePromotionConfig } from '@/modules/platform-settings';
import {
  campaignMetrics,
  getPromotionCap,
  grantSponsorship,
  listAllCampaigns,
  listPromotableStays,
} from '@/modules/sponsorships';

const grantSchema = z.object({
  stayId: z.string().uuid(),
  days: z.number().int().positive(),
});

const configSchema = z.object({
  enabled: z.boolean(),
  packages: z.array(
    z.object({ days: z.number().int().positive(), priceVnd: z.number().int().min(0) })
  ).min(1),
});

/** Commercial control room for the promotion line. */
export async function GET() {
  try {
    await requireAdminPermission('campaigns', 'view');
    const [config, campaigns, stays, cap] = await Promise.all([
      getPromotionConfig(),
      listAllCampaigns(),
      listPromotableStays(),
      getPromotionCap(),
    ]);
    const withMetrics = await Promise.all(
      campaigns.map(async (c) => ({ campaign: c, metrics: await campaignMetrics(c.id) }))
    );
    return okJson({ config, campaigns: withMetrics, stays, cap });
  } catch (err) {
    return errJson(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireAdminPermission('campaigns', 'create');
    const raw = await req.json().catch(() => ({}));
    const parsed = grantSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Choose a stay and a package to grant.');
    }
    const granted = await grantSponsorship(actor.user, parsed.data.stayId, parsed.data.days);
    return okJson({ sponsorship: granted }, 201);
  } catch (err) {
    return errJson(err);
  }
}

export async function PUT(req: Request) {
  try {
    const actor = await requireAdminPermission('campaigns', 'edit');
    const raw = await req.json().catch(() => ({}));
    const parsed = configSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Packages need a positive day count and a price of 0 or more.');
    }
    const next = await updatePromotionConfig(actor, parsed.data, 'Promotion config updated');
    return okJson({ config: next });
  } catch (err) {
    return errJson(err);
  }
}
