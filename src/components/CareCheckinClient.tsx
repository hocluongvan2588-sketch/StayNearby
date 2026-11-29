'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import type { CareCheckinView } from '@/modules/journey-notifications';

const COPY = {
  en: {
    eyebrow: 'After check-in',
    title: 'How is your stay going?',
    intro:
      'You checked in a day ago. Tell us whether everything matches the listing. Your answer goes to the VietNomad team, not to a marketing list.',
    stay: 'Stay',
    dates: 'Dates',
    host: 'Host',
    okTitle: 'Everything is fine',
    okBody: 'No action needed. We will not send a ticket.',
    helpTitle: 'I need help',
    helpBody: 'Opens a support request with this booking attached.',
    notePlaceholder: 'What can we help with? (optional)',
    send: 'Send answer',
    sending: 'Sending...',
    okDone: 'Thanks. Nothing was opened, and no support ticket was created.',
    helpDone: 'Your request reached the support team with this booking attached.',
    already: 'You already answered this stay.',
    ticket: 'Ticket',
    silence: 'If you do not answer, nothing is assumed. We never treat silence as satisfaction.',
    back: 'Back to my trips',
    error: 'Could not send your answer. Please try again.',
  },
  vi: {
    eyebrow: 'Sau khi nhận phòng',
    title: 'Bạn thấy chỗ nghỉ thế nào?',
    intro:
      'Bạn đã nhận phòng được một ngày. Cho chúng tôi biết mọi thứ có đúng như mô tả không. Câu trả lời chỉ tới đội VietNomad, không phải danh sách marketing.',
    stay: 'Chỗ ở',
    dates: 'Thời gian',
    host: 'Chủ nhà',
    okTitle: 'Mọi thứ đều ổn',
    okBody: 'Không cần xử lý gì thêm. Không tạo yêu cầu hỗ trợ.',
    helpTitle: 'Tôi cần hỗ trợ',
    helpBody: 'Mở yêu cầu hỗ trợ kèm đúng đơn đặt phòng này.',
    notePlaceholder: 'Bạn cần hỗ trợ việc gì? (không bắt buộc)',
    send: 'Gửi câu trả lời',
    sending: 'Đang gửi...',
    okDone: 'Cảm ơn bạn. Không có yêu cầu hỗ trợ nào được tạo.',
    helpDone: 'Yêu cầu đã tới đội hỗ trợ kèm thông tin đơn của bạn.',
    already: 'Bạn đã trả lời cho kỳ lưu trú này.',
    ticket: 'Mã yêu cầu',
    silence: 'Nếu bạn không trả lời, chúng tôi không mặc định là hài lòng.',
    back: 'Về chuyến đi của tôi',
    error: 'Chưa gửi được câu trả lời. Vui lòng thử lại.',
  },
} as const;

export function CareCheckinClient({ care, locale }: { care: CareCheckinView; locale: Locale }) {
  const t = COPY[locale];
  const [choice, setChoice] = useState<'ok' | 'need_help' | null>(
    care.response === 'ok' || care.response === 'need_help' ? care.response : null,
  );
  const [answered, setAnswered] = useState(Boolean(care.response));
  const [ticketId, setTicketId] = useState<string | null>(care.ticketId);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!choice) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${care.bookingId}/care`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: choice, note: note.trim() || undefined }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        care?: { response?: string; ticketId?: string | null; alreadyResponded?: boolean };
        error?: { message?: string };
      };
      if (!res.ok || !body.ok) {
        setError(body.error?.message ?? t.error);
        return;
      }
      setAnswered(true);
      setTicketId(body.care?.ticketId ?? null);
      if (body.care?.response === 'ok' || body.care?.response === 'need_help') {
        setChoice(body.care.response);
      }
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 pb-16 pt-10 sm:pt-14">
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#53635D]">{t.eyebrow}</p>
      <h1 className="mt-2 text-2xl font-semibold leading-snug text-[#17221E] sm:text-3xl">{t.title}</h1>
      <p className="mt-3 text-sm leading-relaxed text-[#53635D]">{t.intro}</p>

      <section className="mt-6 rounded-xl border border-[#E5DFD3] bg-white p-4">
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-[#53635D]">{t.stay}</dt>
            <dd className="text-right font-medium text-[#17221E]">{care.stayTitle}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#53635D]">#{care.bookingCode}</dt>
            <dd className="text-right text-[#17221E]">
              {care.checkIn} → {care.checkOut}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#53635D]">{t.host}</dt>
            <dd className="text-right text-[#17221E]">{care.hostName}</dd>
          </div>
        </dl>
      </section>

      {answered ? (
        <section className="mt-6 rounded-xl border border-[#D5E3DC] bg-[#F4F8F5] p-4">
          <p className="text-sm font-semibold text-[#164E3F]">
            {choice === 'need_help' ? t.helpDone : t.okDone}
          </p>
          {ticketId && (
            <p className="mt-2 text-xs text-[#53635D]">
              {t.ticket}: {ticketId.slice(0, 8).toUpperCase()}
            </p>
          )}
        </section>
      ) : (
        <>
          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={() => setChoice('ok')}
              className={`w-full rounded-xl border p-4 text-left transition ${
                choice === 'ok'
                  ? 'border-[#164E3F] bg-[#F4F8F5]'
                  : 'border-[#E5DFD3] bg-white hover:border-[#B9C8C1]'
              }`}
            >
              <span className="block text-sm font-semibold text-[#17221E]">{t.okTitle}</span>
              <span className="mt-1 block text-xs text-[#53635D]">{t.okBody}</span>
            </button>
            <button
              type="button"
              onClick={() => setChoice('need_help')}
              className={`w-full rounded-xl border p-4 text-left transition ${
                choice === 'need_help'
                  ? 'border-[#164E3F] bg-[#F4F8F5]'
                  : 'border-[#E5DFD3] bg-white hover:border-[#B9C8C1]'
              }`}
            >
              <span className="block text-sm font-semibold text-[#17221E]">{t.helpTitle}</span>
              <span className="mt-1 block text-xs text-[#53635D]">{t.helpBody}</span>
            </button>
          </div>

          {choice === 'need_help' && (
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={t.notePlaceholder}
              className="mt-3 w-full rounded-xl border border-[#E5DFD3] bg-white p-3 text-base text-[#17221E] outline-none focus:border-[#164E3F] sm:text-sm"
            />
          )}

          {error && <p className="mt-3 text-xs text-[#8A3B2A]">{error}</p>}

          <button
            type="button"
            onClick={submit}
            disabled={!choice || busy}
            className="mt-4 w-full rounded-xl bg-[#164E3F] px-5 py-3 text-sm font-semibold text-white transition disabled:opacity-40"
          >
            {busy ? t.sending : t.send}
          </button>
        </>
      )}

      <p className="mt-5 text-[11px] leading-relaxed text-[#53635D]">{t.silence}</p>
      <Link href="/dashboard" className="mt-4 inline-block text-sm font-semibold text-[#164E3F] underline">
        {t.back}
      </Link>
    </main>
  );
}
