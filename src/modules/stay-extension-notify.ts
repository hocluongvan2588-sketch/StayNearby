/**
 * Stay Extension — notification queueing (P5B).
 *
 * Every extension milestone queues one row in the existing `booking_notifications`
 * outbox (P2/P3) with a `dedupe_key` per extension + milestone, so retries from
 * the UI or a duplicate webhook never spam either side. Emails are sent after the
 * business transaction commits, never inside it.
 */

import type { DbClient } from '@/lib/db';
import { queueBookingNotificationTx } from '@/modules/notification-outbox';

export type ExtensionNotificationKind =
  | 'extension_requested_host'
  | 'extension_approved_guest'
  | 'extension_rejected_guest'
  | 'extension_expired_guest'
  | 'extension_expired_host'
  | 'extension_cancelled_host'
  | 'extension_cancelled_guest'
  | 'extension_confirmed_guest'
  | 'extension_confirmed_host'
  | 'extension_refund_required_guest';

export interface ExtensionEmailContext {
  bookingId: string;
  extensionId: string;
  bookingCode: string;
  stayTitle: string;
  guestName: string;
  guestEmail: string;
  guestLocale: 'vi' | 'en';
  hostName: string;
  hostEmail: string;
  hostLocale: 'vi' | 'en';
  oldCheckOut: string;
  newCheckOut: string;
  nights: number;
  rentVnd: number;
  feeVnd: number;
  totalVnd: number;
  holdExpiresAt?: string | null;
}

function money(vnd: number): string {
  return `${Math.round(vnd).toLocaleString('vi-VN')} ₫`;
}

function wrap(title: string, lines: string[], cta?: string): string {
  return `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#17221E">
    <h2 style="margin:0 0 12px;font-size:20px">${title}</h2>
    ${lines.map((l) => `<p style="margin:8px 0;font-size:14px;line-height:1.5">${l}</p>`).join('')}
    ${cta ? `<p style="margin:16px 0 0;font-size:13px;color:#53635D">${cta}</p>` : ''}
    <p style="margin:24px 0 0;font-size:12px;color:#8A9691">VietNomad Stays</p>
  </div>`;
}

export interface ExtensionMessage {
  subject: string;
  html: string;
}

/** Build the localized email for one extension milestone. */
export function buildExtensionMessage(
  kind: ExtensionNotificationKind,
  ctx: ExtensionEmailContext,
  locale: 'vi' | 'en',
): ExtensionMessage {
  const vi = locale === 'vi';
  const dates = vi
    ? `Ngày trả phòng ${ctx.oldCheckOut} → ${ctx.newCheckOut} (${ctx.nights} đêm)`
    : `Check-out ${ctx.oldCheckOut} → ${ctx.newCheckOut} (${ctx.nights} ${ctx.nights === 1 ? 'night' : 'nights'})`;
  const price = vi
    ? `Tiền thuê bổ sung ${money(ctx.rentVnd)} trả trực tiếp cho chủ nhà · phí nền tảng ${money(ctx.feeVnd)} · tổng ${money(ctx.totalVnd)}`
    : `Extra rent ${money(ctx.rentVnd)} paid directly to the host · platform fee ${money(ctx.feeVnd)} · total ${money(ctx.totalVnd)}`;
  const hold = ctx.holdExpiresAt
    ? vi
      ? `Phòng được giữ đến ${new Date(ctx.holdExpiresAt).toLocaleString('vi-VN')}.`
      : `The room is held until ${new Date(ctx.holdExpiresAt).toLocaleString('en-GB')}.`
    : '';

  switch (kind) {
    case 'extension_requested_host':
      return {
        subject: vi
          ? `[VietNomad] ${ctx.guestName} muốn gia hạn ${ctx.bookingCode}`
          : `[VietNomad] ${ctx.guestName} asked to extend ${ctx.bookingCode}`,
        html: wrap(
          vi ? 'Yêu cầu gia hạn mới' : 'New extension request',
          [
            vi
              ? `${ctx.guestName} muốn ở thêm tại ${ctx.stayTitle}.`
              : `${ctx.guestName} wants to stay longer at ${ctx.stayTitle}.`,
            dates,
            price,
          ],
          vi
            ? 'Duyệt hoặc từ chối trong Host Operations. Booking hiện tại không thay đổi cho tới khi khách thanh toán xong.'
            : 'Approve or decline in Host Operations. The current booking is unchanged until the guest finishes payment.',
        ),
      };
    case 'extension_approved_guest':
      return {
        subject: vi
          ? `[VietNomad] ${ctx.stayTitle} đã duyệt yêu cầu gia hạn`
          : `[VietNomad] ${ctx.stayTitle} approved your extension`,
        html: wrap(
          vi ? 'Chủ nhà đã duyệt — xác nhận giá để hoàn tất' : 'Host approved — confirm the price to finish',
          [dates, price, hold],
          vi
            ? 'Xác nhận mức giá cuối cùng và thanh toán phí nền tảng trong My Trips. Chưa thanh toán thì booking giữ nguyên.'
            : 'Confirm the final price and pay the platform fee in My Trips. Until then your booking stays unchanged.',
        ),
      };
    case 'extension_rejected_guest':
      return {
        subject: vi
          ? `[VietNomad] Yêu cầu gia hạn ${ctx.bookingCode} bị từ chối`
          : `[VietNomad] Extension request for ${ctx.bookingCode} was declined`,
        html: wrap(
          vi ? 'Yêu cầu gia hạn không được duyệt' : 'Extension request declined',
          [dates, vi ? 'Booking hiện tại của bạn không thay đổi.' : 'Your current booking is unchanged.'],
        ),
      };
    case 'extension_expired_guest':
      return {
        subject: vi
          ? `[VietNomad] Yêu cầu gia hạn ${ctx.bookingCode} đã hết hạn`
          : `[VietNomad] Extension request for ${ctx.bookingCode} expired`,
        html: wrap(
          vi ? 'Yêu cầu gia hạn đã hết hạn' : 'Extension request expired',
          [
            dates,
            vi
              ? 'Phòng giữ chỗ đã được giải phóng. Bạn có thể gửi yêu cầu mới nếu còn phòng.'
              : 'The room hold was released. You can send a new request if the room is still available.',
          ],
        ),
      };
    case 'extension_expired_host':
      return {
        subject: vi
          ? `[VietNomad] Yêu cầu gia hạn ${ctx.bookingCode} đã hết hạn`
          : `[VietNomad] Extension request for ${ctx.bookingCode} expired`,
        html: wrap(
          vi ? 'Yêu cầu gia hạn không còn hiệu lực' : 'Extension request is no longer valid',
          [dates, vi ? 'Booking giữ nguyên ngày trả phòng cũ.' : 'The booking keeps its original check-out.'],
        ),
      };
    case 'extension_cancelled_host':
      return {
        subject: vi
          ? `[VietNomad] Khách đã hủy yêu cầu gia hạn ${ctx.bookingCode}`
          : `[VietNomad] Guest cancelled the extension for ${ctx.bookingCode}`,
        html: wrap(
          vi ? 'Yêu cầu gia hạn đã được hủy' : 'Extension request cancelled',
          [dates, vi ? 'Phòng không còn bị giữ cho yêu cầu này.' : 'The room is no longer held for this request.'],
        ),
      };
    case 'extension_cancelled_guest':
      return {
        subject: vi
          ? `[VietNomad] Đã hủy yêu cầu gia hạn ${ctx.bookingCode}`
          : `[VietNomad] Extension request cancelled for ${ctx.bookingCode}`,
        html: wrap(
          vi ? 'Bạn đã hủy yêu cầu gia hạn' : 'Your extension request was cancelled',
          [dates, vi ? 'Booking giữ nguyên ngày trả phòng cũ.' : 'The booking keeps its original check-out.'],
        ),
      };
    case 'extension_confirmed_guest':
      return {
        subject: vi
          ? `[VietNomad] Đã gia hạn ${ctx.bookingCode} đến ${ctx.newCheckOut}`
          : `[VietNomad] ${ctx.bookingCode} extended to ${ctx.newCheckOut}`,
        html: wrap(
          vi ? 'Gia hạn đã được xác nhận' : 'Extension confirmed',
          [
            dates,
            vi
              ? `Phí nền tảng ${money(ctx.feeVnd)} đã thanh toán. Tiền thuê bổ sung ${money(ctx.rentVnd)} trả trực tiếp cho chủ nhà.`
              : `Platform fee ${money(ctx.feeVnd)} paid. Extra rent ${money(ctx.rentVnd)} is paid directly to the host.`,
          ],
        ),
      };
    case 'extension_confirmed_host':
      return {
        subject: vi
          ? `[VietNomad] ${ctx.bookingCode} đã được gia hạn đến ${ctx.newCheckOut}`
          : `[VietNomad] ${ctx.bookingCode} extended to ${ctx.newCheckOut}`,
        html: wrap(
          vi ? 'Khách đã thanh toán — gia hạn có hiệu lực' : 'Guest paid — the extension is live',
          [
            dates,
            vi
              ? `Thu trực tiếp ${money(ctx.rentVnd)} tiền thuê bổ sung. Phí nền tảng ${money(ctx.feeVnd)} đã thu online.`
              : `Collect ${money(ctx.rentVnd)} of extra rent directly. The ${money(ctx.feeVnd)} platform fee was paid online.`,
          ],
        ),
      };
    case 'extension_refund_required_guest':
      return {
        subject: vi
          ? `[VietNomad] Khoản thanh toán gia hạn ${ctx.bookingCode} sẽ được hoàn`
          : `[VietNomad] Your extension payment for ${ctx.bookingCode} will be refunded`,
        html: wrap(
          vi ? 'Thanh toán đến sau khi yêu cầu hết hạn' : 'Payment arrived after the request expired',
          [
            vi
              ? `Chúng tôi đã nhận ${money(ctx.feeVnd)} nhưng yêu cầu gia hạn không còn hiệu lực nên booking giữ nguyên.`
              : `We received ${money(ctx.feeVnd)} but the extension was no longer valid, so the booking is unchanged.`,
            vi
              ? 'Bộ phận vận hành sẽ xử lý hoàn tiền theo quy trình; bạn sẽ nhận thông báo khi hoàn tất.'
              : 'Our operations team will process the refund; you will be notified when it completes.',
          ],
        ),
      };
  }
}

/** Queue one extension milestone for the given recipient. */
export async function queueExtensionNotificationTx(
  tx: DbClient,
  params: {
    kind: ExtensionNotificationKind;
    recipientRole: 'guest' | 'host';
    ctx: ExtensionEmailContext;
  },
): Promise<string | null> {
  const locale =
    params.recipientRole === 'guest' ? params.ctx.guestLocale : params.ctx.hostLocale;
  const contact =
    params.recipientRole === 'guest' ? params.ctx.guestEmail : params.ctx.hostEmail;
  if (!contact) return null;

  const message = buildExtensionMessage(params.kind, params.ctx, locale);
  return queueBookingNotificationTx(tx, {
    bookingId: params.ctx.bookingId,
    recipientRole: params.recipientRole,
    contact,
    locale,
    kind: params.kind,
    dedupeKey: `${params.kind}:${params.ctx.extensionId}`,
    subject: message.subject,
    html: message.html,
    payload: { html: message.html, extensionId: params.ctx.extensionId },
  });
}
