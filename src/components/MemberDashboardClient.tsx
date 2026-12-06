'use client';

import Link from 'next/link';
import { NotificationPreferencesCard } from '@/components/NotificationPreferencesCard';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Bookmark,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Compass,
  CreditCard,
  ExternalLink,
  KeyRound,
  LifeBuoy,
  MapPin,
  MessageCircle,
  Paperclip,
  Plus,
  RefreshCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import type { StayPolicySnapshot } from '@/lib/stay-policy';
import { getTodayIsoVietnam } from '@/lib/dates';
import { localizeGuestError } from '@/lib/error-copy';
import { StayPolicyButton } from '@/components/StayPolicyGroups';
import {
  formatBookingStatusLabel,
  formatCancellationPolicyLabel,
  formatCountNoun,
  formatNightsLabel,
  formatPaymentAxisStatusLabel,
  formatDateTimeLabel,
  formatStayDateLabel,
  formatRefundAxisStatusLabel,
  formatStayAxisStatusLabel,
} from '@/lib/i18n';
import {
  classifyTripStage,
  tripActionsFor,
  TRIP_STAGE_HINT,
  TRIP_STAGE_LABEL,
  type TripAction,
  type TripStage,
} from '@/lib/trip-stage';
import { GatewayCheckoutPanel } from './GatewayCheckoutPanel';
import { StayExtensionPanel, type StayExtensionSummary } from './StayExtensionPanel';
import { TripExtrasSection } from './TripExtrasSection';
import { usePreferences } from './PreferencesProvider';
import { formatPartyLabel, partyFromCounts } from '@/lib/party';

export interface MemberDashboardData {
  bookings: Array<{
    id: string;
    stayId: string;
    bookingCode: string;
    staySlug: string;
    titleEn: string;
    titleVi: string;
    heroImage: string;
    destinationNameEn: string;
    destinationNameVi: string;
    roomNameEn: string;
    roomNameVi: string;
    businessModel: string;
    status: string;
    bookingStatus: string;
    stayStatus: string;
    guestCheckinConfirmedAt: string | null;
    hostCheckinConfirmedAt: string | null;
    checkoutConfirmedAt: string | null;
    expectedArrivalTime: string | null;
    arrivalNote: string;
    flightInfo: string;
    paymentStatus: string;
    payoutStatus: string;
    refundStatus: string;
    appliedServiceFeeRate: number;
    promotionCode: string | null;
    promotionDiscountVnd: number;
    promotionFundingSource: string | null;
    checkIn: string;
    checkOut: string;
    nights: number;
    guestsCount: number;
    /** Who is coming — absent on bookings made before the composition existed. */
    adultsCount?: number;
    childrenCount?: number;
    infantsCount?: number;
    petsCount?: number;
    wholesaleTotalVnd: number;
    serviceFeeVnd: number;
    feeOnlineVnd: number;
    payAtCheckinVnd: number;
    vatDiscountVnd: number;
    rewardCreditUsedVnd: number;
    guestTotalVnd: number;
    rewardCreditEarnedVnd: number;
    paymentIntentId: string | null;
    paidAt: string | null;
    mismatchReason: string;
    cancellationPolicy: string;
    /** Frozen policy from booking time; null on older bookings. */
    policySnapshot: StayPolicySnapshot | null;
    refundAmountVnd: number;
    creditIssuedVnd: number;
    extensions: StayExtensionSummary[];
    wifiDownloadMbps: number | null;
    wifiUploadMbps: number | null;
    wifiJitterMs: number | null;
    verificationTier: string;
    isWifiVerified: boolean;
    isWorkReady: boolean;
    speedtestProofUrl: string | null;
    workspaceVideoUrl: string | null;
    hostWhatsapp: string;
    exactAddress: string | null;
    checkinInstructionsEn: string | null;
    checkinInstructionsVi: string | null;
    notifications: Array<{
      id: string;
      channel: string;
      subject: string;
      status: string;
      createdAt: string;
    }>;
    refundRequests: Array<{
      id: string;
      refundType: string;
      amountVnd: number;
      status: string;
      reason: string;
      decisionNote: string;
      createdAt: string;
      processedAt: string | null;
    }>;
  }>;
  supportTickets: Array<{
    id: string;
    ticketCode: string;
    category: string;
    issueSubCategory: string;
    priority: string;
    status: string;
    bookingId: string | null;
    bookingCode: string | null;
    stayId: string | null;
    stayTitleEn: string | null;
    stayTitleVi: string | null;
    subject: string;
    description: string;
    resolutionSummary: string;
    attachments: string[];
    messages: Array<{
      id: string;
      senderName: string;
      senderRole: string;
      body: string;
      attachments: string[];
      createdAt: string;
    }>;
    createdAt: string;
    updatedAt: string;
  }>;
  savedStays: Array<{
    id: string;
    slug: string;
    titleEn: string;
    titleVi: string;
    heroImage: string;
    wifiDownloadMbps: number | null;
    destinationNameEn: string;
    destinationNameVi: string;
    monthDisplayVnd: number;
  }>;
  rsvps: Array<{
    id: string;
    titleEn: string;
    titleVi: string;
    cityEn: string;
    cityVi: string;
    eventDate: string;
    venueEn: string;
    venueVi: string;
  }>;
}

type Booking = MemberDashboardData['bookings'][number];

/**
 * Guest dashboard, rebuilt around the one question a guest actually has when
 * they open it: "what is my next stay and what does it need from me right
 * now?" — the same answer Airbnb's Trips and Booking's My bookings lead with.
 *
 * Layout, top to bottom: a slim greeting with the reward credit in context,
 * a sticky anchor strip, a "needs your attention" rail that aggregates every
 * pending guest action across bookings and tickets, a hero card for the
 * current/next trip (countdown over the photo, stage actions, details behind
 * a toggle), compact rows for every other trip, a membership strip, saved
 * stays + meetup RSVPs as two rails, and the support hub — collapsed by
 * default, entered per booking. Account identifiers (email, VAT) live in the
 * account page, not on the guest's living room.
 */
export function MemberDashboardClient({
  user,
  data,
}: {
  user: SessionUser;
  data: MemberDashboardData;
}) {
  const { locale, formatMoney, premiumRewardPct } = usePreferences();
  const isVi = locale === 'vi';
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payingBookingId, setPayingBookingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // My Trips = stay management hub, grouped by journey stage.
  const [tripTab, setTripTab] = useState<TripStage>('upcoming');
  const [journeyBusy, setJourneyBusy] = useState<string | null>(null);
  const [journeyError, setJourneyError] = useState('');
  const [arrivalOpenFor, setArrivalOpenFor] = useState<string | null>(null);
  const [arrivalTime, setArrivalTime] = useState('');
  const [arrivalFlight, setArrivalFlight] = useState('');
  const [arrivalNote, setArrivalNote] = useState('');
  const [msgOpenFor, setMsgOpenFor] = useState<string | null>(null);
  const [msgThread, setMsgThread] = useState<
    Array<{ id: string; senderName: string; senderRole: string; body: string; createdAt: string }>
  >([]);
  const [msgDraft, setMsgDraft] = useState('');
  const [msgBusy, setMsgBusy] = useState(false);
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);

  // Unified Support Center state
  const [tickets, setTickets] = useState(data.supportTickets);
  const [ticketFormOpen, setTicketFormOpen] = useState(false);
  const [ticketCategory, setTicketCategory] = useState<
    'booking' | 'property_wifi' | 'payment' | 'general'
  >('property_wifi');
  const [ticketSubCategory, setTicketSubCategory] = useState('wifi_speed_mismatch');
  const [ticketBookingId, setTicketBookingId] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDescription, setTicketDescription] = useState('');
  const [ticketAttachmentInput, setTicketAttachmentInput] = useState('');
  const [ticketAttachments, setTicketAttachments] = useState<string[]>([]);
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketError, setTicketError] = useState('');
  // Collapsed by default: the hub shows status at a glance and opens a thread
  // only when the guest taps it (or when the rail deep-links into one).
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyBusyId, setReplyBusyId] = useState<string | null>(null);

  async function refreshTickets(selectId?: string) {
    const res = await fetch('/api/support/tickets');
    const json = await res.json().catch(() => null);
    if (res.ok && json?.ok && Array.isArray(json.tickets)) {
      setTickets(json.tickets);
      if (selectId) setExpandedTicketId(selectId);
    }
  }

  async function submitGuestCheckin(bookingId: string, bookingCode: string) {
    setJourneyBusy(`${bookingId}:checkin`);
    setJourneyError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ side: 'guest' }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setJourneyError(
          localizeGuestError(json?.error?.message ?? 'Could not confirm check-in.', locale)
        );
        return;
      }
      setNotice(
        isVi
          ? `Đã xác nhận bạn nhận phòng cho đơn ${bookingCode}.`
          : `Check-in confirmed for ${bookingCode}.`
      );
      router.refresh();
    } finally {
      setJourneyBusy(null);
    }
  }

  async function submitArrival(bookingId: string, bookingCode: string) {
    setJourneyBusy(`${bookingId}:arrival`);
    setJourneyError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/arrival`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedArrivalTime: arrivalTime.trim() || null,
          flightInfo: arrivalFlight.trim() || null,
          arrivalNote: arrivalNote.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setJourneyError(
          localizeGuestError(json?.error?.message ?? 'Could not save arrival details.', locale)
        );
        return;
      }
      setArrivalOpenFor(null);
      setNotice(
        isVi
          ? `Đã lưu giờ đến dự kiến cho đơn ${bookingCode}. Chủ nhà sẽ thấy thông tin này.`
          : `Arrival details saved for ${bookingCode}. Your host can see them.`
      );
      router.refresh();
    } finally {
      setJourneyBusy(null);
    }
  }

  async function openHostThread(staySlug: string) {
    setMsgOpenFor(staySlug);
    setMsgBusy(true);
    try {
      const res = await fetch(`/api/stays/${encodeURIComponent(staySlug)}/contact`);
      const json = await res.json().catch(() => null);
      setMsgThread(Array.isArray(json?.messages) ? json.messages : []);
    } finally {
      setMsgBusy(false);
    }
  }

  async function sendHostMessage(staySlug: string) {
    const body = msgDraft.trim();
    if (body.length < 2) return;
    setMsgBusy(true);
    try {
      const res = await fetch(`/api/stays/${encodeURIComponent(staySlug)}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setMsgDraft('');
        await openHostThread(staySlug);
      }
    } finally {
      setMsgBusy(false);
    }
  }

  /** Guest already checked in on the ground but the system is not updated. */
  function reportUnconfirmedCheckin(bookingId: string, bookingCode: string, stayTitle: string) {
    openSupportForBooking(bookingId, bookingCode, stayTitle);
    setTicketCategory('booking');
    setTicketSubCategory('checkin_not_confirmed');
    setTicketSubject(
      isVi
        ? `Đã nhận phòng nhưng hệ thống chưa xác nhận (${bookingCode})`
        : `Checked in but the system is not updated (${bookingCode})`
    );
    setTicketDescription(
      isVi
        ? 'Tôi đã nhận phòng thực tế nhưng chưa/không thể xác nhận trên hệ thống. Nhờ đội ngũ kiểm tra và cập nhật giúp.'
        : 'I have physically checked in but the system is not updated. Please verify and update my stay.'
    );
    setNotice(
      isVi
        ? 'Đã mở phiếu hỗ trợ. Đội ngũ vận hành có thể xác nhận thay và lưu lại nhật ký xử lý.'
        : 'Support ticket opened. Our operations team can confirm on your behalf with an audit log.'
    );
  }

  function openSupportForBooking(bookingId: string, bookingCode: string, stayTitle: string) {
    setTicketFormOpen(true);
    setTicketBookingId(bookingId);
    setTicketCategory('property_wifi');
    setTicketSubCategory('wifi_speed_mismatch');
    setTicketSubject(
      isVi ? `Hỗ trợ đơn ${bookingCode} (${stayTitle})` : `Support for ${bookingCode} (${stayTitle})`
    );
    setTicketError('');
    const el = document.getElementById('support-center');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  function addAttachmentUrl() {
    const trimmed = ticketAttachmentInput.trim();
    if (!trimmed) return;
    if (
      !trimmed.startsWith('https://') &&
      !trimmed.startsWith('http://') &&
      !trimmed.startsWith('/api/uploads/') &&
      !trimmed.startsWith('/images/')
    ) {
      setTicketError(
        isVi
          ? 'Link đính kèm phải bắt đầu bằng https:// hoặc /api/uploads/.'
          : 'Attachment link must start with https:// or /api/uploads/.'
      );
      return;
    }
    if (ticketAttachments.length < 5 && !ticketAttachments.includes(trimmed)) {
      setTicketAttachments((prev) => [...prev, trimmed]);
      setTicketAttachmentInput('');
      setTicketError('');
    }
  }

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    setTicketSubmitting(true);
    setTicketError('');
    try {
      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: ticketCategory,
          issueSubCategory: ticketSubCategory,
          bookingId: ticketBookingId || null,
          subject: ticketSubject,
          description: ticketDescription,
          attachments: ticketAttachments,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setTicketError(localizeGuestError(json.error?.message, locale));
        return;
      }
      setTicketSubject('');
      setTicketDescription('');
      setTicketAttachments([]);
      setTicketAttachmentInput('');
      setTicketFormOpen(false);
      await refreshTickets(json.ticket?.id);
    } finally {
      setTicketSubmitting(false);
    }
  }

  async function handleReplyTicket(e: React.FormEvent, ticketId: string) {
    e.preventDefault();
    const body = (replyDrafts[ticketId] ?? '').trim();
    if (body.length < 2) return;
    setReplyBusyId(ticketId);
    try {
      const res = await fetch(`/api/support/tickets/${ticketId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
        await refreshTickets(ticketId);
      } else {
        setNotice(localizeGuestError(json?.error?.message, locale));
      }
    } finally {
      setReplyBusyId(null);
    }
  }

  async function handleCancel(bookingId: string, bookingCode: string) {
    const confirmMsg = isVi
      ? `Hủy đặt phòng ${bookingCode}? Ngày ở sẽ được mở lại và việc hoàn tiền áp dụng theo chính sách hủy của chỗ ở.`
      : `Cancel booking ${bookingCode}? Your dates will be released and eligible refunds follow the property’s cancellation policy.`;
    if (typeof window !== 'undefined' && !window.confirm(confirmMsg)) {
      return;
    }
    setBusyId(bookingId);
    setNotice('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
      const json = await res.json();
      if (!json.ok) {
        setNotice(localizeGuestError(json.error?.message, locale));
      } else {
        const out = json.outcome;
        setNotice(
          isVi
            ? `Đã hủy đặt phòng. Hoàn tiền mặt: ${formatMoney(out.refundAmountVnd)}, tiền thưởng hoàn lại: ${formatMoney(out.creditIssuedVnd)}.`
            : `Booking cancelled. Cash refund: ${formatMoney(out.refundAmountVnd)}, account credit: ${formatMoney(out.creditIssuedVnd)}.`
        );
        window.location.reload();
      }
    } finally {
      setBusyId(null);
    }
  }

  function renderStatusBadge(status: string) {
    const map: Record<string, string> = {
      RESERVED_LOCKED: 'bg-[#E7F1EC] text-[#164E3F]',
      CHECKED_IN_COMPLETED: 'bg-[#164E3F] text-white',
      PENDING_PAYMENT: 'bg-[#FAF8F3] text-[#A67C2E] border border-[#A67C2E]/35',
      REFUNDED_WIFI_MISMATCH: 'bg-[#FAEDE5] text-[#C25E28]',
      confirmed: 'bg-[#E7F1EC] text-[#164E3F]',
      cancelled: 'bg-[#FAEDE5] text-[#C25E28]',
    };
    return map[status] ?? 'bg-[#F2EDE3] text-[#17221E]';
  }

  function refundTimelineText(status: string) {
    if (status === 'completed' || status === 'refunded' || status === 'approved') {
      return isVi
        ? 'Đã duyệt hoàn tiền (3 đến 5 ngày làm việc qua phương thức thanh toán gốc)'
        : 'Approved / Completed (3–5 business days to original payment method)';
    }
    if (status === 'pending_review' || status === 'requested' || status === 'partial_refunded') {
      return isVi ? 'Đang kiểm tra bởi bộ phận Tài chính (1–2 ngày làm việc)' : 'Under Finance review (1–2 business days)';
    }
    if (status === 'rejected') {
      return isVi ? 'Từ chối theo chính sách hủy phòng' : 'Declined per cancellation policy';
    }
    return isVi ? 'Không phát sinh' : 'None';
  }

  const TICKET_CATEGORY_LABEL: Record<string, { en: string; vi: string }> = {
    property_wifi: { en: 'Property & Wi-Fi', vi: 'Chỗ ở & Wi-Fi' },
    booking: { en: 'Booking & check-in', vi: 'Đặt phòng & nhận phòng' },
    payment: { en: 'Payment & refund', vi: 'Thanh toán & hoàn tiền' },
    general: { en: 'General', vi: 'Chung' },
  };
  const TICKET_ISSUE_LABEL: Record<string, { en: string; vi: string }> = {
    wifi_speed_mismatch: { en: 'Wi-Fi speed / stability', vi: 'Tốc độ / ổn định Wi-Fi' },
    amenity_condition: { en: 'Amenities / condition', vi: 'Tiện nghi / vệ sinh' },
    checkin_not_confirmed: { en: 'Check-in access', vi: 'Hướng dẫn nhận phòng' },
    dates_change: { en: 'Dates / cancellation', vi: 'Ngày ở / hủy đơn' },
    refund_status: { en: 'Refund status', vi: 'Tra soát hoàn tiền' },
    general_question: { en: 'General question', vi: 'Tư vấn chung' },
  };
  const ticketMetaLabel = (t: MemberDashboardData['supportTickets'][number]) => {
    const cat =
      TICKET_CATEGORY_LABEL[t.category]?.[locale] ?? t.category.replace(/_/g, ' ');
    const issue = t.issueSubCategory
      ? (TICKET_ISSUE_LABEL[t.issueSubCategory]?.[locale] ?? t.issueSubCategory.replace(/_/g, ' '))
      : null;
    return issue ? `${cat} · ${issue}` : cat;
  };

  function formatSupportStatusLabel(status: string) {
    const map: Record<string, { en: string; vi: string }> = {
      open: { en: 'Open', vi: 'Đang mở' },
      in_progress: { en: 'In progress', vi: 'Đang xử lý' },
      waiting_user: { en: 'Waiting for you', vi: 'Chờ phản hồi' },
      resolved: { en: 'Resolved', vi: 'Đã giải quyết' },
      closed: { en: 'Closed', vi: 'Đã đóng' },
    };
    return map[status]?.[locale] ?? status.replace('_', ' ');
  }

  // Group bookings into the three journey stages (stage from confirmations).
  const tripsByStage: Record<TripStage, Booking[]> = {
    upcoming: [],
    in_stay: [],
    completed: [],
  };
  for (const booking of data.bookings) {
    tripsByStage[classifyTripStage(booking)].push(booking);
  }
  const stageActions = (booking: Booking) =>
    tripActionsFor(classifyTripStage(booking), {
      guestConfirmed: Boolean(booking.guestCheckinConfirmedAt),
      pendingPayment: booking.status === 'PENDING_PAYMENT',
      cancelled:
        booking.status === 'cancelled' ||
        booking.status === 'REFUNDED_WIFI_MISMATCH' ||
        booking.bookingStatus === 'cancelled',
      noShow: booking.stayStatus === 'no_show',
      // Review only for stays that were actually checked out and completed.
      completedStay: booking.stayStatus === 'checked_out',
    });
  const isCancelled = (b: Booking) =>
    b.status === 'cancelled' ||
    b.status === 'REFUNDED_WIFI_MISMATCH' ||
    b.bookingStatus === 'cancelled';

  // The hero is the stay happening now, else the nearest one still ahead —
  // exactly the card Airbnb puts at the top of Trips.
  const today = getTodayIsoVietnam();
  const daysFromToday = (iso: string) =>
    Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000);
  const liveStay = tripsByStage.in_stay.find((b) => !isCancelled(b)) ?? null;
  const nextUpcoming =
    tripsByStage.upcoming
      .filter((b) => !isCancelled(b))
      .sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0] ?? null;
  const hero = liveStay ?? nextUpcoming;

  function heroCountdown(b: Booking): string {
    if (classifyTripStage(b) === 'in_stay') {
      const day = Math.min(Math.max(daysFromToday(b.checkIn) + 1, 1), b.nights);
      return isVi ? `Đang ở · ngày ${day}/${b.nights}` : `In stay · day ${day}/${b.nights}`;
    }
    const d = daysFromToday(b.checkIn);
    if (d <= 0) return isVi ? 'Hôm nay bạn nhận phòng' : 'You check in today';
    if (d === 1) return isVi ? 'Ngày mai bạn nhận phòng' : 'You check in tomorrow';
    return isVi ? `Còn ${d} ngày nữa bạn nhận phòng` : `${d} days to check-in`;
  }

  /** Scroll a booking into view (hero or row), expanding its details first. */
  function focusBooking(bookingId: string) {
    const booking = data.bookings.find((b) => b.id === bookingId);
    if (!booking) return;
    setExpandedBookingId(bookingId);
    if (hero?.id !== bookingId) setTripTab(classifyTripStage(booking));
    window.setTimeout(() => {
      document
        .getElementById(`booking-${bookingId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  // B2 — every pending guest action across bookings, extensions and tickets,
  // aggregated so nothing waits behind a tab or an expand toggle.
  type ActionItem = { key: string; label: string; href?: string; onClick?: () => void };
  const actionItems: ActionItem[] = [];
  for (const b of data.bookings) {
    if (isCancelled(b)) continue;
    const title = isVi ? b.titleVi : b.titleEn;
    const actions = stageActions(b);
    const has = (a: TripAction) => actions.includes(a);
    if (b.status === 'PENDING_PAYMENT') {
      actionItems.push({
        key: `${b.id}:pay`,
        label: isVi ? `Thanh toán phí giữ chỗ — ${title}` : `Pay the reservation fee — ${title}`,
        onClick: () => focusBooking(b.id),
      });
    }
    if (has('confirm_checkin')) {
      actionItems.push({
        key: `${b.id}:confirm`,
        label: isVi ? `Xác nhận đã nhận phòng — ${title}` : `Confirm check-in — ${title}`,
        onClick: () => focusBooking(b.id),
      });
    }
    if (classifyTripStage(b) === 'in_stay') {
      actionItems.push({
        key: `${b.id}:care`,
        label: isVi
          ? `Trả lời hỏi thăm sau nhận phòng — ${title}`
          : `Answer the post check-in check — ${title}`,
        href: `/care/${b.id}`,
      });
    }
    // "Check-out not updated?" only belongs in the rail once the stay is over;
    // during the stay the /care check-in covers the same ground (no double ask).
    if (has('checkout_help') && classifyTripStage(b) === 'completed') {
      actionItems.push({
        key: `${b.id}:checkout`,
        label: isVi ? `Trả phòng chưa cập nhật — ${title}` : `Check-out not updated — ${title}`,
        onClick: () => reportUnconfirmedCheckin(b.id, b.bookingCode, title),
      });
    }
    if (has('review')) {
      actionItems.push({
        key: `${b.id}:review`,
        label: isVi ? `Viết đánh giá — ${title}` : `Write a review — ${title}`,
        href: `/stays/${b.staySlug}#guest-reviews`,
      });
    }
    for (const ext of b.extensions ?? []) {
      if (ext.status === 'awaiting_payment') {
        actionItems.push({
          key: `${b.id}:ext:${ext.id}`,
          label: isVi
            ? `Thanh toán phí gia hạn đến ${formatStayDateLabel(ext.requestedCheckOut, locale)} — ${title}`
            : `Pay the extension to ${formatStayDateLabel(ext.requestedCheckOut, locale)} — ${title}`,
          onClick: () => focusBooking(b.id),
        });
      }
    }
  }
  for (const t of tickets) {
    if (t.status === 'waiting_user') {
      actionItems.push({
        key: `ticket:${t.id}`,
        label: isVi
          ? `Phiếu ${t.ticketCode} chờ bạn trả lời`
          : `Ticket ${t.ticketCode} awaits your reply`,
        onClick: () => {
          setExpandedTicketId(t.id);
          document.getElementById('support-center')?.scrollIntoView({ behavior: 'smooth' });
        },
      });
    }
  }

  /**
   * The stage actions a trip card offers — same verbs as before the rebuild,
   * but split by prominence: three primary CTAs on the card face (the rule
   * Airbnb and Booking both follow — one screen, one decision), everything
   * else as quiet secondary links inside the details.
   */
  const primaryActionsFor = (stage: TripStage, pendingPayment: boolean): TripAction[] =>
    pendingPayment
      ? ['pay_fee', 'cancel', 'support']
      : stage === 'upcoming'
        ? ['confirm_checkin', 'update_arrival', 'message_host']
        : stage === 'in_stay'
          ? ['confirm_checkin', 'message_host', 'support']
          : ['review', 'book_again', 'support'];

  const actionButtons = (
    b: Booking,
    has: (a: TripAction) => boolean,
    stage: TripStage,
    which: 'primary' | 'secondary'
  ) => {
    const pendingPayment = b.status === 'PENDING_PAYMENT';
    const wanted = primaryActionsFor(stage, pendingPayment);
    const show = (a: TripAction) => (which === 'primary' ? wanted.includes(a) : !wanted.includes(a));
    const primaryCta = (
      key: string,
      onClick: () => void,
      icon: React.ReactNode,
      label: string,
      disabled = false
    ) => (
      <button
        key={key}
        type="button"
        disabled={disabled}
        onClick={onClick}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#164E3F] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
      >
        {icon}
        {label}
      </button>
    );
    const secondaryLink = (
      key: string,
      onClick: () => void,
      icon: React.ReactNode,
      label: string,
      disabled = false
    ) => (
      <button
        key={key}
        type="button"
        disabled={disabled}
        onClick={onClick}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3] disabled:opacity-60"
      >
        {icon}
        {label}
      </button>
    );
    const buttons: React.ReactNode[] = [];

    if (show('pay_fee') && pendingPayment) {
      buttons.push(
        primaryCta(
          'pay',
          () => setPayingBookingId(payingBookingId === b.id ? null : b.id),
          <CreditCard className="h-4 w-4" />,
          isVi ? `Thanh toán ${formatMoney(b.feeOnlineVnd)}` : `Pay ${formatMoney(b.feeOnlineVnd)}`
        )
      );
    }
    if (show('confirm_checkin') && has('confirm_checkin')) {
      buttons.push(
        primaryCta(
          'confirm',
          () => submitGuestCheckin(b.id, b.bookingCode),
          <CalendarCheck className="h-4 w-4" />,
          journeyBusy === `${b.id}:checkin`
            ? isVi
              ? 'Đang lưu...'
              : 'Saving...'
            : isVi
              ? 'Tôi đã nhận phòng'
              : 'I have checked in',
          journeyBusy === `${b.id}:checkin`
        )
      );
    }
    if (show('update_arrival') && has('update_arrival')) {
      buttons.push(
        primaryCta(
          'arrival',
          () => {
            setArrivalOpenFor(arrivalOpenFor === b.id ? null : b.id);
            setArrivalTime(b.expectedArrivalTime ?? '');
            setArrivalFlight(b.flightInfo ?? '');
            setArrivalNote(b.arrivalNote ?? '');
          },
          <Clock className="h-4 w-4" />,
          b.expectedArrivalTime
            ? isVi
              ? `Giờ đến ${b.expectedArrivalTime}`
              : `Arriving ${b.expectedArrivalTime}`
            : isVi
              ? 'Báo giờ đến'
              : 'Arrival time'
        )
      );
    }
    if (show('review') && has('review')) {
      buttons.push(
        <Link
          key="review"
          href={`/stays/${b.staySlug}#guest-reviews`}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#164E3F] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0F392E]"
        >
          <Star className="h-4 w-4" />
          {isVi ? 'Viết đánh giá' : 'Write a review'}
        </Link>
      );
    }
    if (show('message_host') && has('message_host')) {
      buttons.push(
        primaryCta(
          'message',
          () => openHostThread(b.staySlug),
          <MessageCircle className="h-4 w-4" />,
          isVi ? 'Nhắn chủ nhà' : 'Message host'
        )
      );
    }
    if (show('support') && has('support')) {
      const supportLabel = isVi ? 'Báo sự cố / Hỗ trợ' : 'Report issue / Support';
      buttons.push(
        which === 'primary'
          ? primaryCta(
              'support',
              () => openSupportForBooking(b.id, b.bookingCode, isVi ? b.titleVi : b.titleEn),
              <LifeBuoy className="h-4 w-4" />,
              supportLabel
            )
          : secondaryLink(
              'support',
              () => openSupportForBooking(b.id, b.bookingCode, isVi ? b.titleVi : b.titleEn),
              <LifeBuoy className="h-3.5 w-3.5 text-[#164E3F]" />,
              supportLabel
            )
      );
    }
    if (show('checkout_help') && has('checkout_help')) {
      buttons.push(
        secondaryLink(
          'checkout-help',
          () => reportUnconfirmedCheckin(b.id, b.bookingCode, isVi ? b.titleVi : b.titleEn),
          <LifeBuoy className="h-3.5 w-3.5" />,
          isVi ? 'Chưa thấy cập nhật trả phòng?' : 'Check-out not updated?'
        )
      );
    }
    if (show('cancel') && has('cancel')) {
      buttons.push(
        <button
          key="cancel"
          type="button"
          disabled={busyId === b.id}
          onClick={() => handleCancel(b.id, b.bookingCode)}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-[#C25E28]/40 px-3 py-2 text-xs font-semibold text-[#C25E28] hover:bg-[#FAEDE5] disabled:opacity-60"
        >
          {busyId === b.id ? '...' : isVi ? 'Hủy đặt phòng' : 'Cancel booking'}
        </button>
      );
    }
    if (show('book_again') && has('book_again')) {
      buttons.push(
        <Link
          key="again"
          href={`/stays/${b.staySlug}`}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#164E3F] hover:bg-[#FAF8F3]"
        >
          <RefreshCcw className="h-3.5 w-3.5" />
          {isVi ? 'Đặt lại chỗ này' : 'Book again'}
        </Link>
      );
    }
    if (show('local_guide') && has('local_guide')) {
      buttons.push(
        <Link
          key="guide"
          href={`/stays/${b.staySlug}#neighborhood`}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
        >
          <Compass className="h-3.5 w-3.5 text-[#164E3F]" />
          {isVi ? 'Quanh chỗ ở' : 'Around the stay'}
        </Link>
      );
    }
    if (show('community') && has('community')) {
      buttons.push(
        <Link
          key="community"
          href="/community"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
        >
          <Users className="h-3.5 w-3.5 text-[#164E3F]" />
          {isVi ? 'Gặp gỡ cộng đồng' : 'Community events'}
        </Link>
      );
    }
    if (which === 'secondary' && stage === 'upcoming' && has('confirm_checkin')) {
      buttons.push(
        <button
          key="cannot-confirm"
          type="button"
          onClick={() => reportUnconfirmedCheckin(b.id, b.bookingCode, isVi ? b.titleVi : b.titleEn)}
          className="min-h-[40px] px-1 text-[11px] font-semibold text-[#164E3F] underline underline-offset-4"
        >
          {isVi ? 'Đã nhận phòng nhưng không xác nhận được?' : 'Checked in but cannot confirm?'}
        </button>
      );
    }

    if (buttons.length === 0) return null;
    return (
      <div
        data-action-set={which}
        className={
          which === 'primary'
            ? 'grid gap-2 sm:flex sm:flex-wrap'
            : 'flex flex-wrap gap-2 border-t border-[#E5DFD3] pt-3'
        }
      >
        {buttons}
      </div>
    );
  };

  /** Everything a trip card holds behind its details toggle. */
  const bookingDetail = (
    b: Booking,
    stage: TripStage,
    has: (a: TripAction) => boolean,
    relatedTickets: MemberDashboardData['supportTickets']
  ) => (
    <div className="space-y-3">
      {has('confirm_checkin') && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? 'Xác nhận sau khi bạn đã nhận chìa khóa. Chủ nhà cũng xác nhận bàn giao; kỳ lưu trú chuyển sang "Đang lưu trú" khi cả hai bên đã xác nhận.'
            : 'Confirm once you have the keys. Your host confirms the handover too; the stay moves to "In stay" when both sides have confirmed.'}
        </p>
      )}

      {arrivalOpenFor === b.id && (
        <div className="space-y-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3 text-xs">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-[#17221E]">
                {isVi ? 'Giờ đến dự kiến' : 'Expected arrival time'}
              </span>
              <input
                type="time"
                value={arrivalTime}
                onChange={(e) => setArrivalTime(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-[#17221E]">
                {isVi ? 'Chuyến bay / phương tiện' : 'Flight / transport'}
              </span>
              <input
                type="text"
                value={arrivalFlight}
                onChange={(e) => setArrivalFlight(e.target.value)}
                placeholder={isVi ? 'VD: VN123' : 'e.g. VN123'}
                className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block font-semibold text-[#17221E]">
              {isVi ? 'Ghi chú cho chủ nhà' : 'Note for the host'}
            </span>
            <textarea
              value={arrivalNote}
              onChange={(e) => setArrivalNote(e.target.value)}
              rows={2}
              placeholder={isVi ? 'VD: đến muộn, cần gửi chìa khóa' : 'e.g. late arrival, key pickup'}
              className="w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-2"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={journeyBusy === `${b.id}:arrival`}
              onClick={() => submitArrival(b.id, b.bookingCode)}
              className="min-h-[40px] rounded-xl bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {journeyBusy === `${b.id}:arrival`
                ? isVi
                  ? 'Đang lưu...'
                  : 'Saving...'
                : isVi
                  ? 'Lưu giờ đến'
                  : 'Save arrival'}
            </button>
            <button
              type="button"
              onClick={() => setArrivalOpenFor(null)}
              className="min-h-[40px] rounded-xl border border-[#E5DFD3] px-3.5 py-2 text-xs font-semibold text-[#53635D]"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
          </div>
        </div>
      )}

      {msgOpenFor === b.staySlug && (
        <div className="space-y-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3 text-xs">
          <div className="flex items-center justify-between font-semibold text-[#17221E]">
            <span>{isVi ? 'Tin nhắn với chủ nhà' : 'Messages with the host'}</span>
            <button type="button" onClick={() => setMsgOpenFor(null)} className="text-[#53635D]">
              {isVi ? 'Đóng' : 'Close'}
            </button>
          </div>
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {msgThread.length === 0 ? (
              <p className="text-[#53635D]">
                {isVi
                  ? 'Chưa có tin nhắn nào. Gửi lời chào hoặc hỏi thông tin nhận phòng.'
                  : 'No messages yet. Say hello or ask about check-in.'}
              </p>
            ) : (
              msgThread.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg px-2.5 py-1.5 ${
                    m.senderRole === 'guest' ? 'bg-[#E7F1EC] text-[#164E3F]' : 'bg-white text-[#17221E]'
                  }`}
                >
                  <div className="text-[10px] font-semibold text-[#53635D]">
                    {m.senderName} · {m.createdAt.slice(0, 10)}
                  </div>
                  <div>{m.body}</div>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={msgDraft}
              onChange={(e) => setMsgDraft(e.target.value)}
              placeholder={isVi ? 'Nhập tin nhắn...' : 'Write a message...'}
              className="h-10 min-w-0 flex-1 rounded-lg border border-[#E5DFD3] bg-white px-2.5"
            />
            <button
              type="button"
              disabled={msgBusy || msgDraft.trim().length < 2}
              onClick={() => sendHostMessage(b.staySlug)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {isVi ? 'Gửi' : 'Send'}
            </button>
          </div>
        </div>
      )}

      {(has('cancel') || stage !== 'upcoming') && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[11px] text-[#53635D]">
          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-[#164E3F]" />
          {isVi
            ? `Chính sách hủy: ${formatCancellationPolicyLabel(b.cancellationPolicy, locale)}.`
            : `Cancellation: ${formatCancellationPolicyLabel(b.cancellationPolicy, locale)}.`}
          {b.policySnapshot ? (
            <>
              {' '}
              <StayPolicyButton
                policy={b.policySnapshot}
                locale={locale}
                label={isVi ? 'Nội quy đã đồng ý' : 'Agreed house rules'}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#164E3F] underline-offset-4 hover:underline"
              />
            </>
          ) : null}
        </div>
      )}

      {/* 5-Axis lifecycle record: kept for finished trips only, so live
          stays stay action-first and uncluttered. */}
      {stage === 'completed' && (
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#E5DFD3] bg-[#FAF8F3]/70 p-3 text-[11px] sm:grid-cols-5">
          <div>
            <div className="text-[#53635D]">{isVi ? 'Trạng thái đơn' : 'Booking'}</div>
            <div className="font-semibold text-[#17221E]">
              {formatBookingStatusLabel(b.bookingStatus, locale)}
            </div>
          </div>
          <div>
            <div className="text-[#53635D]">{isVi ? 'Lưu trú' : 'Stay'}</div>
            <div className="font-semibold text-[#17221E]">
              {formatStayAxisStatusLabel(b.stayStatus, locale)}
            </div>
          </div>
          <div>
            <div className="text-[#53635D]">{isVi ? 'Thanh toán' : 'Payment'}</div>
            <div className="font-semibold text-[#164E3F]">
              {formatPaymentAxisStatusLabel(b.paymentStatus, locale)}
            </div>
          </div>
          <div>
            <div className="text-[#53635D]">{isVi ? 'Hoàn tiền' : 'Refund'}</div>
            <div className="font-semibold text-[#C25E28]">
              {formatRefundAxisStatusLabel(b.refundStatus, locale)}
            </div>
          </div>
          <div>
            <div className="text-[#53635D]">{isVi ? 'Yêu cầu hỗ trợ' : 'Support'}</div>
            <div className="font-semibold text-[#17221E]">
              {relatedTickets.length > 0
                ? `${relatedTickets.length} (${formatSupportStatusLabel(relatedTickets[0].status)})`
                : isVi
                  ? 'Không có'
                  : 'None'}
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-2 rounded-2xl bg-[#FAF8F3] p-3 text-xs sm:grid-cols-4">
        <div>
          <span className="text-[#53635D]">
            {b.status === 'PENDING_PAYMENT'
              ? isVi
                ? 'Phí dịch vụ cần trả online:'
                : 'Service fee due online:'
              : isVi
                ? 'Đã trả online:'
                : 'Paid online:'}
          </span>{' '}
          <strong className="text-[#164E3F]">{formatMoney(b.feeOnlineVnd)}</strong>
        </div>
        <div>
          <span className="text-[#53635D]">
            {b.status === 'CHECKED_IN_COMPLETED'
              ? isVi
                ? 'Đã trả chủ nhà:'
                : 'Paid to host:'
              : isVi
                ? 'Trả chủ nhà khi nhận phòng:'
                : 'Pay host at check-in:'}
          </span>{' '}
          <strong className="text-[#17221E]">{formatMoney(b.payAtCheckinVnd)}</strong>
        </div>
        {b.promotionDiscountVnd > 0 && (
          <div>
            <span className="inline-flex items-center gap-1 text-[#164E3F]">
              <Tag className="h-3 w-3" />
              {b.promotionCode}:
            </span>{' '}
            <strong className="text-[#164E3F]">-{formatMoney(b.promotionDiscountVnd)}</strong>
          </div>
        )}
        <div>
          <span className="text-[#53635D]">{isVi ? 'Tổng chi phí:' : 'Total cost:'}</span>{' '}
          <strong>{formatMoney(b.guestTotalVnd)}</strong>
        </div>
      </div>

      {/* Stay extension (P5B): new check-out, quote, host decision, fee payment */}
      {(b.stayStatus === 'upcoming' ||
        b.stayStatus === 'checked_in' ||
        b.stayStatus === 'in_house') &&
        b.bookingStatus === 'confirmed' &&
        !b.checkoutConfirmedAt && (
          <StayExtensionPanel
            bookingId={b.id}
            bookingCode={b.bookingCode}
            checkOut={b.checkOut}
            extensions={b.extensions ?? []}
            canRequest
            policy={b.policySnapshot}
            guests={b.guestsCount ?? 1}
            onChanged={() => router.refresh()}
          />
        )}

      {/* Stay Extras (§9): prepare-for-your-stay service panel */}
      {has('stay_extras') && <TripExtrasSection bookingId={b.id} staySlug={b.staySlug} isVi={isVi} />}

      {b.status === 'PENDING_PAYMENT' && (
        <div className="space-y-3 rounded-2xl border border-[#A67C2E]/35 bg-[#FAF8F3] p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[#17221E]">
              {isVi
                ? 'Thanh toán phí dịch vụ online để xác nhận đặt phòng và xem địa chỉ cụ thể.'
                : 'Pay the service fee online to confirm your booking and view the exact address.'}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyId === b.id}
                onClick={() => setPayingBookingId(payingBookingId === b.id ? null : b.id)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C25E28] px-4 py-2 font-bold text-white"
              >
                <CreditCard className="h-3.5 w-3.5" />
                {payingBookingId === b.id
                  ? isVi
                    ? 'Ẩn thanh toán'
                    : 'Hide payment'
                  : isVi
                    ? `Thanh toán ${formatMoney(b.feeOnlineVnd)}`
                    : `Pay ${formatMoney(b.feeOnlineVnd)}`}
              </button>
              <button
                type="button"
                disabled={busyId === b.id}
                onClick={() => handleCancel(b.id, b.bookingCode)}
                className="rounded-xl border border-[#E5DFD3] px-3 py-2 font-semibold text-[#53635D]"
              >
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
            </div>
          </div>
          {payingBookingId === b.id && (
            <GatewayCheckoutPanel
              purpose="booking_fee"
              bookingId={b.id}
              amountVnd={b.feeOnlineVnd}
              title={
                isVi
                  ? `Thanh toán giữ chỗ (${b.bookingCode})`
                  : `Pay reservation fee (${b.bookingCode})`
              }
              subtitle={
                isVi
                  ? 'Chọn VietQR hoặc thẻ quốc tế Stripe để hoàn tất giữ chỗ.'
                  : 'Choose VietQR or Stripe card checkout to lock your stay.'
              }
              onPaid={() => {
                setPayingBookingId(null);
                window.location.reload();
              }}
            />
          )}
        </div>
      )}

      {b.exactAddress && (
        <div className="space-y-2 rounded-2xl border border-[#164E3F]/20 bg-[#FAF8F3] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#164E3F]">
              <KeyRound className="h-4 w-4" />
              {isVi ? 'Địa chỉ nhận phòng & thông tin chỗ ở' : 'Address & check-in guide'}
            </div>
            <div className="flex flex-wrap gap-2">
              {b.speedtestProofUrl && (
                <a
                  href={b.speedtestProofUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#E7F1EC] px-2.5 py-1 font-semibold text-[#164E3F]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {b.isWifiVerified
                    ? isVi
                      ? 'Chứng nhận Wi-Fi'
                      : 'Wi-Fi certificate'
                    : isVi
                      ? 'Hồ sơ Wi-Fi'
                      : 'Wi-Fi profile'}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {b.hostWhatsapp.replace(/\D/g, '') && (
                <a
                  href={`https://wa.me/${b.hostWhatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(
                    `Hi! Regarding booking ${b.bookingCode} (${b.titleEn}, check-in ${b.checkIn}).`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#25D366]/20 px-2.5 py-1 font-semibold text-[#0F392E]"
                >
                  <MessageCircle className="h-3.5 w-3.5 text-[#164E3F]" />
                  {isVi ? 'Nhắn chủ nhà' : 'Host WhatsApp'} ({b.hostWhatsapp})
                </a>
              )}
            </div>
          </div>
          <div className="font-medium text-[#17221E]">
            <MapPin className="mr-1 inline h-3.5 w-3.5 text-[#C25E28]" />
            {b.exactAddress}
          </div>
          <p className="text-[#53635D]">{isVi ? b.checkinInstructionsVi : b.checkinInstructionsEn}</p>
        </div>
      )}

      {/* Verified Refund History & Expected Timeline (Read-Only from DB) */}
      {(b.refundRequests.length > 0 ||
        b.refundAmountVnd > 0 ||
        b.creditIssuedVnd > 0 ||
        b.refundStatus !== 'none') && (
        <div className="space-y-2 rounded-2xl border border-[#C25E28]/25 bg-[#FAEDE5]/60 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#C25E28]">
            <span className="inline-flex items-center gap-1.5">
              <RefreshCcw className="h-3.5 w-3.5" />
              {isVi ? 'Trạng thái & Lịch sử hoàn tiền' : 'Refund Status & History'}
            </span>
            <span>{formatRefundAxisStatusLabel(b.refundStatus, locale)}</span>
          </div>
          {(b.refundAmountVnd > 0 || b.creditIssuedVnd > 0) && (
            <div className="text-[#17221E]">
              {isVi
                ? `Số tiền hoàn đã ghi nhận: ${formatMoney(b.refundAmountVnd)} · Tiền thưởng hoàn lại: ${formatMoney(b.creditIssuedVnd)}`
                : `Verified refund: ${formatMoney(b.refundAmountVnd)} · Account credit restored: ${formatMoney(b.creditIssuedVnd)}`}
            </div>
          )}
          <div className="text-[11px] text-[#53635D]">{refundTimelineText(b.refundStatus)}</div>
          {b.refundRequests.map((rf) => (
            <div
              key={rf.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 text-[11px]"
            >
              <div>
                <span className="font-semibold text-[#17221E]">{formatMoney(rf.amountVnd)}</span>{' '}
                <span className="text-[#53635D]">— {rf.reason || rf.refundType}</span>
                {rf.decisionNote && <div className="text-[#53635D]">{rf.decisionNote}</div>}
              </div>
              <div className="text-right">
                <span className="font-semibold uppercase text-[#C25E28]">
                  {rf.status.replace('_', ' ')}
                </span>
                <div className="text-[10px] text-[#53635D]">
                  {rf.processedAt
                    ? `${isVi ? 'Xử lý:' : 'Processed:'} ${rf.processedAt.slice(0, 10)}`
                    : `${isVi ? 'Tạo:' : 'Created:'} ${rf.createdAt.slice(0, 10)}`}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {b.notifications.length > 0 && (
        <div className="border-t border-[#E5DFD3] pt-2 text-[11px] text-[#53635D]">
          {isVi ? 'Xác nhận gần nhất:' : 'Latest update:'}{' '}
          <span className="font-medium text-[#17221E]">{b.notifications[0].subject}</span>
        </div>
      )}
    </div>
  );

  const tripBadges = (b: Booking, stage: TripStage) => (
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
      <span className="rounded-full bg-[#164E3F] px-2.5 py-0.5 text-white">{b.bookingCode}</span>
      <span
        data-trip-stage={stage}
        className={`rounded-full px-2.5 py-0.5 ${
          stage === 'in_stay'
            ? 'bg-[#E7F1EC] text-[#164E3F]'
            : stage === 'completed'
              ? 'bg-[#FAF8F3] text-[#53635D]'
              : 'bg-[#F3EFE6] text-[#17221E]'
        }`}
      >
        {TRIP_STAGE_LABEL[stage][locale]}
      </span>
      {stage !== 'completed' && (
        <span className={`rounded-full px-2.5 py-0.5 ${renderStatusBadge(b.status)}`}>
          {formatBookingStatusLabel(b.status, locale)}
        </span>
      )}
      {b.wifiDownloadMbps !== null && b.wifiDownloadMbps > 0 && (
        <span className="text-[#53635D]">
          <Wifi className="mr-1 inline h-3.5 w-3.5 text-[#164E3F]" />
          {b.wifiDownloadMbps} Mbps
        </span>
      )}
    </div>
  );

  const relatedTicketsOf = (b: Booking) => tickets.filter((t) => t.bookingId === b.id);

  const heroCard = hero ? (
    <article
      id={`booking-${hero.id}`}
      data-testid="trip-hero"
      className="overflow-hidden rounded-2xl border border-[#E5DFD3] bg-white"
    >
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={hero.heroImage}
          alt={isVi ? hero.titleVi : hero.titleEn}
          className="aspect-[16/10] w-full object-cover sm:aspect-[21/9]"
        />
        <span
          data-hero-countdown
          className="absolute left-3 top-3 rounded-full bg-[#17221E]/85 px-3 py-1 text-xs font-semibold text-white"
        >
          {heroCountdown(hero)}
        </span>
      </div>
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            {tripBadges(hero, classifyTripStage(hero))}
            <Link
              href={`/stays/${hero.staySlug}`}
              className="block text-xl font-semibold text-[#17221E] hover:text-[#164E3F] sm:text-2xl"
            >
              {isVi ? hero.titleVi : hero.titleEn}
            </Link>
            <div className="text-xs text-[#53635D]">
              {isVi ? hero.destinationNameVi : hero.destinationNameEn},{' '}
              {isVi ? hero.roomNameVi : hero.roomNameEn}
            </div>
            <div className="text-xs text-[#53635D]">
              {formatStayDateLabel(hero.checkIn, locale)} {isVi ? 'đến' : 'to'}{' '}
              {formatStayDateLabel(hero.checkOut, locale)} ·{' '}
              {formatNightsLabel(hero.nights, locale)} ·{' '}
              {formatPartyLabel(partyFromCounts(hero), locale)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-[#17221E]">{formatMoney(hero.guestTotalVnd)}</div>
            <div className="text-[11px] text-[#53635D]">
              {isVi ? 'Tổng chi phí' : 'Total cost'}
            </div>
          </div>
        </div>

        {classifyTripStage(hero) === 'in_stay' && (
          <div className="space-y-2">
            <Link
              href={`/care/${hero.id}`}
              data-care-entry={hero.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#D5E3DC] bg-[#F4F8F5] px-3.5 py-2.5 text-xs text-[#164E3F] hover:border-[#164E3F]"
            >
              <span className="font-semibold">
                {isVi ? 'Hỏi thăm sau khi nhận phòng' : 'Post check-in check'}
              </span>
              <span className="shrink-0 font-medium underline">
                {isVi ? 'Mọi thứ ổn chưa?' : 'How is it going?'}
              </span>
            </Link>
            {stageActions(hero).includes('checkout_help') && (
              <button
                type="button"
                onClick={() =>
                  reportUnconfirmedCheckin(
                    hero.id,
                    hero.bookingCode,
                    isVi ? hero.titleVi : hero.titleEn
                  )
                }
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3.5 py-2.5 text-xs text-[#53635D] hover:border-[#164E3F]/40 hover:text-[#164E3F]"
              >
                <span className="font-semibold">
                  {isVi ? 'Sắp trả phòng mà chưa thấy cập nhật?' : 'Checking out and nothing updated?'}
                </span>
                <span className="shrink-0 font-medium underline">
                  {isVi ? 'Báo cho chúng tôi' : 'Tell us'}
                </span>
              </button>
            )}
          </div>
        )}

        {actionButtons(hero, (a) => stageActions(hero).includes(a), classifyTripStage(hero), 'primary')}

        <div>
          <button
            type="button"
            onClick={() =>
              setExpandedBookingId(expandedBookingId === hero.id ? null : hero.id)
            }
            aria-expanded={expandedBookingId === hero.id}
            className="min-h-[40px] text-xs font-semibold text-[#164E3F] underline underline-offset-4"
          >
            {expandedBookingId === hero.id
              ? isVi
                ? 'Ẩn chi tiết'
                : 'Hide details'
              : isVi
                ? 'Chi tiết đơn & thanh toán'
                : 'Booking & payment details'}
          </button>
        </div>
        {expandedBookingId === hero.id && (
          <div className="space-y-3 border-t border-[#E5DFD3] pt-4">
            {actionButtons(hero, (a) => stageActions(hero).includes(a), classifyTripStage(hero), 'secondary')}
            {bookingDetail(
              hero,
              classifyTripStage(hero),
              (a) => stageActions(hero).includes(a),
              relatedTicketsOf(hero)
            )}
          </div>
        )}
      </div>
    </article>
  ) : null;

  const tripRow = (b: Booking) => {
    const stage = classifyTripStage(b);
    const actions = stageActions(b);
    const has = (a: TripAction) => actions.includes(a);
    const expanded = expandedBookingId === b.id;
    return (
      <article
        key={b.id}
        id={`booking-${b.id}`}
        data-testid={`trip-row-${b.id}`}
        className="rounded-2xl border border-[#E5DFD3] bg-white p-3 sm:p-4"
      >
        <div className="flex gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={b.heroImage}
            alt={isVi ? b.titleVi : b.titleEn}
            className="h-16 w-16 shrink-0 rounded-xl object-cover sm:h-20 sm:w-20"
          />
          <div className="min-w-0 flex-1 space-y-1">
            {tripBadges(b, stage)}
            <Link
              href={`/stays/${b.staySlug}`}
              className="block truncate font-semibold text-[#17221E] hover:text-[#164E3F]"
            >
              {isVi ? b.titleVi : b.titleEn}
            </Link>
            <div className="text-xs text-[#53635D]">
              {formatStayDateLabel(b.checkIn, locale)} {isVi ? 'đến' : 'to'}{' '}
              {formatStayDateLabel(b.checkOut, locale)} · {formatNightsLabel(b.nights, locale)}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end justify-between gap-2 text-right">
            <div className="text-sm font-bold text-[#17221E]">{formatMoney(b.guestTotalVnd)}</div>
            <button
              type="button"
              onClick={() => setExpandedBookingId(expanded ? null : b.id)}
              aria-expanded={expanded}
              className="min-h-[40px] rounded-xl border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#164E3F] hover:bg-[#FAF8F3]"
            >
              {expanded ? isVi ? 'Ẩn' : 'Hide' : isVi ? 'Chi tiết' : 'Details'}
            </button>
          </div>
        </div>
        {expanded && (
          <div className="mt-3 space-y-3 border-t border-[#E5DFD3] pt-3">
            {actionButtons(b, has, stage, 'primary')}
            {actionButtons(b, has, stage, 'secondary')}
            {bookingDetail(b, stage, has, relatedTicketsOf(b))}
          </div>
        )}
      </article>
    );
  };

  const visibleRows = tripsByStage[tripTab].filter((b) => b.id !== hero?.id);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
      {notice && (
        <div className="rounded-2xl border border-[#164E3F]/30 bg-[#E7F1EC] p-4 text-sm font-medium text-[#164E3F]">
          {notice}
        </div>
      )}

      {/* B1 — slim greeting: who you are, what your tier is, what your credit
          does next. Email / nationality / VAT stay on the account page. */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[#E7F1EC] px-3 py-1 text-xs font-semibold text-[#164E3F]">
              {user.role === 'host'
                ? isVi
                  ? 'Chủ nhà'
                  : 'Host'
                : user.role === 'admin'
                  ? isVi
                    ? 'Quản trị viên'
                    : 'Admin'
                  : isVi
                    ? 'Thành viên'
                    : 'Member'}
            </span>
            {user.membershipTier === 'premium' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#A67C2E] px-3 py-1 text-xs font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5" /> {isVi ? 'Nomad Pass Premium' : 'Nomad Pass Premium'}
              </span>
            ) : (
              <Link
                href="/membership"
                className="rounded-full border border-[#A67C2E]/40 px-3 py-1 text-xs font-semibold text-[#A67C2E] hover:bg-[#FAF8F3]"
              >
                {user.membershipLapsed
                  ? // Same pill, honest verb: this account had a pass and it ran out.
                    isVi
                    ? `Gia hạn thẻ hội viên (Hoàn ${premiumRewardPct}%)`
                    : `Renew Nomad Pass (${premiumRewardPct}% back)`
                  : isVi
                    ? `Nâng cấp thẻ hội viên (Hoàn ${premiumRewardPct}%)`
                    : `Upgrade to Nomad Pass (${premiumRewardPct}% back)`}
              </Link>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17221E] sm:text-3xl">
            {isVi ? `Chào ${user.fullName}` : `Hi ${user.fullName}`}
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-[#53635D]">
            <Wallet className="h-4 w-4 text-[#164E3F]" />
            <span className="font-semibold text-[#164E3F]">{formatMoney(user.rewardCreditVnd)}</span>
            {isVi
              ? 'tiền thưởng — tự động trừ khi thanh toán đơn kế tiếp.'
              : 'reward credit — applied automatically at your next checkout.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {user.role === 'host' && (
            <Link
              href="/host"
              className="inline-flex min-h-[40px] items-center rounded-xl bg-[#164E3F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F392E]"
            >
              {isVi ? 'Mở Kênh chủ nhà' : 'Open Host Console'}
            </Link>
          )}
          {user.role === 'admin' && (
            <Link
              href="/admin"
              className="inline-flex min-h-[40px] items-center rounded-xl bg-[#C25E28] px-4 py-2 text-sm font-semibold text-white hover:bg-[#ad5020]"
            >
              {isVi ? 'Mở Trang quản trị' : 'Open Admin'}
            </Link>
          )}
        </div>
      </header>

      {/* Sticky in-page anchor strip — orientation without console chrome. */}
      <nav
        id="dashboard-anchors"
        aria-label={isVi ? 'Các mục trang' : 'Page sections'}
        className="sticky top-16 z-20 -mx-4 flex gap-2 overflow-x-auto bg-[#FAF8F3]/95 px-4 py-2 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:border-[#E5DFD3] sm:px-2"
      >
        {actionItems.length > 0 && (
          <a
            href="#action-needed"
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[#C25E28] px-3 py-2 text-xs font-semibold text-white"
          >
            {isVi ? 'Cần bạn xử lý' : 'Needs attention'}
            <span className="rounded-full bg-white/25 px-1.5">{actionItems.length}</span>
          </a>
        )}
        <a
          href="#trips"
          className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
        >
          {isVi ? 'Chuyến đi' : 'Trips'}
        </a>
        <a
          href="#saved"
          className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
        >
          {isVi ? 'Đã lưu' : 'Saved'}
        </a>
        <a
          href="#support"
          className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
        >
          {isVi ? 'Hỗ trợ' : 'Support'}
        </a>
      </nav>

      {/* B2 — everything waiting on the guest, in one rail. */}
      {actionItems.length > 0 && (
        <section id="action-needed" data-testid="action-rail" className="scroll-mt-32 space-y-2">
          <h2 className="text-lg font-semibold tracking-tight text-[#17221E] sm:text-xl">
            {isVi ? 'Cần bạn xử lý' : 'Needs your attention'}{' '}
            <span
              data-testid="action-rail-count"
              className="rounded-full bg-[#C25E28] px-2 py-0.5 text-xs font-semibold text-white align-middle"
            >
              {actionItems.length}
            </span>
          </h2>
          <p className="text-xs text-[#53635D]">
            {isVi
              ? 'Việc nhỏ bây giờ để chuyến đi không phải chờ:'
              : 'Small things now so your trip never waits:'}
          </p>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {actionItems.map((item) =>
              item.href ? (
                <Link
                  key={item.key}
                  href={item.href}
                  className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[#C25E28]/40 bg-white px-3 py-2 text-xs font-semibold text-[#C25E28] hover:bg-[#FAEDE5]"
                >
                  {item.label}
                </Link>
              ) : (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onClick}
                  className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[#C25E28]/40 bg-white px-3 py-2 text-xs font-semibold text-[#C25E28] hover:bg-[#FAEDE5]"
                >
                  {item.label}
                </button>
              )
            )}
          </div>
        </section>
      )}

      {/* B3 + B4 — the hero trip, then everything else as compact rows. */}
      <section id="trips" data-testid="trips-section" className="scroll-mt-32 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#17221E] sm:text-2xl">
              {isVi ? 'Chuyến đi của bạn' : 'My trips'}
            </h2>
            <p className="mt-1 text-xs text-[#53635D] sm:text-sm">
              {isVi
                ? 'Chuyến đi hiện tại luôn ở trên cùng; các chuyến khác nằm gọn bên dưới.'
                : 'Your current stay always leads; everything else stays compact below.'}
            </p>
          </div>
          <Link href="/stays" className="text-sm font-semibold text-[#164E3F] hover:underline">
            {isVi ? 'Tìm thêm chỗ ở' : 'Find another stay'}
          </Link>
        </div>

        {journeyError && (
          <div className="rounded-xl border border-[#C25E28]/40 bg-[#FAEDE5] px-3.5 py-2.5 text-xs font-medium text-[#C25E28]">
            {journeyError}
          </div>
        )}

        {data.bookings.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5DFD3] bg-white p-8 text-center text-sm text-[#53635D]">
            {isVi
              ? 'Bạn chưa có chuyến đi nào. Khi bạn đặt chỗ, chuyến kế tiếp sẽ hiện ở đây với đếm ngược và mọi thứ cần chuẩn bị.'
              : 'No trips yet. Once you book, your next stay appears here with a countdown and everything to prepare.'}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link
                href="/stays"
                className="inline-flex min-h-[40px] items-center rounded-xl bg-[#164E3F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F392E]"
              >
                {isVi ? 'Khám phá chỗ ở' : 'Browse stays'}
              </Link>
              <a
                href="#saved"
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[#E5DFD3] px-4 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
              >
                {isVi ? 'Xem chỗ ở đã lưu' : 'See saved stays'}
              </a>
            </div>
          </div>
        ) : (
          <>
            {heroCard}
            {hero && (
              <div className="space-y-3">
                <div
                  role="tablist"
                  aria-label={isVi ? 'Giai đoạn lưu trú' : 'Stay stages'}
                  className="flex gap-1 overflow-x-auto rounded-2xl border border-[#E5DFD3] bg-white p-1"
                >
                  {(['upcoming', 'in_stay', 'completed'] as TripStage[]).map((stage) => {
                    const active = tripTab === stage;
                    const count = tripsByStage[stage].filter((b) => b.id !== hero?.id).length;
                    return (
                      <button
                        key={stage}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-trip-tab={stage}
                        onClick={() => setTripTab(stage)}
                        className={`min-h-[40px] flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition sm:text-sm ${
                          active
                            ? 'bg-[#164E3F] text-white'
                            : 'text-[#53635D] hover:bg-[#FAF8F3] hover:text-[#17221E]'
                        }`}
                      >
                        {TRIP_STAGE_LABEL[stage][locale]}
                        <span className={`ml-1.5 ${active ? 'text-white/80' : 'text-[#8A9A94]'}`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-[#53635D]">{TRIP_STAGE_HINT[tripTab][locale]}</p>
                {visibleRows.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#E5DFD3] bg-white p-6 text-center text-sm text-[#53635D]">
                    {isVi
                      ? `Không có chuyến nào khác ở giai đoạn ${TRIP_STAGE_LABEL[tripTab].vi.toLowerCase()}.`
                      : `No other trips in the ${TRIP_STAGE_LABEL[tripTab].en.toLowerCase()} stage.`}
                  </div>
                ) : (
                  <div className="grid gap-3">{visibleRows.map((b) => tripRow(b))}</div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* B5 — membership as a benefit line, not an identity block. */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#A67C2E]/35 bg-[#FAF8F3] px-4 py-3 text-xs sm:px-5">
        <span className="flex items-center gap-2 font-semibold text-[#8E651A]">
          <Sparkles className="h-4 w-4" />
          {user.membershipLapsed
            ? // An expired pass is named as expired, with the date it ran out and
              // what survived it, instead of reading as never bought.
              isVi
              ? `Nomad Pass đã hết hạn${
                  user.membershipExpiresAt
                    ? ` ngày ${String(user.membershipExpiresAt).slice(0, 10)}`
                    : ''
                } — tiền thưởng đã tích vẫn dùng được, nhưng không tích thêm cho tới khi gia hạn.`
              : `Your Nomad Pass expired${
                  user.membershipExpiresAt
                    ? ` on ${String(user.membershipExpiresAt).slice(0, 10)}`
                    : ''
                } — credit you already earned still works, but nothing new accrues until you renew.`
            : user.membershipTier === 'premium'
              ? isVi
                ? `Nomad Pass đang hoạt động — hoàn ${premiumRewardPct}% mỗi đơn đã ở${
                    user.membershipExpiresAt
                      ? `, đến ${String(user.membershipExpiresAt).slice(0, 10)}`
                      : ''
                  }.`
                : `Nomad Pass active — ${premiumRewardPct}% back on every completed stay${
                    user.membershipExpiresAt
                      ? `, until ${String(user.membershipExpiresAt).slice(0, 10)}`
                      : ''
                  }.`
              : isVi
                ? `Nomad Pass hoàn ${premiumRewardPct}% mỗi đơn đã ở — tài khoản này chưa bật.`
                : `Nomad Pass returns ${premiumRewardPct}% of every completed stay — not active on this account yet.`}
        </span>
        {user.membershipTier !== 'premium' && (
          <Link
            href="/membership"
            className="inline-flex min-h-[40px] items-center rounded-xl border border-[#A67C2E]/50 px-3 py-2 font-semibold text-[#8E651A] hover:bg-white"
          >
            {user.membershipLapsed
              ? isVi
                ? 'Gia hạn thẻ'
                : 'Renew pass'
              : isVi
                ? 'Xem quyền lợi'
                : 'See benefits'}
          </Link>
        )}
      </section>

      {/* B6 — saved stays and meetups as two compact rails. */}
      <div className="grid gap-5 md:grid-cols-2">
        <section id="saved" className="scroll-mt-32 rounded-2xl border border-[#E5DFD3] bg-white p-5">
          <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-[#17221E]">
            <Bookmark className="h-4 w-4 text-[#164E3F]" />
            {isVi ? 'Chỗ ở đã lưu' : 'Saved stays'}
          </h3>
          {data.savedStays.length === 0 ? (
            <p className="text-sm text-[#53635D]">
              {isVi ? 'Chưa có chỗ ở nào được lưu.' : 'No saved stays yet.'}{' '}
              <Link href="/stays" className="font-semibold text-[#164E3F] hover:underline">
                {isVi ? 'Khám phá chỗ ở' : 'Browse stays'}
              </Link>
            </p>
          ) : (
            <ul className="space-y-2">
              {data.savedStays.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/stays/${s.slug}`}
                    className="flex items-center gap-3 rounded-xl border border-[#E5DFD3] p-2 hover:bg-[#FAF8F3]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={s.heroImage}
                      alt={isVi ? s.titleVi : s.titleEn}
                      className="h-12 w-14 shrink-0 rounded-lg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-[#17221E]">
                        {isVi ? s.titleVi : s.titleEn}
                      </div>
                      <div className="text-[11px] text-[#53635D]">
                        {isVi ? s.destinationNameVi : s.destinationNameEn}
                      </div>
                    </div>
                    <div className="shrink-0 text-xs font-semibold text-[#164E3F]">
                      {formatMoney(s.monthDisplayVnd)}/{isVi ? 'tháng' : 'mo'}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[#E5DFD3] bg-white p-5">
          <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-[#17221E]">
            <Calendar className="h-4 w-4 text-[#164E3F]" />
            {isVi ? 'Sự kiện đã đăng ký' : 'Your meetup RSVPs'}
          </h3>
          {data.rsvps.length === 0 ? (
            <p className="text-sm text-[#53635D]">
              {isVi ? 'Chưa đăng ký sự kiện nào. Xem lịch cộng đồng ngay.' : 'No upcoming meetup RSVPs yet.'}{' '}
              <Link href="/community" className="font-semibold text-[#164E3F] hover:underline">
                {isVi ? 'Xem sự kiện' : 'Browse meetups'}
              </Link>
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.rsvps.map((e) => (
                <li key={e.id} className="rounded-xl border border-[#E5DFD3] p-2.5">
                  <div className="font-semibold text-[#17221E]">{isVi ? e.titleVi : e.titleEn}</div>
                  <div className="text-[11px] text-[#53635D]">
                    {isVi ? e.cityVi : e.cityEn}, {e.eventDate} ({isVi ? e.venueVi : e.venueEn})
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* B7 — support hub: collapsed form, per-booking entries, ticket thread. */}
      <section id="support-center" data-anchor="support" className="scroll-mt-32 space-y-4 rounded-2xl border border-[#E5DFD3] bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-xl font-semibold text-[#17221E]">
              <LifeBuoy className="h-5 w-5 text-[#164E3F]" />
              {isVi ? 'Trung tâm hỗ trợ & Xử lý sự cố' : 'Support Center & Issue Resolution'}
            </h3>
            <p className="mt-1 text-xs text-[#53635D]">
              {isVi
                ? 'Mở từ một đơn để phiếu tự đính kèm đơn đó; hoặc tạo phiếu chung tại đây.'
                : 'Open it from a booking and the ticket attaches itself, or start a general one here.'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-[#53635D]">
              {formatCountNoun(tickets.length, 'ticket', 'tickets', 'phiếu', locale)}
            </span>
            <button
              type="button"
              onClick={() => setTicketFormOpen((prev) => !prev)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F392E]"
            >
              <Plus className="h-3.5 w-3.5" />
              {ticketFormOpen
                ? isVi
                  ? 'Đóng biểu mẫu'
                  : 'Close form'
                : isVi
                  ? 'Tạo phiếu hỗ trợ'
                  : 'New Support Ticket'}
            </button>
          </div>
        </div>

        {ticketFormOpen && (
          <form
            onSubmit={handleCreateTicket}
            className="space-y-3 rounded-2xl border border-[#CBE1D6] bg-[#FAF8F3] p-4 text-xs"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-semibold text-[#17221E]">
                  {isVi ? 'Danh mục' : 'Category'}
                </label>
                <select
                  value={ticketCategory}
                  onChange={(e) => {
                    const v = e.target.value as typeof ticketCategory;
                    setTicketCategory(v);
                    setTicketSubCategory(
                      v === 'property_wifi'
                        ? 'wifi_speed_mismatch'
                        : v === 'booking'
                          ? 'checkin_not_confirmed'
                          : v === 'payment'
                            ? 'refund_status'
                            : 'general_question'
                    );
                  }}
                  className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
                >
                  <option value="property_wifi">
                    {isVi ? 'Wi-Fi / Chất lượng chỗ ở' : 'Property & Wi-Fi Issue'}
                  </option>
                  <option value="booking">{isVi ? 'Đặt phòng / Nhận phòng' : 'Booking / Check-in'}</option>
                  <option value="payment">
                    {isVi ? 'Thanh toán / Hoàn tiền' : 'Payment / Refund Inquiry'}
                  </option>
                  <option value="general">{isVi ? 'Câu hỏi chung' : 'General Support'}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#17221E]">
                  {isVi ? 'Chi tiết vấn đề' : 'Issue Type'}
                </label>
                <select
                  value={ticketSubCategory}
                  onChange={(e) => setTicketSubCategory(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
                >
                  {ticketCategory === 'property_wifi' && (
                    <>
                      <option value="wifi_speed_mismatch">
                        {isVi ? 'Tốc độ / Ổn định Wi-Fi' : 'Wi-Fi Speed / Stability'}
                      </option>
                      <option value="amenity_condition">
                        {isVi ? 'Tiện nghi / Vệ sinh phòng' : 'Amenity / Property Condition'}
                      </option>
                    </>
                  )}
                  {ticketCategory === 'booking' && (
                    <>
                      <option value="checkin_not_confirmed">
                        {isVi ? 'Hướng dẫn nhận phòng' : 'Check-in Access'}
                      </option>
                      <option value="dates_change">
                        {isVi ? 'Thay đổi ngày / Hủy đơn' : 'Dates / Cancellation'}
                      </option>
                    </>
                  )}
                  {ticketCategory === 'payment' && (
                    <option value="refund_status">
                      {isVi ? 'Tra soát hoàn tiền' : 'Refund Status Inquiry'}
                    </option>
                  )}
                  {ticketCategory === 'general' && (
                    <option value="general_question">
                      {isVi ? 'Tư vấn chung' : 'General Question'}
                    </option>
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#17221E]">
                  {isVi ? 'Đơn liên quan (tùy chọn)' : 'Related Booking (optional)'}
                </label>
                <select
                  value={ticketBookingId}
                  onChange={(e) => setTicketBookingId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
                >
                  <option value="">{isVi ? 'Không chọn đơn cụ thể' : 'No specific booking'}</option>
                  {data.bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bookingCode} · {isVi ? b.titleVi : b.titleEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#17221E]">
                {isVi ? 'Tiêu đề' : 'Subject'}
              </label>
              <input
                type="text"
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                minLength={4}
                maxLength={140}
                className="h-10 w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#17221E]">
                {isVi ? 'Mô tả chi tiết' : 'Description'}
              </label>
              <textarea
                value={ticketDescription}
                onChange={(e) => setTicketDescription(e.target.value)}
                rows={3}
                minLength={10}
                className="w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#17221E]">
                {isVi ? 'Link ảnh / Speedtest minh chứng (tùy chọn)' : 'Evidence / Screenshot URLs (optional)'}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ticketAttachmentInput}
                  onChange={(e) => setTicketAttachmentInput(e.target.value)}
                  placeholder="https://..."
                  className="h-10 min-w-0 flex-1 rounded-lg border border-[#E5DFD3] bg-white px-2.5"
                />
                <button
                  type="button"
                  onClick={addAttachmentUrl}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#E5DFD3] px-3 py-2 font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  {isVi ? 'Thêm link' : 'Attach'}
                </button>
              </div>
              {ticketAttachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {ticketAttachments.map((url, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px]"
                    >
                      #{idx + 1}
                      <button
                        type="button"
                        onClick={() =>
                          setTicketAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="font-semibold text-[#C25E28]"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {ticketError && (
              <div className="rounded-xl bg-[#FAEDE5] p-2.5 text-[#C25E28]">{ticketError}</div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={ticketSubmitting}
                className="rounded-xl bg-[#164E3F] px-4 py-2 font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
              >
                {ticketSubmitting
                  ? isVi
                    ? 'Đang gửi...'
                    : 'Submitting...'
                  : isVi
                    ? 'Gửi yêu cầu hỗ trợ'
                    : 'Submit Support Ticket'}
              </button>
            </div>
          </form>
        )}

        {tickets.length === 0 ? (
          <p className="text-sm text-[#53635D]">
            {isVi
              ? 'Chưa có phiếu hỗ trợ nào. Bấm "Tạo phiếu hỗ trợ" bất cứ khi nào bạn cần.'
              : 'No support tickets yet. Click "New Support Ticket" anytime you need assistance.'}
          </p>
        ) : (
          <div className="space-y-3 text-xs">
            {tickets.map((t) => {
              const isExpanded = expandedTicketId === t.id;
              return (
                <div
                  key={t.id}
                  className="overflow-hidden rounded-2xl border border-[#E5DFD3] bg-[#FAF8F3]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedTicketId(isExpanded ? null : t.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 p-3.5 text-left hover:bg-[#F2EDE3]/60"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#164E3F]">{t.ticketCode}</span>
                        <span className="font-semibold text-[#17221E]">{t.subject}</span>
                        {t.bookingCode && (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#53635D]">
                            {t.bookingCode}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#53635D]">
                        {ticketMetaLabel(t)} · {t.messages.length}{' '}
                        {isVi ? 'tin nhắn' : t.messages.length === 1 ? 'message' : 'messages'}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold ${
                        t.status === 'waiting_user'
                          ? 'bg-[#FAEDE5] text-[#C25E28]'
                          : 'bg-[#E7F1EC] text-[#164E3F]'
                      }`}
                    >
                      {formatSupportStatusLabel(t.status)}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="space-y-3 border-t border-[#E5DFD3] bg-white p-4">
                      {t.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {t.attachments.map((url, idx) => (
                            <a
                              key={idx}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F3] px-2.5 py-1 text-[11px] font-medium text-[#164E3F] underline"
                            >
                              <Paperclip className="h-3 w-3" />
                              {isVi ? `Minh chứng #${idx + 1}` : `Attachment #${idx + 1}`}
                            </a>
                          ))}
                        </div>
                      )}

                      {t.resolutionSummary && (
                        <div className="rounded-xl border border-[#CBE1D6] bg-[#E7F1EC] p-2.5 text-[11px] text-[#164E3F]">
                          <strong>{isVi ? 'Kết quả xử lý:' : 'Resolution:'}</strong>{' '}
                          {t.resolutionSummary}
                        </div>
                      )}

                      <div className="space-y-2">
                        {(t.messages.length > 0
                          ? t.messages
                          : [
                              {
                                id: `${t.id}-init`,
                                senderName: user.fullName,
                                senderRole: user.role,
                                body: t.description,
                                attachments: t.attachments,
                                createdAt: t.createdAt,
                              },
                            ]
                        ).map((m) => {
                          const isStaff = m.senderRole !== 'nomad' && m.senderName !== user.fullName;
                          return (
                            <div
                              key={m.id}
                              className={`rounded-xl p-3 text-xs ${
                                isStaff
                                  ? 'border border-[#CBE1D6] bg-[#E7F1EC]/70'
                                  : 'border border-[#E5DFD3] bg-[#FAF8F3]'
                              }`}
                            >
                              <div className="mb-1 flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-[#17221E]">
                                  {isStaff ? `Stayora Support (${m.senderName})` : m.senderName}
                                </span>
                                <span className="text-[#53635D]">
                                  {formatDateTimeLabel(m.createdAt, locale)}
                                </span>
                              </div>
                              <div className="whitespace-pre-wrap text-[#17221E]">{m.body}</div>
                            </div>
                          );
                        })}
                      </div>

                      {t.status !== 'closed' && (
                        <form
                          onSubmit={(e) => handleReplyTicket(e, t.id)}
                          className="flex flex-col gap-2 sm:flex-row"
                        >
                          <input
                            type="text"
                            minLength={2}
                            maxLength={3000}
                            value={replyDrafts[t.id] ?? ''}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                            }
                            placeholder={
                              isVi
                                ? 'Nhập phản hồi hoặc thông tin bổ sung cho bộ phận hỗ trợ...'
                                : 'Write a reply to Stayora Support...'
                            }
                            className="h-9 flex-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3"
                          />
                          <button
                            type="submit"
                            disabled={replyBusyId === t.id}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#164E3F] px-3.5 py-2 font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {isVi ? 'Gửi phản hồi' : 'Reply'}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <NotificationPreferencesCard locale={locale} />

      {/* Account identifiers moved off the dashboard: they are settings, not
          trip context. One quiet pointer keeps them reachable. */}
      <footer className="pb-20 text-center text-[11px] text-[#53635D] lg:pb-2">
        {isVi ? (
          <>
            Email, quốc tịch và mã số thuế hóa đơn:{' '}
            <Link href="/membership" className="font-semibold text-[#164E3F] underline underline-offset-4">
              quản lý trong trang Hội viên
            </Link>
            .
          </>
        ) : (
          <>
            Email, nationality and invoice tax id:{' '}
            <Link href="/membership" className="font-semibold text-[#164E3F] underline underline-offset-4">
              manage them on the Membership page
            </Link>
            .
          </>
        )}
      </footer>
    </div>
  );
}
