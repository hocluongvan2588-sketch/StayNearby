import { dbQuery } from '@/lib/db';
import { errJson, okJson } from '@/lib/http';
import { logAdminAudit, requireAdminPermission } from '@/modules/admin-rbac';
import { dispatchBookingNotification } from '@/modules/notification-outbox';

/**
 * Admin retry for a failed journey/action notification.
 * Only failed rows can be re-queued; the attempt counter is reset so the
 * outbox backoff logic takes over again.
 */
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAdminPermission('notifications', 'edit');
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return okJson({ ok: false, error: { message: 'Invalid notification id.' } }, 400);
    }

    const before = await dbQuery<{ status: string; kind: string | null; attempts: number }>(
      'SELECT status, kind, attempts FROM booking_notifications WHERE id = $1',
      [id],
    );
    const row = before.rows[0];
    if (!row) return okJson({ ok: false, error: { message: 'Notification not found.' } }, 404);
    if (row.status !== 'failed' && row.status !== 'expired') {
      return okJson(
        { ok: false, error: { message: 'Only failed or expired notifications can be retried.' } },
        409,
      );
    }

    await dbQuery(
      `UPDATE booking_notifications
       SET status = 'pending', attempts = 0, scheduled_for = NOW(), last_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [id],
    );
    const outcome = await dispatchBookingNotification(id);

    await logAdminAudit({
      actor,
      module: 'notifications',
      action: 'retry_delivery',
      entityType: 'booking_notification',
      entityId: id,
      before: { status: row.status, attempts: row.attempts },
      after: { status: outcome, kind: row.kind },
      reason: 'Manual retry from the notifications workspace.',
    });

    return okJson({ ok: true, outcome });
  } catch (err) {
    return errJson(err);
  }
}
