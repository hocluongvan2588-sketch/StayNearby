import { NextRequest } from 'next/server';
import { z } from 'zod';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { requireAdminPermission, type AdminActorContext } from '@/modules/admin-rbac';
import {
  assignAdminOpsItem,
  getAdminOperationsData,
  getAdminOpsItem,
  getAdminOpsTimeline,
  noteAdminOpsItem,
  resolveAdminOpsItem,
  retryAdminOpsNotification,
  cancelAdminOpsExtension,
  runAdminOpsIntervention,
  type AdminOpsCategory,
  type AdminOpsFilters,
} from '@/modules/admin-ops';

const CATEGORIES: AdminOpsCategory[] = [
  'checkin_blocked',
  'host_unresponsive',
  'stay_overdue',
  'dispute',
  'support_sla',
  'service_issue',
  'payment_issue',
  'notification_failed',
  'extension_issue',
  'stay_verification',
];

function parseFilters(req: NextRequest): AdminOpsFilters {
  const sp = req.nextUrl.searchParams;
  const category = sp.get('category');
  const severity = sp.get('severity');
  return {
    category:
      category && CATEGORIES.includes(category as AdminOpsCategory)
        ? (category as AdminOpsCategory)
        : 'all',
    severity:
      severity === 'urgent' || severity === 'high' || severity === 'medium' ? severity : 'all',
    owner: sp.get('owner') ?? 'all',
    overdueOnly: sp.get('overdue') === '1',
    q: sp.get('q') ?? '',
    limit: Number(sp.get('limit') ?? 60) || 60,
  };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdminPermission('overview', 'view');
    const itemId = req.nextUrl.searchParams.get('item');
    if (itemId) {
      const item = await getAdminOpsItem(actor, itemId);
      const timeline = await getAdminOpsTimeline(item.id, item.bookingId, item.ticketId);
      return okJson({ item: { ...item }, timeline });
    }
    const data = await getAdminOperationsData(actor, parseFilters(req));
    return okJson({ ...data });
  } catch (err) {
    return errJson(err);
  }
}

const idSchema = z.string().min(3).max(200);

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign'),
    itemId: idSchema,
    staffId: z.string().uuid().nullable(),
    dueAt: z.string().datetime().nullable().optional(),
    note: z.string().max(1000).optional(),
  }),
  z.object({
    action: z.literal('note'),
    itemId: idSchema,
    body: z.string().min(3).max(2000),
    isInternal: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('resolve'),
    itemId: idSchema,
    summary: z.string().min(4).max(1500),
  }),
  z.object({
    action: z.enum(['confirm_checkout', 'report_no_show']),
    itemId: idSchema,
    note: z.string().max(1000).optional(),
  }),
  z.object({
    action: z.literal('retry_notification'),
    itemId: idSchema,
  }),
  z.object({
    action: z.literal('cancel_extension'),
    itemId: idSchema,
    reason: z.string().min(4).max(300),
  }),
]);

/** Permission per intervention, so a role only acts inside its mandate. */
async function actorForAction(action: string): Promise<AdminActorContext> {
  switch (action) {
    case 'assign':
      return requireAdminPermission('tasks', 'assign');
    case 'note':
      return requireAdminPermission('tasks', 'edit');
    case 'resolve':
      return requireAdminPermission('support', 'view');
    case 'confirm_checkout':
    case 'report_no_show':
      return requireAdminPermission('bookings', 'edit');
    case 'retry_notification':
      return requireAdminPermission('notifications', 'edit');
    case 'cancel_extension':
      return requireAdminPermission('bookings', 'edit');
    default:
      throw new AppError('VALIDATION_ERROR', 'Unknown operation action.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = postSchema.safeParse(await req.json());
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid operation payload.');
    }
    const payload = parsed.data;
    const actor = await actorForAction(payload.action);

    switch (payload.action) {
      case 'assign': {
        const out = await assignAdminOpsItem(actor, {
          itemId: payload.itemId,
          staffId: payload.staffId,
          dueAt: payload.dueAt ?? null,
          note: payload.note,
        });
        return okJson({ ...out });
      }
      case 'note': {
        const out = await noteAdminOpsItem(actor, {
          itemId: payload.itemId,
          body: payload.body,
          isInternal: payload.isInternal,
        });
        return okJson({ ...out });
      }
      case 'resolve': {
        const out = await resolveAdminOpsItem(actor, {
          itemId: payload.itemId,
          summary: payload.summary,
        });
        return okJson({ ...out });
      }
      case 'confirm_checkout':
      case 'report_no_show': {
        const out = await runAdminOpsIntervention(actor, {
          itemId: payload.itemId,
          action: payload.action,
          note: payload.note,
        });
        return okJson({ ...out });
      }
      case 'retry_notification': {
        const out = await retryAdminOpsNotification(actor, payload.itemId);
        return okJson({ ...out });
      }
      case 'cancel_extension': {
        const out = await cancelAdminOpsExtension(actor, payload.itemId, payload.reason);
        return okJson({ ...out });
      }
      default:
        throw new AppError('VALIDATION_ERROR', 'Unknown operation action.');
    }
  } catch (err) {
    return errJson(err);
  }
}
