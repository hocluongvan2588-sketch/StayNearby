'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import { HostExtensionDecisions } from './HostExtensionDecisions';
import type {
  HostOpsBooking,
  HostOpsTask,
  HostOperationsData,
} from '@/modules/host-ops';
import { formatPartyShort, partyFromCounts } from '@/lib/party';

const TASK_LIMIT = 7;

function formatDay(iso: string, locale: 'en' | 'vi'): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatDue(iso: string | null, locale: 'en' | 'vi', overdue: boolean): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  }).format(date);
  return overdue ? `${locale === 'vi' ? 'quá hạn từ' : 'overdue since'} ${time}` : time;
}

function taskTitle(task: HostOpsTask, isVi: boolean): string {
  switch (task.type) {
    case 'support_overdue':
      return isVi ? 'Hỗ trợ quá hạn SLA' : 'Support ticket past SLA';
    case 'support_open':
      return isVi ? 'Ticket hỗ trợ đang mở' : 'Open support ticket';
    case 'message_unread':
      return isVi ? 'Tin nhắn chưa trả lời' : 'Unanswered message';
    case 'service_needs_reply':
      return isVi
        ? `Dịch vụ chờ xác nhận: ${task.serviceNameVi}`
        : `Service waiting for you: ${task.serviceNameEn}`;
    case 'service_handover':
      return isVi
        ? `Dịch vụ cần bàn giao: ${task.serviceNameVi}`
        : `Service to hand over: ${task.serviceNameEn}`;
    case 'arrival_unconfirmed':
      return isVi ? 'Khách chưa báo giờ đến' : 'Guest has not shared arrival time';
    case 'room_prepare':
      return isVi ? 'Chỗ ở chưa xác nhận sẵn sàng' : 'Room not confirmed ready';
    case 'checkout_confirm':
      return isVi ? 'Xác nhận trả phòng hôm nay' : 'Confirm check-out today';
    case 'stay_overrun':
      return isVi ? 'Khách quá hạn trả phòng' : 'Stay past its check-out date';
    case 'extension_request':
      return isVi ? 'Yêu cầu gia hạn cần xử lý' : 'Extension request needs a decision';
    default:
      return '';
  }
}

function priorityLabel(task: HostOpsTask, isVi: boolean): { text: string; className: string } | null {
  if (task.overdue) {
    return { text: isVi ? 'Quá hạn' : 'Overdue', className: 'text-[#8A3B2A]' };
  }
  if (task.priority === 'critical') {
    return { text: isVi ? 'Cần ngay' : 'Act now', className: 'text-[#8A3B2A]' };
  }
  if (task.priority === 'high') {
    return { text: isVi ? 'Ưu tiên' : 'Priority', className: 'text-[#A35A1F]' };
  }
  return null;
}

function StatusText({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'ok' | 'warn' }) {
  const className =
    tone === 'ok' ? 'text-[#164E3F]' : tone === 'warn' ? 'text-[#8A3B2A]' : 'text-[#53635D]';
  return <span className={`text-[11px] font-medium ${className}`}>{children}</span>;
}

export function HostOperationsClient({
  hostName,
  initialData,
}: {
  hostName: string;
  initialData: HostOperationsData;
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';
  const [data, setData] = useState<HostOperationsData>(initialData);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showAllTasks, setShowAllTasks] = useState(false);

  async function reload(stayId: string | null) {
    const query = stayId ? `?stayId=${stayId}` : '';
    const res = await fetch(`/api/host/operations${query}`);
    const body = (await res.json()) as HostOperationsData & { ok?: boolean; error?: { message?: string } };
    if (!res.ok || body.ok === false) {
      setError(body.error?.message ?? (isVi ? 'Không tải được dữ liệu.' : 'Could not refresh.'));
      return;
    }
    setData(body);
    if (stayId) {
      window.history.replaceState(null, '', `/host?stay=${stayId}`);
    } else {
      window.history.replaceState(null, '', '/host');
    }
  }

  async function runAction(key: string, action: () => Promise<Response>, success: string) {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      const res = await action();
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || body.ok === false) {
        setError(body.error?.message ?? (isVi ? 'Thao tác chưa thành công.' : 'Action failed.'));
        return;
      }
      setNotice(success);
      await reload(data.activeStayId);
    } catch {
      setError(isVi ? 'Lỗi kết nối, thử lại giúp em.' : 'Network error, try again.');
    } finally {
      setBusy(null);
    }
  }

  const confirmRoomReady = (bookingId: string) =>
    runAction(
      `checkin:${bookingId}`,
      () =>
        fetch(`/api/bookings/${bookingId}/checkin`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ side: 'host' }),
        }),
      isVi ? 'Đã xác nhận chỗ ở sẵn sàng.' : 'Room marked ready.',
    );

  const confirmCheckout = (bookingId: string) =>
    runAction(
      `checkout:${bookingId}`,
      () => fetch(`/api/bookings/${bookingId}/checkout`, { method: 'POST' }),
      isVi ? 'Đã xác nhận trả phòng.' : 'Check-out confirmed.',
    );

  const serviceAction = (requestId: string, action: 'confirm' | 'prepare' | 'complete') =>
    runAction(
      `service:${requestId}:${action}`,
      () =>
        fetch(`/api/host/service-requests/${requestId}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action }),
        }),
      action === 'complete'
        ? isVi
          ? 'Đã ghi nhận bàn giao dịch vụ.'
          : 'Service marked as handed over.'
        : action === 'prepare'
          ? isVi
            ? 'Đã ghi nhận đang chuẩn bị dịch vụ.'
            : 'Service marked as preparing.'
          : isVi
            ? 'Đã xác nhận yêu cầu dịch vụ.'
            : 'Service request confirmed.',
    );

  const taskActions = (task: HostOpsTask) => {
    const buttons: React.ReactNode[] = [];
    if (task.type === 'room_prepare' && task.bookingId) {
      buttons.push(
        <button
          key="ready"
          type="button"
          disabled={busy === `checkin:${task.bookingId}`}
          onClick={() => confirmRoomReady(task.bookingId!)}
          className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {busy === `checkin:${task.bookingId}`
            ? isVi
              ? 'Đang lưu...'
              : 'Saving...'
            : isVi
              ? 'Xác nhận phòng sẵn sàng'
              : 'Mark room ready'}
        </button>,
      );
    }
    if ((task.type === 'checkout_confirm' || task.type === 'stay_overrun') && task.bookingId) {
      buttons.push(
        <button
          key="checkout"
          type="button"
          disabled={busy === `checkout:${task.bookingId}`}
          onClick={() => confirmCheckout(task.bookingId!)}
          className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {busy === `checkout:${task.bookingId}`
            ? isVi
              ? 'Đang lưu...'
              : 'Saving...'
            : isVi
              ? 'Xác nhận trả phòng'
              : 'Confirm check-out'}
        </button>,
      );
    }
    if (task.type === 'service_needs_reply' && task.serviceRequestId) {
      buttons.push(
        <button
          key="confirm-service"
          type="button"
          disabled={busy?.startsWith(`service:${task.serviceRequestId}`)}
          onClick={() => serviceAction(task.serviceRequestId!, 'confirm')}
          className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {isVi ? 'Xác nhận' : 'Confirm'}
        </button>,
      );
    }
    if (task.type === 'service_handover' && task.serviceRequestId) {
      buttons.push(
        <button
          key="complete-service"
          type="button"
          disabled={busy === `service:${task.serviceRequestId}:complete`}
          onClick={() => serviceAction(task.serviceRequestId!, 'complete')}
          className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {isVi ? 'Đã bàn giao' : 'Handed over'}
        </button>,
      );
    }
    const supportTask = task.type === 'support_open' || task.type === 'support_overdue';
    if (task.conversationId) {
      buttons.push(
        <Link
          key="message"
          href={`/host/messages?c=${task.conversationId}`}
          className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E]"
        >
          {isVi ? 'Mở hội thoại' : 'Open conversation'}
        </Link>,
      );
    } else if (supportTask) {
      buttons.push(
        <Link
          key="help"
          href="/host/help"
          className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E]"
        >
          {isVi ? 'Xem hướng dẫn' : 'See guidance'}
        </Link>,
      );
    }
    if (task.type === 'service_needs_reply' && !task.conversationId) {
      buttons.push(
        <Link
          key="reservations"
          href="/host/reservations"
          className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E]"
        >
          {isVi ? 'Mở đặt phòng' : 'Open reservations'}
        </Link>,
      );
    }
    // Extension decisions do not have a host screen yet (see the P4 report), so
    // the honest action is to talk to the guest, not a button that pretends to
    // approve the request.
    if (task.type === 'extension_request' && !task.conversationId) {
      buttons.push(
        <Link
          key="messages"
          href="/host/messages"
          className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E]"
        >
          {isVi ? 'Nhắn khách' : 'Message guest'}
        </Link>,
      );
    }
    return buttons;
  };

  const tasks = showAllTasks ? data.tasks : data.tasks.slice(0, TASK_LIMIT);
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const summaryLine = isVi
    ? `${plural(data.summary.arrivalsToday, 'khách nhận phòng', 'khách nhận phòng')} hôm nay, ${plural(data.summary.departuresToday, 'khách trả phòng', 'khách trả phòng')}, ${plural(data.summary.openTasks, 'việc đang chờ', 'việc đang chờ')}${data.summary.overdueTasks > 0 ? `, trong đó ${data.summary.overdueTasks} việc quá hạn` : ''}.`
    : `${plural(data.summary.arrivalsToday, 'arrival', 'arrivals')} and ${plural(data.summary.departuresToday, 'departure', 'departures')} today, ${plural(data.summary.openTasks, 'open item', 'open items')}${data.summary.overdueTasks > 0 ? `, ${data.summary.overdueTasks} overdue` : ''}.`;

  return (
    <div data-host-ops className="mx-auto max-w-5xl space-y-9 px-4 py-8 sm:px-6">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#53635D]">
          {formatDay(data.today, locale)} · {hostName}
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-[#17221E] sm:text-3xl">
          {isVi ? 'Hôm nay bạn cần làm gì' : 'What needs you today'}
        </h1>
        <p className="mt-2 text-sm text-[#53635D]">{summaryLine}</p>
        {data.stays.length > 1 && (
          <label className="mt-4 flex items-center gap-2 text-xs text-[#53635D]">
            {isVi ? 'Chỗ ở' : 'Property'}
            <select
              value={data.activeStayId ?? ''}
              onChange={(e) => reload(e.target.value || null)}
              className="min-h-[36px] rounded-lg border border-[#E5DFD3] bg-white px-2 py-1.5 text-xs text-[#17221E]"
            >
              <option value="">{isVi ? 'Tất cả chỗ ở' : 'All properties'}</option>
              {data.stays.map((stay) => (
                <option key={stay.id} value={stay.id}>
                  {isVi ? stay.titleVi : stay.titleEn}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {notice && (
        <p className="rounded-lg border border-[#D5E3DC] bg-[#F4F8F5] px-3 py-2 text-xs font-medium text-[#164E3F]">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-[#E5C9BF] bg-[#FAEDE5] px-3 py-2 text-xs font-medium text-[#8A3B2A]">
          {error}
        </p>
      )}

      <HostExtensionDecisions items={data.extensionRequests ?? []} onDecided={() => void reload(data.activeStayId)} />

      <section aria-labelledby="host-tasks">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="host-tasks" className="text-lg font-semibold text-[#17221E]">
            {isVi ? 'Cần xử lý' : 'Needs action'}
          </h2>
          <StatusText>
            {data.summary.openTasks}
            {data.summary.overdueTasks > 0 ? ` · ${data.summary.overdueTasks} ${isVi ? 'quá hạn' : 'overdue'}` : ''}
          </StatusText>
        </div>

        <div className="mt-3 overflow-hidden rounded-xl border border-[#E5DFD3] bg-white">
          {data.tasks.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-[#53635D]">
              {isVi ? 'Không có việc nào đang chờ.' : 'Nothing is waiting on you.'}
            </p>
          ) : (
            <ul data-host-tasks className="divide-y divide-[#E5DFD3]">
              {tasks.map((task) => {
                const priority = priorityLabel(task, isVi);
                const stayTitle = isVi ? task.stayTitleVi : task.stayTitleEn;
                const due = formatDue(task.dueAt, locale, task.overdue);
                return (
                  <li key={task.id} data-task-type={task.type} data-host-task className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                        {priority && <span className={`font-semibold ${priority.className}`}>{priority.text}</span>}
                        {task.bookingCode && <span className="text-[#53635D]">{task.bookingCode}</span>}
                        {due && <span className="text-[#53635D]">{due}</span>}
                      </div>
                      <p className="mt-0.5 text-sm font-medium text-[#17221E]">{taskTitle(task, isVi)}</p>
                      {(task.guestName || stayTitle) && (
                        <p className="text-xs text-[#53635D]">
                          {task.guestName}
                          {task.guestName && stayTitle ? ' · ' : ''}
                          {stayTitle}
                        </p>
                      )}
                      {task.subject && task.type !== 'service_needs_reply' && task.type !== 'service_handover' && (
                        <p className="mt-1 line-clamp-2 text-xs text-[#53635D]">{task.subject}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">{taskActions(task)}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {data.tasks.length > TASK_LIMIT && (
          <button
            type="button"
            data-host-tasks-expand
            onClick={() => setShowAllTasks((v) => !v)}
            className="mt-2 text-xs font-semibold text-[#164E3F] underline"
          >
            {showAllTasks
              ? isVi
                ? 'Thu gọn'
                : 'Show less'
              : isVi
                ? `Xem tất cả ${data.tasks.length} việc`
                : `Show all ${data.tasks.length} items`}
          </button>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-[#17221E]">{isVi ? 'Khách sắp đến' : 'Arriving soon'}</h2>
        <p className="mt-1 text-xs text-[#53635D]">
          {isVi
            ? 'Thông tin cần để đón khách: giờ đến, chuyến bay, tình trạng phòng, dịch vụ đã xác nhận.'
            : 'What you need to receive the guest: arrival time, flight, room readiness, confirmed services.'}
        </p>
        {data.arriving.length === 0 ? (
          <p className="mt-3 text-sm text-[#53635D]">
            {isVi ? 'Không có khách đến trong 14 ngày tới.' : 'No arrivals in the next 14 days.'}
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {data.arriving.map((booking) => (
              <ArrivingCard
                key={booking.bookingId}
                booking={booking}
                isVi={isVi}
                busy={busy}
                onReady={() => confirmRoomReady(booking.bookingId)}
                today={data.today}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-[#17221E]">{isVi ? 'Khách đang lưu trú' : 'In stay'}</h2>
        {data.inStay.length === 0 ? (
          <p className="mt-3 text-sm text-[#53635D]">
            {isVi ? 'Không có khách đang lưu trú.' : 'No guests in stay.'}
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {data.inStay.map((booking) => (
              <BookingCard
                key={booking.bookingId}
                booking={booking}
                isVi={isVi}
                busy={busy}
                formatMoney={formatMoney}
                onServiceAction={serviceAction}
                variant="in_stay"
                today={data.today}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-[#17221E]">{isVi ? 'Khách sắp trả phòng' : 'Departing soon'}</h2>
        <p className="mt-1 text-xs text-[#53635D]">
          {isVi
            ? 'Chốt giờ trả phòng, kiểm tra gia hạn và xác nhận hoàn thành kỳ lưu trú.'
            : 'Agree the check-out time, check extensions and close the stay.'}
        </p>
        {data.departing.length === 0 ? (
          <p className="mt-3 text-sm text-[#53635D]">
            {isVi ? 'Không có khách trả phòng trong 2 ngày tới.' : 'No departures in the next 2 days.'}
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {data.departing.map((booking) => (
              <BookingCard
                key={booking.bookingId}
                booking={booking}
                isVi={isVi}
                busy={busy}
                formatMoney={formatMoney}
                onServiceAction={serviceAction}
                onCheckout={() => confirmCheckout(booking.bookingId)}
                variant="departing"
                today={data.today}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ContactLinks({ booking, isVi }: { booking: HostOpsBooking; isVi: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <a href={`mailto:${booking.guestEmail}`} className="font-medium text-[#164E3F] underline">
        {booking.guestEmail}
      </a>
      {booking.guestPhone && (
        <a href={`tel:${booking.guestPhone}`} className="text-[#17221E] underline">
          {booking.guestPhone}
        </a>
      )}
      {booking.conversationId && (
        <Link href={`/host/messages?c=${booking.conversationId}`} className="font-semibold text-[#164E3F] underline">
          {isVi ? 'Nhắn khách' : 'Message guest'}
        </Link>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] uppercase tracking-[0.08em] text-[#8A9A94]">{label}</span>
      <span className="text-sm text-[#17221E]">{children}</span>
    </div>
  );
}

function ArrivingCard({
  booking,
  isVi,
  busy,
  onReady,
  today,
}: {
  booking: HostOpsBooking;
  isVi: boolean;
  busy: string | null;
  onReady: () => void;
  today: string;
}) {
  const instructions = isVi ? booking.checkinInstructionsVi : booking.checkinInstructionsEn;
  const confirmedServices = booking.services.filter((s) => s.status === 'confirmed' || s.status === 'preparing');
  return (
    <article
      data-arrival-card={booking.bookingId}
      className="rounded-xl border border-[#E5DFD3] bg-white p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[#17221E]">
            {booking.guestName} · {booking.bookingCode}
          </p>
          <p className="text-xs text-[#53635D]">
            {isVi ? booking.stayTitleVi : booking.stayTitleEn} · {isVi ? booking.roomNameVi : booking.roomNameEn} ·{' '}
            {formatPartyShort(partyFromCounts(booking), isVi ? 'vi' : 'en')} ·{' '}
            {booking.nights} {isVi ? 'đêm' : 'nights'}
          </p>
        </div>
        <StatusText tone={booking.hostConfirmedAt ? 'ok' : 'warn'}>
          {booking.hostConfirmedAt
            ? isVi
              ? 'Chỗ ở đã sẵn sàng'
              : 'Room ready'
            : isVi
              ? 'Chưa xác nhận sẵn sàng'
              : 'Room not confirmed'}
        </StatusText>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label={isVi ? 'Nhận phòng' : 'Check-in'}>
          {formatDay(booking.checkIn, isVi ? 'vi' : 'en')}
          {booking.checkIn === today && (
            <span className="ml-1 font-semibold text-[#164E3F]">{isVi ? '· hôm nay' : '· today'}</span>
          )}
        </Field>
        <Field label={isVi ? 'Giờ đến dự kiến' : 'Expected arrival'}>
          {booking.arrivalTime ?? (isVi ? 'Khách chưa báo' : 'Not shared yet')}
        </Field>
        <Field label={isVi ? 'Chuyến bay' : 'Flight'}>{booking.flightInfo || (isVi ? 'Không có' : 'None')}</Field>
      </div>

      {booking.arrivalNote && (
        <p className="mt-3 rounded-lg bg-[#F7F4EC] px-3 py-2 text-xs text-[#53635D]">
          {isVi ? 'Ghi chú của khách: ' : 'Guest note: '}
          {booking.arrivalNote}
        </p>
      )}

      <div className="mt-3">
        <Field label={isVi ? 'Dịch vụ đã xác nhận' : 'Confirmed services'}>
          {confirmedServices.length === 0
            ? isVi
              ? 'Chưa có dịch vụ nào'
              : 'None yet'
            : confirmedServices
                .map((s) => `${isVi ? s.nameVi : s.nameEn}${s.quantity > 1 ? ` x${s.quantity}` : ''}`)
                .join(', ')}
        </Field>
      </div>

      {instructions && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-[#164E3F]">
            {isVi ? 'Hướng dẫn nhận phòng' : 'Check-in instructions'}
          </summary>
          <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#53635D]">{instructions}</p>
        </details>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5DFD3] pt-3">
        <ContactLinks booking={booking} isVi={isVi} />
        {!booking.hostConfirmedAt && (
          <button
            type="button"
            disabled={busy === `checkin:${booking.bookingId}`}
            onClick={onReady}
            className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy === `checkin:${booking.bookingId}`
              ? isVi
                ? 'Đang lưu...'
                : 'Saving...'
              : isVi
                ? 'Xác nhận chỗ ở sẵn sàng'
                : 'Mark room ready'}
          </button>
        )}
      </div>
    </article>
  );
}

function BookingCard({
  booking,
  isVi,
  busy,
  formatMoney,
  onServiceAction,
  onCheckout,
  variant,
  today,
}: {
  booking: HostOpsBooking;
  isVi: boolean;
  busy: string | null;
  formatMoney: (vnd: number) => string;
  onServiceAction: (id: string, action: 'confirm' | 'prepare' | 'complete') => void;
  onCheckout?: () => void;
  variant: 'in_stay' | 'departing';
  today: string;
}) {
  const services = booking.services;
  return (
    <article
      data-booking-card={booking.bookingId}
      data-variant={variant}
      className="rounded-xl border border-[#E5DFD3] bg-white p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[#17221E]">
            {booking.guestName} · {booking.bookingCode}
          </p>
          <p className="text-xs text-[#53635D]">
            {isVi ? booking.stayTitleVi : booking.stayTitleEn} · {isVi ? booking.roomNameVi : booking.roomNameEn}
          </p>
        </div>
        <span className="text-xs text-[#53635D]">
          {booking.checkIn === today && (
            <span className="mr-2 font-semibold text-[#164E3F]">{isVi ? 'Nhận phòng hôm nay' : 'Arrives today'}</span>
          )}
          {booking.checkOut === today && booking.checkIn !== today && (
            <span className="mr-2 font-semibold text-[#164E3F]">{isVi ? 'Trả phòng hôm nay' : 'Leaves today'}</span>
          )}
          {formatDay(booking.checkIn, isVi ? 'vi' : 'en')} → {formatDay(booking.checkOut, isVi ? 'vi' : 'en')}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={isVi ? 'Còn lại' : 'Remaining'}>
          {booking.remainingNights === 0 ? (
            <span className="text-[#164E3F]">{isVi ? 'Hết hạn hôm nay' : 'Ends today'}</span>
          ) : (booking.remainingNights ?? 0) < 0 ? (
            <span className="text-[#A3401F]">
              {isVi
                ? `Quá hạn ${Math.abs(booking.remainingNights ?? 0)} đêm`
                : `${Math.abs(booking.remainingNights ?? 0)} nights overdue`}
            </span>
          ) : (
            <>
              {booking.remainingNights ?? 0} {isVi ? 'đêm' : 'nights'}
            </>
          )}
        </Field>
        <Field label={isVi ? 'Thu khi nhận phòng' : 'Pay at check-in'}>
          {formatMoney(booking.payAtCheckinVnd)}
        </Field>
        <Field label={isVi ? 'Dịch vụ đang xử lý' : 'Active services'}>{services.length}</Field>
        <Field label={isVi ? 'Hỗ trợ mở' : 'Open support'}>{booking.supportOpen}</Field>
      </div>

      {variant === 'departing' && (
        <div className="mt-3 space-y-1">
          <Field label={isVi ? 'Trả phòng' : 'Check-out'}>
            {formatDay(booking.checkOut, isVi ? 'vi' : 'en')}
            {booking.checkoutConfirmedAt
              ? isVi
                ? ' · đã xác nhận'
                : ' · confirmed'
              : isVi
                ? ' · chưa xác nhận'
                : ' · not confirmed'}
          </Field>
          {booking.extension && (
            <p className="text-xs text-[#A35A1F]">
              {isVi ? 'Yêu cầu gia hạn đến ' : 'Extension requested to '}
              {formatDay(booking.extension.requestedCheckOut, isVi ? 'vi' : 'en')} ·{' '}
              {booking.extension.status === 'approved'
                ? isVi
                  ? 'đã duyệt'
                  : 'approved'
                : isVi
                  ? 'chờ quyết định'
                  : 'pending decision'}
            </p>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-semibold text-[#164E3F]">
              {isVi ? 'Hướng dẫn trả phòng' : 'Check-out checklist'}
            </summary>
            <ul className="mt-1 space-y-1 text-xs text-[#53635D]">
              <li>
                {isVi
                  ? 'Chốt giờ trả phòng với khách trong hội thoại trước ngày đi.'
                  : 'Agree the check-out time with the guest in the conversation before departure day.'}
              </li>
              <li>
                {booking.payoutStatus === 'paid'
                  ? isVi
                    ? 'Tiền phòng đã ghi nhận thanh toán.'
                    : 'Room payment already recorded.'
                  : isVi
                    ? `Thu ${formatMoney(booking.payAtCheckinVnd)} trực tiếp nếu chưa thu.`
                    : `Collect ${formatMoney(booking.payAtCheckinVnd)} directly if not collected.`}
              </li>
              {booking.houseRules.length > 0 && (
                <li>
                  {isVi ? 'Nội quy: ' : 'House rules: '}
                  {booking.houseRules.join(' · ')}
                </li>
              )}
              <li>
                {isVi
                  ? 'Nhận lại chỗ ở rồi bấm xác nhận trả phòng để đóng kỳ lưu trú.'
                  : 'Take the property back, then confirm check-out to close the stay.'}
              </li>
            </ul>
          </details>
        </div>
      )}

      {services.length > 0 && (
        <ul className="mt-3 divide-y divide-[#EFEAE0] border-t border-[#E5DFD3]">
          {services.map((service) => (
            <li key={service.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="text-xs font-medium text-[#17221E]">
                  {isVi ? service.nameVi : service.nameEn}
                  {service.quantity > 1 ? ` x${service.quantity}` : ''}
                </p>
                <p className="text-[11px] text-[#53635D]">
                  {service.status === 'pending'
                    ? isVi
                      ? 'Chờ bạn xác nhận'
                      : 'Waiting for you'
                    : service.status === 'awaiting_guest'
                      ? isVi
                        ? 'Đã báo giá, chờ khách'
                        : 'Quoted, waiting for guest'
                      : service.status === 'confirmed'
                        ? isVi
                          ? 'Đã xác nhận'
                          : 'Confirmed'
                        : service.status === 'preparing'
                          ? isVi
                            ? 'Đang chuẩn bị'
                            : 'Preparing'
                          : service.status}
                  {service.desiredAt ? ` · ${formatDay(service.desiredAt.slice(0, 10), isVi ? 'vi' : 'en')}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                {service.status === 'pending' && (
                  <button
                    type="button"
                    disabled={busy?.startsWith(`service:${service.id}`)}
                    onClick={() => onServiceAction(service.id, 'confirm')}
                    className="min-h-[32px] rounded-lg bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                  >
                    {isVi ? 'Xác nhận' : 'Confirm'}
                  </button>
                )}
                {service.status === 'confirmed' && (
                  <button
                    type="button"
                    disabled={busy?.startsWith(`service:${service.id}`)}
                    onClick={() => onServiceAction(service.id, 'prepare')}
                    className="min-h-[32px] rounded-lg border border-[#E5DFD3] px-2.5 py-1 text-[11px] font-semibold text-[#17221E] disabled:opacity-50"
                  >
                    {isVi ? 'Bắt đầu chuẩn bị' : 'Start preparing'}
                  </button>
                )}
                {service.status === 'preparing' && (
                  <button
                    type="button"
                    disabled={busy?.startsWith(`service:${service.id}`)}
                    onClick={() => onServiceAction(service.id, 'complete')}
                    className="min-h-[32px] rounded-lg bg-[#164E3F] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                  >
                    {isVi ? 'Đã bàn giao' : 'Handed over'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5DFD3] pt-3">
        <ContactLinks booking={booking} isVi={isVi} />
        <div className="flex flex-wrap gap-2">
          {booking.supportOpen > 0 && (
            <Link
              href={booking.conversationId ? `/host/messages?c=${booking.conversationId}` : '/host/help'}
              className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E]"
            >
              {isVi ? `Hỗ trợ (${booking.supportOpen})` : `Support (${booking.supportOpen})`}
            </Link>
          )}
          {onCheckout && !booking.checkoutConfirmedAt && (
            <button
              type="button"
              disabled={busy === `checkout:${booking.bookingId}`}
              onClick={onCheckout}
              className="min-h-[36px] rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy === `checkout:${booking.bookingId}`
                ? isVi
                  ? 'Đang lưu...'
                  : 'Saving...'
                : isVi
                  ? 'Xác nhận trả phòng'
                  : 'Confirm check-out'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
