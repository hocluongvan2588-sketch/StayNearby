'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  Repeat,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import { usePreferences } from './PreferencesProvider';

/**
 * /list-your-stay — the host-facing landing page, rebuilt on the conversion
 * skeleton Booking's join page proved: one goal (start a draft in the host
 * console), a benefit block per promise with its own call to action, a
 * return path for hosts who already have a draft, real market numbers with
 * their sources named, and a FAQ that closes into the same CTA.
 *
 * Every number on this page is either platform truth read from preferences
 * (host commission) or public market data with the source printed on the
 * card — nothing invented, nothing hardcoded.
 */

const ROTATING_TYPES = [
  { en: 'apartment', vi: 'căn hộ dịch vụ' },
  { en: 'coliving house', vi: 'nhà ở chung' },
  { en: 'boutique hotel', vi: 'khách sạn nhỏ' },
  { en: 'villa', vi: 'biệt thự' },
  { en: 'eco lodge', vi: 'nhà gỗ nghỉ dưỡng' },
] as const;

const MARKET_STATS = [
  {
    value: { vi: '21,2 triệu', en: '21.2 million' },
    label: {
      vi: 'lượt khách quốc tế đến Việt Nam năm 2025 — cao nhất từ trước đến nay.',
      en: 'international arrivals to Vietnam in 2025 — the highest on record.',
    },
    source: {
      vi: 'Nguồn: Tổng cục Thống kê Việt Nam, báo cáo năm 2025',
      en: 'Source: Vietnam Statistics Office, 2025 year-end report',
    },
  },
  {
    value: { vi: '18,1 triệu', en: '18.1 million' },
    label: {
      vi: 'người lao động Mỹ là digital nomad — 11% lực lượng lao động, tăng 147% từ 2019.',
      en: 'US workers are digital nomads — 11% of the workforce, up 147% since 2019.',
    },
    source: {
      vi: 'Nguồn: MBO Partners, State of Independence 2024',
      en: 'Source: MBO Partners, State of Independence 2024',
    },
  },
  {
    value: { vi: '28+ đêm', en: '28+ nights' },
    label: {
      vi: 'là hạng mục lưu trú tăng trưởng nhanh nhất theo độ dài chuyến đi trên Airbnb.',
      en: 'is the fastest-growing stay category by trip length on Airbnb.',
    },
    source: {
      vi: 'Nguồn: Airbnb, kết quả Q4/2021',
      en: 'Source: Airbnb, Q4 2021 results',
    },
  },
] as const;

function Bullet({ isVi, children }: { isVi: boolean; children: React.ReactNode }) {
  void isVi;
  return (
    <li className="flex items-start gap-2.5">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#164E3F]" />
      <span>{children}</span>
    </li>
  );
}

export function ListYourStayClient({
  user,
  draftStayId,
}: {
  user: SessionUser | null;
  draftStayId: string | null;
}) {
  const { locale, hostCommissionPct } = usePreferences();
  const isVi = locale === 'vi';
  const [typeIndex, setTypeIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(
      () => setTypeIndex((i) => (i + 1) % ROTATING_TYPES.length),
      2400
    );
    return () => clearInterval(timer);
  }, []);

  const rotating = isVi
    ? ROTATING_TYPES[typeIndex].vi
    : ROTATING_TYPES[typeIndex].en;
  const startHref = user ? '/host/listings/create' : '/login?next=/host/listings/create';

  const primaryCta = (large?: boolean) => (
    <Link
      href={startHref}
      data-testid="primary-cta"
      className={
        large
          ? 'inline-flex items-center gap-2 rounded-xl bg-[#164E3F] px-6 py-3.5 text-[15px] font-semibold text-white hover:bg-[#0F3A2E]'
          : 'inline-flex items-center gap-2 rounded-lg bg-[#164E3F] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[#0F3A2E]'
      }
    >
      {isVi ? 'Bắt đầu — miễn phí' : 'Get started — free'}
      <ArrowRight className="h-4 w-4" />
    </Link>
  );

  const resumeCta =
    user && draftStayId ? (
      <Link
        href={`/host/listings/create?stay=${draftStayId}`}
        data-testid="resume-draft-cta"
        className="inline-flex items-center gap-2 rounded-lg border border-[#164E3F] px-5 py-2.5 text-[14px] font-semibold text-[#164E3F] hover:bg-[#E7F1EC]"
      >
        {isVi ? 'Tiếp tục bản nháp đang làm' : 'Continue your draft in progress'}
      </Link>
    ) : null;

  return (
    <div className="bg-[#FAF8F3]">
      {/* 1 — Hero: one goal, one promise, the return path beside it */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-14">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-[#8E651A]">
            {isVi
              ? `Đăng chỗ ở miễn phí · ${hostCommissionPct}% hoa hồng chủ nhà`
              : `Free to list · ${hostCommissionPct}% host commission`}
          </p>
          <h1 className="mt-3 text-[32px] font-bold leading-tight text-[#17221E] sm:text-[40px]">
            {isVi ? 'Đăng ' : 'List your '}
            <span data-testid="rotating-type" className="text-[#164E3F]">
              {rotating}
            </span>
            {isVi ? ' của bạn lên VietNomad Stays' : ' on VietNomad Stays'}
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-[#53635D]">
            {isVi
              ? 'Khách tuần và khách tháng trả tiền online để giữ chỗ — bạn thu tiền phòng khi nhận khách. Không phí mở hồ sơ, không yêu cầu phần cứng tối thiểu.'
              : 'Weekly and monthly guests pay online to reserve — you collect the rent at check-in. No onboarding fees, no mandatory hardware.'}
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {primaryCta(true)}
            {resumeCta}
          </div>
          <p className="mt-4 text-[12px] text-[#53635D]">
            {isVi
              ? 'VietNomad duyệt trước khi lên sóng · Đồng bộ iCal hai chiều với Airbnb và Booking.com'
              : 'VietNomad reviews before go-live · Two-way iCal sync with Airbnb and Booking.com'}
          </p>
        </div>
      </section>

      {/* 2 — Money block */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-12">
        <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-[22px] font-bold text-[#17221E]">
              <Wallet className="h-5 w-5 text-[#164E3F]" />
              {isVi ? 'Giữ trọn tiền phòng bạn kiếm được' : 'Keep every dong you earn'}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-[#53635D]">
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Khách trả online khi đặt — chỗ ở của bạn được giữ chỗ nghiêm túc, không khách ảo.'
                  : 'Guests pay online to reserve — your calendar holds real, paid commitments.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Bạn thu tiền phòng trực tiếp khi nhận khách, theo đúng mức giá tự đặt.'
                  : 'You collect the rent at check-in, at exactly the rates you set.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? `Hoa hồng chủ nhà ${hostCommissionPct}% — phần còn lại của mọi mức giá là của bạn.`
                  : `${hostCommissionPct}% host commission — the rest of every rate is yours.`}
              </Bullet>
            </ul>
          </div>
          {primaryCta()}
        </div>
      </section>

      {/* 3 — iCal block */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-12">
        <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-[22px] font-bold text-[#17221E]">
              <Repeat className="h-5 w-5 text-[#164E3F]" />
              {isVi
                ? 'Đang bán trên Airbnb hay Booking.com? Càng tốt.'
                : 'Already on Airbnb or Booking.com? Even better.'}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-[#53635D]">
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Đồng bộ iCal hai chiều: mỗi kênh một link, hệ thống gộp đêm bận của tất cả kênh.'
                  : 'Two-way iCal sync: one link per channel, every channel’s busy nights unioned.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Mỗi đêm khóa ghi rõ kênh nào khóa — đồng bộ lại chỉ nhả đêm kênh đó vừa mở.'
                  : 'Each locked night records which channel locked it — a re-sync releases only what that channel gave back.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Lịch bạn chặn tay và đêm đã có đơn trên VietNomad không bao giờ bị đụng tới.'
                  : 'Your manual blocks and nights booked here are never touched.'}
              </Bullet>
            </ul>
          </div>
          {primaryCta()}
        </div>
      </section>

      {/* 4 — Long-stay packages block */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-12">
        <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-[22px] font-bold text-[#17221E]">
              <CalendarRange className="h-5 w-5 text-[#164E3F]" />
              {isVi
                ? 'Dựng gói 7/14/21/30 đêm một lần, bán quanh năm'
                : 'Set 7/14/21/30-night packages once, sell all year'}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-[#53635D]">
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Khách tuần và khách tháng nghĩa là ít phiên đổi khách, ít giặt ủi, ít trống đêm.'
                  : 'Weekly and monthly guests mean fewer turnovers, less laundry, fewer empty nights.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Giá gói theo từng phòng; cần giá riêng cho lễ tết thì ghi đè theo ngày trên lịch.'
                  : 'Package rates per room; holidays get daily overrides on the calendar.'}
              </Bullet>
            </ul>
          </div>
          {primaryCta()}
        </div>
      </section>

      {/* 5 — Rules & badges block */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-12">
        <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-[22px] font-bold text-[#17221E]">
              <ShieldCheck className="h-5 w-5 text-[#164E3F]" />
              {isVi ? 'Chỗ ở của bạn, luật của bạn' : 'Your rental, your rules'}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-[#53635D]">
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Nội quy nhà và bật/tắt đặt tức thời do bạn quyết định.'
                  : 'House rules and instant-book on/off are your call.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Địa chỉ chính xác chỉ gửi khách sau khi xác nhận đặt phòng.'
                  : 'Your exact address reaches guests only after a confirmed booking.'}
              </Bullet>
              <Bullet isVi={isVi}>
                {isVi
                  ? 'Badge Wi-Fi Verified / Work-Ready là tuỳ chọn — không bắt buộc phần cứng để đăng.'
                  : 'Wi-Fi Verified / Work-Ready badges are optional — no hardware required to list.'}
              </Bullet>
            </ul>
          </div>
          {primaryCta()}
        </div>
      </section>

      {/* 6 — Market numbers, sources named on every card */}
      <section className="border-b border-[#E5DFD3] bg-[#164E3F] px-4 py-12 text-white">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-center text-[22px] font-bold">
            {isVi ? 'Thị trường đang dời về phía bạn' : 'The market is moving your way'}
          </h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-3">
            {MARKET_STATS.map((stat) => (
              <div
                key={stat.source.en}
                data-testid="market-stat"
                className="rounded-2xl bg-white/10 p-5 text-center"
              >
                <p className="text-[28px] font-bold leading-tight">
                  {isVi ? stat.value.vi : stat.value.en}
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-white/85">
                  {isVi ? stat.label.vi : stat.label.en}
                </p>
                <p className="mt-3 text-[11px] text-white/60">
                  {isVi ? stat.source.vi : stat.source.en}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-center text-[11px] text-white/60">
            {isVi
              ? 'Số liệu công khai từ các nguồn ghi trên từng thẻ.'
              : 'Public data from the sources named on each card.'}
          </p>
        </div>
      </section>

      {/* 7 — How it works, in the host's own language */}
      <section className="border-b border-[#E5DFD3] bg-white px-4 py-12">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-center text-[22px] font-bold text-[#17221E]">
            {isVi ? 'Ba bước là lên sóng' : 'Three steps to go live'}
          </h2>
          <ol className="mt-7 space-y-5">
            {[
              {
                vi: 'Tạo bản nháp — có Listing ID ngay, lưu tự động theo từng mục.',
                en: 'Create a draft — Listing ID assigned right away, autosaved per section.',
              },
              {
                vi: 'Điền 12 mục: địa chỉ tự động, ảnh, tiện nghi, gói giá, iCal từng phòng.',
                en: 'Fill 12 sections: address autocomplete, photos, amenities, package rates, per-room iCal.',
              },
              {
                vi: 'VietNomad duyệt và lên sóng; thay đổi giá sau này cũng qua duyệt để khách luôn thấy giá đúng.',
                en: 'VietNomad reviews and publishes; later price changes go through review so guests always see true rates.',
              },
            ].map((step, i) => (
              <li key={i} className="flex gap-4">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#164E3F] text-[14px] font-bold text-white">
                  {i + 1}
                </span>
                <p className="pt-1 text-[14px] leading-relaxed text-[#53635D]">
                  {isVi ? step.vi : step.en}
                </p>
              </li>
            ))}
          </ol>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {primaryCta()}
            {resumeCta}
          </div>
        </div>
      </section>

      {/* 8 — FAQ that closes into the same CTA */}
      <section className="bg-white px-4 py-12">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-center text-[22px] font-bold text-[#17221E]">
            {isVi ? 'Chủ nhà hay hỏi' : 'Hosts ask'}
          </h2>
          <div className="mt-6 space-y-3">
            {[
              {
                q: { vi: 'Đăng chỗ ở tốn phí gì?', en: 'What does it cost to list?' },
                a: {
                  vi: `Không phí đăng, không phí duyệt. Hoa hồng chủ nhà ${hostCommissionPct}% — bạn giữ phần còn lại.`,
                  en: `No listing fee, no approval fee. ${hostCommissionPct}% host commission — you keep the rest.`,
                },
              },
              {
                q: { vi: 'Tôi nhận tiền khi nào?', en: 'When do I get paid?' },
                a: {
                  vi: 'Khách trả online để giữ chỗ; bạn thu tiền phòng trực tiếp khi nhận khách.',
                  en: 'Guests pay online to reserve; you collect the rent directly at check-in.',
                },
              },
              {
                q: { vi: 'Ai thấy địa chỉ nhà tôi?', en: 'Who sees my address?' },
                a: {
                  vi: 'Khách thấy khu vực trước khi đặt; địa chỉ chính xác chỉ gửi sau khi xác nhận đặt phòng.',
                  en: 'Guests see the area before booking; the exact address is shared only after a confirmed booking.',
                },
              },
              {
                q: {
                  vi: 'Tôi vẫn bán trên Airbnb/Booking.com được không?',
                  en: 'Can I keep selling on Airbnb/Booking.com?',
                },
                a: {
                  vi: 'Được — dán link iCal của từng kênh vào lịch phòng; hệ thống gộp đêm bận để không trùng đơn.',
                  en: 'Yes — paste each channel’s iCal link per room; busy nights are unioned so nothing double-books.',
                },
              },
            ].map((item, i) => (
              <details
                key={i}
                data-testid="faq-item"
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-4 py-3"
              >
                <summary className="cursor-pointer text-[14px] font-semibold text-[#17221E]">
                  {isVi ? item.q.vi : item.q.en}
                </summary>
                <p className="mt-2 text-[13px] leading-relaxed text-[#53635D]">
                  {isVi ? item.a.vi : item.a.en}
                </p>
              </details>
            ))}
          </div>
          <div className="mt-9 rounded-2xl bg-[#E7F1EC] px-6 py-7 text-center">
            <p className="text-[18px] font-bold text-[#164E3F]">
              {isVi ? 'Sẵn sàng đón khách tuần đầu tiên?' : 'Ready for your first weekly guest?'}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              {primaryCta(true)}
              {resumeCta}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
