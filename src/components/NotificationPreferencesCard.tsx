'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';

interface Preferences {
  business: boolean;
  care: boolean;
  discovery: boolean;
}

/**
 * Guest-controlled delivery for optional journey categories.
 * Business messages stay on: they carry booking, check-in and payment facts.
 */
export function NotificationPreferencesCard({ locale }: { locale: Locale }) {
  const isVi = locale === 'vi';
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || prefs) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/preferences/notifications');
        const body = (await res.json()) as { ok?: boolean; preferences?: Preferences };
        if (!cancelled && body.preferences) setPrefs(body.preferences);
      } catch {
        if (!cancelled) setError(isVi ? 'Chưa tải được tùy chọn.' : 'Could not load preferences.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, prefs, isVi]);

  async function toggle(key: 'care' | 'discovery', value: boolean) {
    setBusy(true);
    setError('');
    const next = prefs ? { ...prefs, [key]: value } : null;
    if (next) setPrefs(next);
    try {
      const res = await fetch('/api/preferences/notifications', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      });
      const body = (await res.json()) as { ok?: boolean; preferences?: Preferences };
      if (!res.ok || !body.ok) {
        setError(isVi ? 'Chưa lưu được thay đổi.' : 'Could not save the change.');
        if (prefs) setPrefs(prefs);
        return;
      }
      if (body.preferences) setPrefs(body.preferences);
    } catch {
      setError(isVi ? 'Chưa lưu được thay đổi.' : 'Could not save the change.');
      if (prefs) setPrefs(prefs);
    } finally {
      setBusy(false);
    }
  }

  const rows: Array<{ key: 'care' | 'discovery'; label: string; hint: string }> = [
    {
      key: 'care',
      label: isVi ? 'Hỏi thăm sau khi nhận phòng' : 'Post check-in check',
      hint: isVi
        ? 'Một tin nhắn sau 24 giờ để hỏi mọi thứ có ổn không.'
        : 'One message 24 hours after arrival asking how things are.',
    },
    {
      key: 'discovery',
      label: isVi ? 'Gợi ý địa phương và sự kiện' : 'Local places and events',
      hint: isVi
        ? 'Tối đa một lần mỗi kỳ lưu trú, không dùng cho quảng cáo.'
        : 'At most once per stay, never used for advertising.',
    },
  ];

  return (
    <section
      id="notification-preferences"
      className="rounded-2xl border border-[#E5DFD3] bg-white"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span>
          <span className="block text-sm font-semibold text-[#17221E]">
            {isVi ? 'Tùy chọn nhận thông báo' : 'Notification preferences'}
          </span>
          <span className="mt-0.5 block text-[11px] text-[#53635D]">
            {isVi
              ? 'Thông tin đơn và nhận phòng luôn được gửi. Bạn tự quản lý phần hỏi thăm và gợi ý.'
              : 'Booking and check-in information is always sent. You control care and suggestions.'}
          </span>
        </span>
        <span className="text-xs font-semibold text-[#164E3F]">{open ? (isVi ? 'Đóng' : 'Close') : isVi ? 'Mở' : 'Open'}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-[#E5DFD3] px-4 py-4">
          <p className="rounded-lg bg-[#F7F4EC] px-3 py-2 text-[11px] text-[#53635D]">
            {isVi
              ? 'Thông báo nghiệp vụ (đơn, nhận/trả phòng, thanh toán, hỗ trợ) không thể tắt vì liên quan trực tiếp tới kỳ lưu trú.'
              : 'Business messages (booking, check-in and check-out, payment, support) cannot be turned off because they carry stay-critical information.'}
          </p>
          {!prefs ? (
            <p className="text-xs text-[#53635D]">{isVi ? 'Đang tải...' : 'Loading...'}</p>
          ) : (
            rows.map((row) => {
              const checked = prefs[row.key];
              return (
                <label key={row.key} className="flex items-start justify-between gap-3">
                  <span>
                    <span className="block text-xs font-semibold text-[#17221E]">{row.label}</span>
                    <span className="mt-0.5 block text-[11px] text-[#53635D]">{row.hint}</span>
                  </span>
                  <span className="relative mt-0.5 inline-flex shrink-0">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={checked}
                      disabled={busy}
                      onChange={(e) => toggle(row.key, e.target.checked)}
                      aria-label={row.label}
                    />
                    <span className="h-5 w-9 rounded-full bg-[#D9D3C7] transition peer-checked:bg-[#164E3F]" />
                    <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition peer-checked:translate-x-4" />
                  </span>
                </label>
              );
            })
          )}
          {error && <p className="text-[11px] text-[#8A3B2A]">{error}</p>}
        </div>
      )}
    </section>
  );
}
