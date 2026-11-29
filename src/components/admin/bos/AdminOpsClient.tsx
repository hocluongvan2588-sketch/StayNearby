'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import { formatStayDateLabel } from '@/lib/i18n';
import { PageHeader } from './BosPrimitives';
import type {
  AdminOperationsData,
  AdminOpsCategory,
  AdminOpsItem,
  AdminOpsSeverity,
  AdminOpsTimelineEntry,
} from '@/modules/admin-ops';

type OpsData = AdminOperationsData;

export interface AdminOpsPermissions {
  canAssign: boolean;
  canNote: boolean;
  canResolve: boolean;
  canIntervene: boolean;
  canRetry: boolean;
  hasPii: boolean;
}

const CATEGORY_LABELS: Record<AdminOpsCategory, { en: string; vi: string }> = {
  checkin_blocked: { en: 'Cannot check in', vi: 'Không nhận được phòng' },
  host_unresponsive: { en: 'Host not responding', vi: 'Chủ nhà chưa phản hồi' },
  stay_overdue: { en: 'Stay overdue', vi: 'Quá hạn lưu trú' },
  dispute: { en: 'Dispute or complaint', vi: 'Tranh chấp / khiếu nại' },
  support_sla: { en: 'Support ticket', vi: 'Yêu cầu hỗ trợ' },
  service_issue: { en: 'Extra service issue', vi: 'Sự cố dịch vụ bổ sung' },
  payment_issue: { en: 'Payment or refund', vi: 'Thanh toán / hoàn tiền' },
  notification_failed: { en: 'Notification failed', vi: 'Thông báo gửi thất bại' },
  extension_issue: { en: 'Extension needs help', vi: 'Gia hạn cần can thiệp' },
  stay_verification: { en: 'Verify stay status', vi: 'Xác minh trạng thái lưu trú' },
};

const SEVERITY_LABELS: Record<AdminOpsSeverity, { en: string; vi: string; className: string }> = {
  urgent: { en: 'Urgent', vi: 'Khẩn', className: 'border-[#E7C4B4] bg-[#FAEDE5] text-[#A3401F]' },
  high: { en: 'High', vi: 'Cao', className: 'border-[#E8D9C2] bg-[#FAF3E7] text-[#8A5A1F]' },
  medium: { en: 'Medium', vi: 'Trung bình', className: 'border-[#E5DFD3] bg-[#FAF8F3] text-[#53635D]' },
};

function kindLabel(kind: string, isVi: boolean): string {
  const map: Record<string, { en: string; vi: string }> = {
    overdue_arrival: { en: 'Guest has not checked in', vi: 'Khách chưa nhận phòng' },
    overdue_checkout: { en: 'Stay still open after check-out', vi: 'Kỳ lưu trú chưa đóng sau ngày trả phòng' },
    host_unanswered: { en: 'Guest message left unanswered', vi: 'Khách nhắn nhưng chưa được trả lời' },
    room_not_ready: { en: 'Property not confirmed ready', vi: 'Chỗ ở chưa được xác nhận sẵn sàng' },
    host_side_missing: { en: 'Host side not confirmed', vi: 'Chủ nhà chưa xác nhận' },
    guest_side_missing: { en: 'Guest side not confirmed', vi: 'Khách chưa xác nhận' },
    no_host_answer: { en: 'Service request unanswered over 24h', vi: 'Yêu cầu dịch vụ quá 24h chưa được xử lý' },
    guest_no_response: { en: 'Guest has not answered the quote over 48h', vi: 'Khách chưa phản hồi báo giá quá 48h' },
    handover_missed: { en: 'Service handover missed', vi: 'Chưa bàn giao dịch vụ đúng hẹn' },
    extension_pending: { en: 'Extension request waits for a decision', vi: 'Yêu cầu gia hạn chờ quyết định' },
    extension_refund_required: {
      en: 'Extension fee paid after expiry — refund required',
      vi: 'Phí gia hạn trả sau khi hết hạn — cần hoàn tiền',
    },
  };
  if (map[kind]) return isVi ? map[kind].vi : map[kind].en;
  if (kind.startsWith('ticket:')) {
    const cat = kind.slice(7);
    const cats: Record<string, { en: string; vi: string }> = {
      checkin_access: { en: 'Guest cannot access the property', vi: 'Khách không vào được chỗ ở' },
      booking_issue: { en: 'Booking issue', vi: 'Sự cố đặt phòng' },
      payment_refund: { en: 'Payment or refund case', vi: 'Vụ việc thanh toán / hoàn tiền' },
      listing_accuracy: { en: 'Listing accuracy complaint', vi: 'Khiếu nại chỗ ở không đúng mô tả' },
      host_payout: { en: 'Host payout case', vi: 'Vụ việc chi trả chủ nhà' },
      account: { en: 'Account case', vi: 'Vụ việc tài khoản' },
      other: { en: 'Support case', vi: 'Vụ việc hỗ trợ' },
    };
    return isVi ? cats[cat]?.vi ?? 'Yêu cầu hỗ trợ' : cats[cat]?.en ?? 'Support case';
  }
  if (kind.startsWith('refund:')) {
    const status = kind.slice(7);
    return isVi ? `Hoàn tiền đang ở trạng thái ${status}` : `Refund stuck at ${status.replace(/_/g, ' ')}`;
  }
  if (kind.startsWith('notification:')) {
    const status = kind.slice(13);
    return isVi ? `Email thông báo ${status}` : `Notification ${status}`;
  }
  if (kind.startsWith('safety:')) {
    const type = kind.slice(7);
    const types: Record<string, { en: string; vi: string }> = {
      dispute: { en: 'Dispute between guest and host', vi: 'Tranh chấp giữa khách và chủ nhà' },
      safety_incident: { en: 'Safety incident', vi: 'Sự cố an toàn' },
      policy_violation: { en: 'Policy violation', vi: 'Vi phạm chính sách' },
      misleading_listing: { en: 'Misleading listing report', vi: 'Báo cáo chỗ ở gây nhầm lẫn' },
      suspicious_account: { en: 'Suspicious account', vi: 'Tài khoản đáng ngờ' },
    };
    return isVi ? types[type]?.vi ?? 'Báo cáo an toàn' : types[type]?.en ?? 'Safety report';
  }
  return kind;
}

export function AdminOpsClient({
  initialData,
  permissions,
}: {
  initialData: OpsData;
  permissions: AdminOpsPermissions;
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';

  const [data, setData] = useState<OpsData>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [severity, setSeverity] = useState<string>('all');
  const [owner, setOwner] = useState<string>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ item: AdminOpsItem; timeline: AdminOpsTimelineEntry[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState('');
  const [resolveSummary, setResolveSummary] = useState('');
  const [noShowNote, setNoShowNote] = useState('');
  const [extensionReason, setExtensionReason] = useState('');

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (category !== 'all') params.set('category', category);
    if (severity !== 'all') params.set('severity', severity);
    if (owner !== 'all') params.set('owner', owner);
    if (overdueOnly) params.set('overdue', '1');
    return params.toString();
  }, [q, category, severity, owner, overdueOnly]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/operations?${query}`);
      if (!res.ok) throw new Error('load failed');
      setData((await res.json()) as OpsData);
    } catch {
      setError(isVi ? 'Không tải được hàng đợi.' : 'Could not load the queue.');
    } finally {
      setLoading(false);
    }
  }, [query, isVi]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const loadDetail = useCallback(async (itemId: string) => {
    const res = await fetch(`/api/admin/operations?item=${encodeURIComponent(itemId)}`);
    if (res.ok) {
      setDetail((await res.json()) as { item: AdminOpsItem; timeline: AdminOpsTimelineEntry[] });
    }
  }, []);

  async function run(action: string, payload: Record<string, unknown>, success: string) {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/operations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        throw new Error(body?.error?.message ?? 'action failed');
      }
      setNotice(success);
      setNoteBody('');
      setResolveSummary('');
      setNoShowNote('');
      await load();
      if (selectedId) await loadDetail(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  const openItem = (item: AdminOpsItem) => {
    setSelectedId(item.id);
    setDetail({ item, timeline: [] });
    void loadDetail(item.id);
  };

  const closeDetail = () => {
    setSelectedId(null);
    setDetail(null);
  };

  const fmtDateTime = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-GB', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(value))
      : '';

  const fmtDate = (value: string | null) => {
    if (!value) return '';
    return new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-GB', {
      day: '2-digit',
      month: 'short',
    }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
  };

  const items = data.items;

  return (
    <div className="space-y-4">
      <PageHeader
        title={isVi ? 'Vận hành hôm nay' : 'Operations today'}
        subtitle={
          isVi
            ? 'Chỉ hiện các trường hợp cần can thiệp. Booking bình thường không xuất hiện ở đây.'
            : 'Only exceptions that need a human decision. Normal bookings never show up here.'
        }
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="h-8 rounded-md border border-[#E5DFD3] bg-white px-3 text-xs font-medium text-[#17221E] hover:bg-[#FAF8F3] disabled:opacity-50"
          >
            {loading ? (isVi ? 'Đang tải...' : 'Loading...') : isVi ? 'Làm mới' : 'Refresh'}
          </button>
        }
      />

      {/* Real counters, no charts. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-[#E5DFD3] bg-white px-4 py-3 text-xs">
        {[
          { label: isVi ? 'Đang mở' : 'Open', value: data.summary.open },
          { label: isVi ? 'Quá hạn' : 'Overdue', value: data.summary.overdue, tone: 'text-[#A3401F]' },
          { label: isVi ? 'Chưa phân công' : 'Unassigned', value: data.summary.unassigned },
          { label: isVi ? 'Của tôi' : 'Mine', value: data.summary.mine },
          { label: isVi ? 'Quá SLA' : 'SLA breached', value: data.summary.slaBreaches, tone: 'text-[#A3401F]' },
          { label: isVi ? 'Đóng hôm nay' : 'Closed today', value: data.summary.closedToday, tone: 'text-[#164E3F]' },
        ].map((stat) => (
          <div key={stat.label} className="flex items-baseline gap-1.5">
            <span className={`text-sm font-semibold tabular-nums ${stat.tone ?? 'text-[#17221E]'}`}>
              {stat.value}
            </span>
            <span className="text-[#53635D]">{stat.label}</span>
          </div>
        ))}
        <span className="ml-auto text-[11px] text-[#8A9A94]">
          {formatStayDateLabel(data.today, locale)} · {data.actor.roleName}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={isVi ? 'Mã booking, mã ticket, tên khách...' : 'Booking code, ticket, guest...'}
          className="h-8 w-full min-w-[180px] rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#17221E] sm:w-64"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="h-8 rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#17221E]"
        >
          <option value="all">{isVi ? 'Mọi loại việc' : 'All categories'}</option>
          {(Object.keys(CATEGORY_LABELS) as AdminOpsCategory[]).map((key) => (
            <option key={key} value={key}>
              {isVi ? CATEGORY_LABELS[key].vi : CATEGORY_LABELS[key].en} ({data.countsByCategory[key]})
            </option>
          ))}
        </select>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="h-8 rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#17221E]"
        >
          <option value="all">{isVi ? 'Mọi mức độ' : 'All severities'}</option>
          <option value="urgent">{isVi ? 'Khẩn' : 'Urgent'}</option>
          <option value="high">{isVi ? 'Cao' : 'High'}</option>
          <option value="medium">{isVi ? 'Trung bình' : 'Medium'}</option>
        </select>
        <select
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          className="h-8 rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#17221E]"
        >
          <option value="all">{isVi ? 'Mọi người phụ trách' : 'Any owner'}</option>
          <option value="me">{isVi ? 'Của tôi' : 'Assigned to me'}</option>
          <option value="unassigned">{isVi ? 'Chưa phân công' : 'Unassigned'}</option>
          {data.staff.map((staff) => (
            <option key={staff.id} value={staff.id}>
              {staff.name}
            </option>
          ))}
        </select>
        <label className="flex h-8 items-center gap-1.5 rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#53635D]">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
            className="h-3.5 w-3.5"
          />
          {isVi ? 'Chỉ quá hạn' : 'Overdue only'}
        </label>
        <span className="text-[11px] text-[#53635D]">
          {data.total} {isVi ? 'việc' : 'items'}
        </span>
      </div>

      {notice && (
        <p className="rounded-md border border-[#D5E3DC] bg-[#F4F8F5] px-3 py-2 text-xs text-[#164E3F]">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-md border border-[#E5C9BF] bg-[#FAEDE5] px-3 py-2 text-xs text-[#8A3B2A]">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
        {/* Phone: one card per exception, same fields, no sideways scrolling. */}
        <ul data-ops-cards className="divide-y divide-[#E5DFD3] md:hidden">
          {items.length === 0 ? (
            <li className="px-4 py-8 text-center text-xs text-[#53635D]">
              {isVi
                ? 'Không có ngoại lệ nào đang mở.'
                : 'No open exceptions.'}
            </li>
          ) : (
            items.map((item) => {
              const sev = SEVERITY_LABELS[item.severity];
              return (
                <li key={item.id} data-ops-item={item.id}>
                  <button
                    type="button"
                    onClick={() => openItem(item)}
                    className="w-full px-3 py-3 text-left hover:bg-[#FAF8F3]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${sev.className}`}
                      >
                        {isVi ? sev.vi : sev.en}
                      </span>
                      <span className="text-[11px] text-[#53635D]">
                        {item.bookingCode || item.ticketCode}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] font-medium text-[#17221E]">
                      {kindLabel(item.kind, isVi)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#53635D]">
                      {isVi ? CATEGORY_LABELS[item.category].vi : CATEGORY_LABELS[item.category].en}
                      {item.guestName ? ` · ${item.guestName}` : ''}
                      {item.slaBreached ? (isVi ? ' · quá SLA' : ' · SLA breached') : ''}
                    </p>
                    <p className="mt-1 text-[11px]">
                      <span className={item.overdue ? 'font-medium text-[#A3401F]' : 'text-[#53635D]'}>
                        {item.dueAt ? fmtDateTime(item.dueAt) : isVi ? 'Không hạn' : 'No deadline'}
                      </span>
                      <span className="text-[#8A9A94]">
                        {' · '}
                        {item.ownerName || (isVi ? 'Chưa phân công' : 'Unassigned')}
                      </span>
                    </p>
                  </button>
                </li>
              );
            })
          )}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1000px] text-left text-[12px]">
            <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-[11px] font-medium text-[#53635D]">
              <tr>
                <th className="px-3 py-2">{isVi ? 'Mức' : 'Priority'}</th>
                <th className="px-3 py-2">{isVi ? 'Việc cần xử lý' : 'What needs action'}</th>
                <th className="px-3 py-2">{isVi ? 'Đặt phòng' : 'Booking'}</th>
                <th className="px-3 py-2">{isVi ? 'Liên quan' : 'People'}</th>
                <th className="px-3 py-2">{isVi ? 'Hạn xử lý' : 'Due'}</th>
                <th className="px-3 py-2">{isVi ? 'Phụ trách' : 'Owner'}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD3]">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-[#53635D]">
                    {isVi
                      ? 'Không có ngoại lệ nào đang mở. Hệ thống và chủ nhà đang xử lý bình thường.'
                      : 'No open exceptions. Bookings are running normally.'}
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const sev = SEVERITY_LABELS[item.severity];
                  return (
                    <tr
                      key={item.id}
                      data-ops-item={item.id}
                      className={`cursor-pointer hover:bg-[#FAF8F3] ${
                        selectedId === item.id ? 'bg-[#FAF8F3]' : ''
                      }`}
                      onClick={() => openItem(item)}
                    >
                      <td className="px-3 py-2 align-top">
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${sev.className}`}
                        >
                          {isVi ? sev.vi : sev.en}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="font-medium text-[#17221E]">{kindLabel(item.kind, isVi)}</p>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-[#53635D]">
                          {(isVi ? CATEGORY_LABELS[item.category].vi : CATEGORY_LABELS[item.category].en)}
                          {item.ticketCode ? ` · ${item.ticketCode}` : ''}
                          {item.subject ? ` · ${item.subject}` : ''}
                          {item.detail && !item.subject ? ` · ${item.detail}` : ''}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-top text-[#17221E]">
                        {item.bookingCode || '—'}
                        {item.checkIn && (
                          <span className="block whitespace-nowrap text-[11px] text-[#53635D]">
                            {fmtDate(item.checkIn)} → {fmtDate(item.checkOut)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top text-[#53635D]">
                        {item.guestName && (
                          <span className="block whitespace-nowrap text-[#17221E]">{item.guestName}</span>
                        )}
                        {item.hostName && (
                          <span className="block whitespace-nowrap text-[11px]">{item.hostName}</span>
                        )}
                        {!item.guestName && !item.hostName && '—'}
                        {item.slaBreached && (
                          <span className="mt-0.5 block text-[11px] font-medium text-[#A3401F]">
                            {isVi ? 'Quá SLA' : 'SLA breached'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top tabular-nums">
                        {item.dueAt ? (
                          <span
                            className={`whitespace-nowrap ${
                              item.overdue ? 'font-medium text-[#A3401F]' : 'text-[#17221E]'
                            }`}
                          >
                            {fmtDateTime(item.dueAt)}
                          </span>
                        ) : (
                          <span className="text-[#8A9A94]">{isVi ? 'Không hạn' : 'No deadline'}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {item.ownerName || (
                          <span className="text-[#8A9A94]">{isVi ? 'Chưa phân công' : 'Unassigned'}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top text-right">
                        <span className="text-[11px] font-semibold text-[#164E3F]">
                          {isVi ? 'Xử lý' : 'Open'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detail && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onClick={closeDetail}>
          <aside
            data-ops-detail
            className="h-full w-full max-w-xl overflow-y-auto border-l border-[#E5DFD3] bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C25E28]">
                  {isVi ? CATEGORY_LABELS[detail.item.category].vi : CATEGORY_LABELS[detail.item.category].en}
                </p>
                <h2 className="mt-1 text-base font-semibold text-[#17221E]">
                  {kindLabel(detail.item.kind, isVi)}
                </h2>
                <p className="mt-0.5 text-xs text-[#53635D]">
                  {detail.item.bookingCode || detail.item.ticketCode || detail.item.id}
                  {' · '}
                  {SEVERITY_LABELS[detail.item.severity][isVi ? 'vi' : 'en']}
                  {detail.item.dueAt ? ` · ${fmtDateTime(detail.item.dueAt)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="rounded-md border border-[#E5DFD3] px-2 py-1 text-xs text-[#53635D]"
              >
                {isVi ? 'Đóng' : 'Close'}
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-md bg-[#FAF8F3] px-3 py-3 text-xs">
              <div>
                <dt className="text-[#8A9A94]">{isVi ? 'Chỗ ở' : 'Property'}</dt>
                <dd className="text-[#17221E]">
                  {(isVi ? detail.item.stayTitleVi : detail.item.stayTitleEn) || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[#8A9A94]">{isVi ? 'Kỳ lưu trú' : 'Stay'}</dt>
                <dd className="text-[#17221E]">
                  {detail.item.checkIn ? `${fmtDate(detail.item.checkIn)} → ${fmtDate(detail.item.checkOut)}` : '—'}
                  {detail.item.stayStatus ? ` · ${detail.item.stayStatus}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[#8A9A94]">{isVi ? 'Khách' : 'Guest'}</dt>
                <dd className="text-[#17221E]">{detail.item.guestName || '—'}</dd>
              </div>
              <div>
                <dt className="text-[#8A9A94]">{isVi ? 'Chủ nhà' : 'Host'}</dt>
                <dd className="text-[#17221E]">{detail.item.hostName || '—'}</dd>
              </div>
              {detail.item.ticketCode && (
                <div>
                  <dt className="text-[#8A9A94]">Ticket</dt>
                  <dd className="text-[#17221E]">
                    {detail.item.ticketCode} · {detail.item.ticketStatus} · {detail.item.ticketPriority}
                  </dd>
                </div>
              )}
              {detail.item.refundId && (
                <div>
                  <dt className="text-[#8A9A94]">{isVi ? 'Hoàn tiền' : 'Refund'}</dt>
                  <dd className="text-[#17221E]">
                    {detail.item.refundStatus} · {detail.item.refundAmountVnd.toLocaleString('vi-VN')} ₫
                  </dd>
                </div>
              )}
              {detail.item.notificationId && (
                <div className="col-span-2">
                  <dt className="text-[#8A9A94]">{isVi ? 'Email lỗi' : 'Failed email'}</dt>
                  <dd className="text-[#17221E]">
                    {detail.item.notificationKind} · {detail.item.notificationStatus} ·{' '}
                    {isVi ? `${detail.item.notificationAttempts} lần thử` : `${detail.item.notificationAttempts} attempts`}
                    {detail.item.notificationError ? ` · ${detail.item.notificationError}` : ''}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={detail.item.href}
                className="rounded-md border border-[#E5DFD3] px-3 py-1.5 text-xs font-medium text-[#17221E] hover:bg-[#FAF8F3]"
              >
                {isVi ? 'Mở hồ sơ liên quan' : 'Open related record'}
              </a>
              {detail.item.conversationId && (
                <a
                  href={`/admin/crm/guests`}
                  className="rounded-md border border-[#E5DFD3] px-3 py-1.5 text-xs font-medium text-[#17221E] hover:bg-[#FAF8F3]"
                >
                  {isVi ? 'Xem khách' : 'Guest profile'}
                </a>
              )}
            </div>

            {permissions.canAssign && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <h3 className="text-xs font-semibold text-[#17221E]">
                  {isVi ? 'Phân công phụ trách' : 'Assign owner'}
                </h3>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    value={detail.item.ownerId ?? ''}
                    onChange={(e) =>
                      void run(
                        'assign',
                        { action: 'assign', itemId: detail.item.id, staffId: e.target.value || null },
                        isVi ? 'Đã cập nhật người phụ trách.' : 'Owner updated.',
                      )
                    }
                    disabled={busy === 'assign'}
                    className="h-8 rounded-md border border-[#E5DFD3] bg-white px-2 text-xs text-[#17221E]"
                  >
                    <option value="">{isVi ? 'Chưa phân công' : 'Unassigned'}</option>
                    {data.staff.map((staff) => (
                      <option key={staff.id} value={staff.id}>
                        {staff.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy === 'assign'}
                    onClick={() =>
                      void run(
                        'assign',
                        { action: 'assign', itemId: detail.item.id, staffId: data.actor.id },
                        isVi ? 'Bạn đã nhận việc này.' : 'Assigned to you.',
                      )
                    }
                    className="rounded-md bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {isVi ? 'Nhận việc' : 'Assign to me'}
                  </button>
                </div>
              </section>
            )}

            {detail.item.ticketId && permissions.canResolve && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <h3 className="text-xs font-semibold text-[#17221E]">
                  {isVi ? 'Ghi nhận kết quả và đóng ticket' : 'Record outcome and close ticket'}
                </h3>
                <textarea
                  value={resolveSummary}
                  onChange={(e) => setResolveSummary(e.target.value)}
                  rows={3}
                  placeholder={isVi ? 'Đã xử lý thế nào, khách được hỗ trợ ra sao...' : 'What was done, how the guest was helped...'}
                  className="mt-2 w-full rounded-md border border-[#E5DFD3] p-2 text-xs"
                />
                <button
                  type="button"
                  disabled={busy === 'resolve' || resolveSummary.trim().length < 4}
                  onClick={() =>
                    void run(
                      'resolve',
                      { action: 'resolve', itemId: detail.item.id, summary: resolveSummary },
                      isVi ? 'Đã đóng ticket.' : 'Ticket closed.',
                    )
                  }
                  className="mt-2 rounded-md bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {isVi ? 'Đóng ticket' : 'Close ticket'}
                </button>
              </section>
            )}

            {permissions.canIntervene && detail.item.category === 'stay_overdue' && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <h3 className="text-xs font-semibold text-[#17221E]">
                  {isVi ? 'Can thiệp nghiệp vụ' : 'Business intervention'}
                </h3>
                {detail.item.kind === 'overdue_checkout' ? (
                  <button
                    type="button"
                    disabled={busy === 'confirm_checkout'}
                    onClick={() =>
                      void run(
                        'confirm_checkout',
                        { action: 'confirm_checkout', itemId: detail.item.id },
                        isVi ? 'Đã xác nhận trả phòng.' : 'Check-out confirmed.',
                      )
                    }
                    className="mt-2 rounded-md bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {isVi ? 'Xác nhận trả phòng' : 'Confirm check-out'}
                  </button>
                ) : (
                  <div className="mt-2 space-y-2">
                    <textarea
                      value={noShowNote}
                      onChange={(e) => setNoShowNote(e.target.value)}
                      rows={2}
                      placeholder={isVi ? 'Lý do ghi nhận khách không đến (bắt buộc)' : 'Why is this a no-show (required)'}
                      className="w-full rounded-md border border-[#E5DFD3] p-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy === 'report_no_show' || noShowNote.trim().length < 4}
                      onClick={() =>
                        void run(
                          'report_no_show',
                          { action: 'report_no_show', itemId: detail.item.id, note: noShowNote },
                          isVi ? 'Đã ghi nhận khách không đến.' : 'No-show recorded.',
                        )
                      }
                      className="rounded-md bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {isVi ? 'Ghi nhận không đến' : 'Record no-show'}
                    </button>
                  </div>
                )}
              </section>
            )}

            {permissions.canRetry && detail.item.notificationId && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <button
                  type="button"
                  disabled={busy === 'retry'}
                  onClick={() =>
                    void run(
                      'retry_notification',
                      { action: 'retry_notification', itemId: detail.item.id },
                      isVi ? 'Đã gửi lại email.' : 'Email retried.',
                    )
                  }
                  className="rounded-md bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {isVi ? 'Gửi lại email' : 'Retry email'}
                </button>
              </section>
            )}

            {permissions.canIntervene &&
              detail.item.extensionId &&
              detail.item.actions.includes('cancel_extension') && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <h3 className="text-xs font-semibold text-[#17221E]">
                  {isVi ? 'Giải phóng yêu cầu gia hạn' : 'Release this extension'}
                </h3>
                <p className="mt-1 text-[11px] text-[#53635D]">
                  {isVi
                    ? 'Hủy yêu cầu sẽ giải phóng phòng đang giữ, thông báo hai bên và ghi audit.'
                    : 'Cancelling releases the held room, notifies both sides and writes an audit entry.'}
                </p>
                <textarea
                  value={extensionReason}
                  onChange={(e) => setExtensionReason(e.target.value)}
                  rows={2}
                  placeholder={isVi ? 'Lý do (bắt buộc, tối thiểu 4 ký tự)' : 'Reason (required, 4+ characters)'}
                  className="mt-2 w-full rounded-md border border-[#E5DFD3] p-2 text-xs"
                />
                <button
                  type="button"
                  disabled={busy === 'cancel_extension' || extensionReason.trim().length < 4}
                  onClick={() =>
                    void run(
                      'cancel_extension',
                      { action: 'cancel_extension', itemId: detail.item.id, reason: extensionReason },
                      isVi ? 'Đã hủy yêu cầu gia hạn.' : 'Extension cancelled.',
                    )
                  }
                  className="mt-2 rounded-md border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#8A3B2A] disabled:opacity-50"
                >
                  {isVi ? 'Hủy yêu cầu & giải phóng phòng' : 'Cancel & release room'}
                </button>
              </section>
            )}

            {permissions.canNote && (
              <section className="mt-5 border-t border-[#E5DFD3] pt-4">
                <h3 className="text-xs font-semibold text-[#17221E]">
                  {isVi ? 'Ghi chú xử lý (nội bộ)' : 'Internal note'}
                </h3>
                <textarea
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  rows={2}
                  placeholder={isVi ? 'Đã liên hệ ai, kết quả ra sao...' : 'Who was contacted, what happened...'}
                  className="mt-2 w-full rounded-md border border-[#E5DFD3] p-2 text-xs"
                />
                <button
                  type="button"
                  disabled={busy === 'note' || noteBody.trim().length < 3}
                  onClick={() =>
                    void run(
                      'note',
                      { action: 'note', itemId: detail.item.id, body: noteBody, isInternal: true },
                      isVi ? 'Đã lưu ghi chú.' : 'Note saved.',
                    )
                  }
                  className="mt-2 rounded-md border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#17221E] disabled:opacity-50"
                >
                  {isVi ? 'Lưu ghi chú' : 'Save note'}
                </button>
              </section>
            )}

            <section className="mt-5 border-t border-[#E5DFD3] pt-4">
              <h3 className="text-xs font-semibold text-[#17221E]">
                {isVi ? 'Lịch sử xử lý' : 'Work log'}
              </h3>
              {detail.timeline.length === 0 ? (
                <p className="mt-2 text-xs text-[#8A9A94]">
                  {isVi ? 'Chưa có ghi chú nào.' : 'No notes yet.'}
                </p>
              ) : (
                <ul data-ops-timeline className="mt-2 space-y-2">
                  {detail.timeline.map((entry) => (
                    <li key={entry.id} className="rounded-md bg-[#FAF8F3] px-3 py-2 text-xs">
                      <p className="text-[11px] text-[#8A9A94]">
                        {fmtDateTime(entry.at)} · {entry.actor} · {entry.kind}
                      </p>
                      <p className="mt-0.5 text-[#17221E]">{entry.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
