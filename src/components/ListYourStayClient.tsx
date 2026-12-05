'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import { usePreferences } from './PreferencesProvider';

/**
 * /list-your-stay — the host-facing landing page.
 *
 * Editorial, hospitality-first layout in the house style of
 * docs/UI_PRINCIPLES.md: photography and typography carry the page, whitespace
 * separates sections, and the only calls to action sit in the hero and at the
 * very end. No cards, no decorative icons, no repeated benefit strips. Every
 * claim is platform truth (commission read from preferences, rent collected at
 * check-in, iCal calendar sync) — nothing promised that the product does not
 * do, nothing numbered that we have not measured.
 */

const CONTAINER = 'mx-auto w-full max-w-[1200px] px-5 sm:px-8 lg:px-10';

export function ListYourStayClient({
  user,
  draftStayId,
}: {
  user: SessionUser | null;
  draftStayId: string | null;
}) {
  const { locale, hostCommissionPct } = usePreferences();
  const isVi = locale === 'vi';
  const noCommission = hostCommissionPct === 0;
  const startHref = user ? '/host/listings/create' : '/login?next=/host/listings/create';

  const benefits = [
    {
      h: isVi ? 'Đăng chỗ ở miễn phí' : 'Free to list',
      p: isVi
        ? 'Tạo hồ sơ chỗ ở với ảnh và tiện nghi mà không mất khoản phí nào, kể cả phí xét duyệt.'
        : 'Create your listing with photos and amenities at no cost — review included.',
    },
    {
      h: noCommission
        ? isVi
          ? 'Không thu hoa hồng chủ nhà'
          : 'No host commission'
        : isVi
          ? `Hoa hồng chủ nhà ${hostCommissionPct}%`
          : `${hostCommissionPct}% host commission`,
      p: noCommission
        ? isVi
          ? 'Stayora thu phí dịch vụ từ khách khi họ đặt chỗ. Khoản đó không trừ vào tiền thuê của bạn.'
          : 'Stayora charges guests a service fee when they book. It never comes out of your rent.'
        : isVi
          ? `Stayora thu ${hostCommissionPct}% hoa hồng trên mỗi đặt phòng hoàn tất; phần còn lại là của bạn.`
          : `Stayora takes ${hostCommissionPct}% commission on each completed booking; the rest is yours.`,
    },
    {
      h: isVi ? 'Nhận tiền thuê trực tiếp từ khách' : 'Rent paid to you directly',
      p: isVi
        ? 'Khi khách nhận phòng, bạn thu tiền thuê theo cách hai bên thuận tiện nhất: chuyển khoản, mã QR, thẻ hoặc tiền mặt.'
        : 'At check-in you collect the rent however suits you both: bank transfer, QR code, card or cash.',
    },
    {
      h: isVi ? 'Giá và lịch phòng do bạn quyết' : 'Your rates, your calendar',
      p: isVi
        ? 'Đặt giá theo tuần, theo tháng cho từng phòng, chặn đêm khi cần và chỉnh giá theo mùa.'
        : 'Set weekly and monthly rates per room, block nights whenever you need to, and adjust rates as seasons change.',
    },
  ];

  const steps = [
    {
      h: isVi ? 'Tạo chỗ ở' : 'Create your listing',
      p: isVi
        ? 'Thêm thông tin, hình ảnh và tiện nghi. Bản nháp được giữ lại để bạn quay lại hoàn thiện sau.'
        : 'Add the details, photos and amenities. Your draft is kept so you can finish it later.',
    },
    {
      h: isVi ? 'Đặt giá và mở lịch' : 'Set rates and open your calendar',
      p: isVi
        ? 'Đặt giá tuần, giá tháng cho từng phòng, và dán lịch iCal nếu bạn đang bán trên kênh khác.'
        : 'Set weekly and monthly rates per room, and paste your iCal links if you list on other channels.',
    },
    {
      h: isVi ? 'Gửi duyệt và đăng' : 'Submit for review',
      p: isVi
        ? 'Đội ngũ Stayora xem xét hồ sơ và đăng chỗ ở khi thông tin đã rõ ràng với khách.'
        : 'The Stayora team goes through your listing and publishes it once everything is clear for guests.',
    },
  ];

  const faqs = [
    {
      q: isVi ? 'Đăng chỗ ở có mất phí không?' : 'Does it cost anything to list?',
      a: isVi
        ? 'Không. Tạo hồ sơ, đăng ảnh và gửi duyệt đều miễn phí.'
        : 'No. Creating the listing, adding photos and submitting it for review are all free.',
    },
    {
      q: isVi
        ? 'Stayora thu bao nhiêu hoa hồng từ chủ nhà?'
        : 'How much commission does Stayora take from hosts?',
      a: noCommission
        ? isVi
          ? 'Hiện tại Stayora không thu hoa hồng chủ nhà. Stayora thu phí dịch vụ từ khách khi họ đặt chỗ.'
          : 'Stayora currently charges hosts no commission. Stayora earns a service fee from guests when they book.'
        : isVi
          ? `Stayora thu ${hostCommissionPct}% hoa hồng trên mỗi đặt phòng hoàn tất.`
          : `Stayora takes ${hostCommissionPct}% commission on each completed booking.`,
    },
    {
      q: isVi ? 'Tôi nhận tiền thuê như thế nào?' : 'How do I receive the rent?',
      a: isVi
        ? 'Khách trả phí đặt chỗ online để giữ ngày; tiền thuê bạn thu trực tiếp từ khách khi nhận phòng, bằng chuyển khoản, mã QR, thẻ hoặc tiền mặt.'
        : 'Guests pay the booking fee online to hold the dates; the rent you collect from guests yourself at check-in — bank transfer, QR code, card or cash.',
    },
    {
      q: isVi ? 'Ai quyết định giá thuê?' : 'Who sets the rates?',
      a: isVi
        ? 'Bạn. Giá tuần và giá tháng do bạn đặt cho từng phòng và có thể chỉnh bất cứ lúc nào. Thay đổi giá được xét duyệt trước khi hiển thị, để khách luôn thấy đúng giá bạn muốn bán.'
        : 'You do. Weekly and monthly rates are yours to set per room and can change at any time. Rate changes go through review before they go live, so guests always see the price you intend.',
    },
    {
      q: isVi
        ? 'Tôi có phải dành riêng phòng cho Stayora không?'
        : 'Do I have to set rooms aside for Stayora?',
      a: isVi
        ? 'Không. Bạn tiếp tục bán trên Airbnb, Booking.com hay kênh riêng của mình. Lịch đồng bộ giữa các kênh giúp hạn chế việc hai kênh nhận cùng một đêm.'
        : 'No. Keep selling on Airbnb, Booking.com or your own site. Calendar sync between channels keeps two of them from taking the same night.',
    },
    {
      q: isVi ? 'Quản lý lịch phòng ra sao?' : 'How do I manage my calendar?',
      a: isVi
        ? 'Mỗi phòng có một lịch riêng trong bảng điều khiển chủ nhà: bạn chặn đêm thủ công, bật hoặc tắt đặt tức thời, và dán liên kết iCal từ kênh khác để những đêm đã chốt bên đó tự động bị chặn ở đây.'
        : 'Each room has its own calendar in the host console: block nights by hand, turn instant booking on or off, and paste iCal links from your other channels so nights confirmed there are blocked here automatically.',
    },
    {
      q: isVi
        ? 'Chỗ ở nào được chấp nhận, xét duyệt ra sao?'
        : 'Which stays are accepted, and how does review work?',
      a: isVi
        ? 'Căn hộ dịch vụ, nhà ở chung, khách sạn nhỏ, biệt thự riêng và nhà gỗ nghỉ dưỡng đều đăng được. Sau khi bạn gửi hồ sơ, đội ngũ Stayora kiểm tra thông tin và ảnh trước khi chỗ ở xuất hiện công khai.'
        : 'Serviced apartments, coliving houses, boutique hotels, private villas and nature lodges can all be listed. Once you submit, the Stayora team checks the details and photos before the stay appears publicly.',
    },
  ];

  const primaryCta = (onDark?: boolean) => (
    <Link
      href={startHref}
      data-testid="primary-cta"
      className={
        onDark
          ? 'inline-flex items-center justify-center rounded-full bg-[#FAF8F3] px-7 py-3.5 text-[15px] font-semibold text-[#0F392E] transition-colors hover:bg-white'
          : 'inline-flex items-center justify-center rounded-full bg-[#164E3F] px-7 py-3.5 text-[15px] font-semibold text-white transition-colors hover:bg-[#0F392E]'
      }
    >
      {isVi ? 'Đăng chỗ ở của bạn' : 'List your stay'}
    </Link>
  );

  const resumeCta = (onDark?: boolean) =>
    user && draftStayId ? (
      <Link
        href={`/host/listings/create?stay=${draftStayId}`}
        data-testid="resume-draft-cta"
        className={
          onDark
            ? 'text-[14px] font-medium text-[#FAF8F3] underline underline-offset-4 hover:no-underline'
            : 'text-[14px] font-medium text-[#164E3F] underline underline-offset-4 hover:no-underline'
        }
      >
        {isVi ? 'Tiếp tục bản nháp đang dở' : 'Continue your draft'}
      </Link>
    ) : null;

  return (
    <div className="bg-[#FAF8F3] text-[#17221E]">
      {/* 1 — Hero */}
      <section className={`${CONTAINER} pb-16 pt-14 sm:pb-24 sm:pt-20`}>
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-6">
            <h1 className="font-serif-display text-[40px] font-medium leading-[1.08] tracking-[-0.015em] sm:text-[52px] lg:text-[54px]">
              {isVi ? 'Đón khách lưu trú dài ngày cùng Stayora' : 'Host longer stays with Stayora'}
            </h1>
            <p className="mt-6 max-w-[46ch] text-[17px] leading-[1.7] text-[#53635D] sm:text-[18px]">
              {isVi
                ? 'Stayora là nơi khách ở từ một tuần đến vài tháng tìm chỗ ở tại Việt Nam. Bạn đăng chỗ ở miễn phí, tự đặt giá và nhận tiền thuê trực tiếp từ khách.'
                : 'Stayora is where guests staying a week to a few months find their place in Vietnam. Listing is free, your rates are yours to set, and the rent comes to you directly.'}
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
              {primaryCta()}
              {resumeCta()}
            </div>
          </div>
          <div className="lg:col-span-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/stays/hanoi-tayho-jade.jpg"
              alt={
                isVi
                  ? 'Phòng ngủ căn hộ nhìn ra hồ ở Hà Nội, bàn làm việc bên cửa sổ'
                  : 'A lake-view apartment bedroom in Hanoi with a desk by the window'
              }
              width={1408}
              height={768}
              className="aspect-[4/3] w-full rounded-2xl object-cover lg:aspect-[5/4]"
            />
          </div>
        </div>
      </section>

      {/* 2 — Why host on Stayora */}
      <section className={`${CONTAINER} py-16 sm:py-24`}>
        <h2 className="font-serif-display max-w-[22ch] text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[34px]">
          {isVi ? 'Vì sao chủ nhà chọn Stayora?' : 'Why host on Stayora?'}
        </h2>
        <div className="mt-12 grid gap-x-16 gap-y-12 sm:mt-16 sm:grid-cols-2">
          {benefits.map((b) => (
            <div key={b.h} className="max-w-[44ch]">
              <h3 className="text-[19px] font-semibold leading-snug">{b.h}</h3>
              <p className="mt-2.5 text-[16px] leading-[1.75] text-[#53635D]">{b.p}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 3 — Keep your existing booking channels */}
      <section className={`${CONTAINER} py-16 sm:py-24`}>
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-6 lg:order-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/host-calendar-hanoi.jpg"
              alt={
                isVi
                  ? 'Một chủ nhà xem lịch phòng trên laptop tại phòng khách nhà mình'
                  : 'A host checking her room calendar on a laptop in her living room'
              }
              width={1408}
              height={768}
              loading="lazy"
              className="aspect-[4/3] w-full rounded-2xl object-cover"
            />
          </div>
          <div className="lg:col-span-6 lg:order-2">
            <h2 className="font-serif-display text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[34px]">
              {isVi
                ? 'Vẫn bán phòng trên các kênh bạn đang dùng'
                : 'Keep your existing booking channels'}
            </h2>
            <p className="mt-6 max-w-[52ch] text-[16px] leading-[1.75] text-[#53635D] sm:text-[17px]">
              {isVi
                ? 'Nhiều chủ nhà trên Stayora vẫn đón khách từ Airbnb và Booking.com. Bạn không cần dành riêng phòng cho Stayora, cũng không phải chọn một kênh duy nhất.'
                : 'Many Stayora hosts still welcome guests from Airbnb and Booking.com. You don’t have to set rooms aside for Stayora, or pick a single channel.'}
            </p>
            <p className="mt-5 max-w-[52ch] text-[16px] leading-[1.75] text-[#53635D] sm:text-[17px]">
              {isVi
                ? 'Mỗi phòng có lịch riêng. Dán liên kết iCal từ các kênh khác vào lịch đó: đêm đã có khách bên kia sẽ tự động bị chặn trên Stayora, và khách đặt ở đây cũng được ghi vào lịch của bạn. Đồng bộ giúp hạn chế trùng lịch; những đêm bạn tự chặn luôn được giữ nguyên.'
                : 'Each room has its own calendar. Paste the iCal link from your other channels into it: nights already taken elsewhere are blocked on Stayora automatically, and bookings made here are written back to your calendar. Syncing keeps double bookings unlikely, and nights you block yourself always stay blocked.'}
            </p>
          </div>
        </div>
      </section>

      {/* 4 — Set your rates and get paid directly */}
      <section className={`${CONTAINER} py-16 sm:py-24`}>
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-6">
            <h2 className="font-serif-display text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[34px]">
              {isVi
                ? 'Đặt giá của bạn, nhận tiền trực tiếp'
                : 'Set your rates and get paid directly'}
            </h2>
            <p className="mt-6 max-w-[52ch] text-[16px] leading-[1.75] text-[#53635D] sm:text-[17px]">
              {isVi
                ? 'Stayora dành cho khách ở từ bảy đêm trở lên, nên bạn đặt giá theo tuần và theo tháng cho từng phòng, thay vì giá đêm lẻ.'
                : 'Stayora is built for stays of seven nights or more, so you price each room by the week and by the month rather than night by night.'}
            </p>
            <dl className="mt-10 max-w-[52ch]">
              {[
                {
                  t: isVi ? 'Giá thuê' : 'Your rates',
                  d: isVi
                    ? 'Giá tuần và giá tháng cho từng phòng; ngày lễ tết có thể đặt giá riêng theo ngày.'
                    : 'Weekly and monthly rates per room, with per-day rates for holidays if you want them.',
                },
                {
                  t: isVi ? 'Phí đặt chỗ' : 'The booking fee',
                  d: isVi
                    ? 'Khách trả phí dịch vụ cho Stayora online để xác nhận đặt phòng. Khoản này không trừ vào tiền thuê của bạn.'
                    : 'Guests pay Stayora’s service fee online to confirm the reservation. It never comes out of your rent.',
                },
                {
                  t: isVi ? 'Tiền thuê' : 'Your rent',
                  d: isVi
                    ? 'Khi khách nhận phòng, bạn thu trực tiếp toàn bộ tiền thuê rồi xác nhận đã nhận trong bảng điều khiển chủ nhà.'
                    : 'At check-in you collect the full rent directly, then confirm receipt in the host console.',
                },
              ].map((row) => (
                <div
                  key={row.t}
                  className="grid gap-1.5 border-t border-[#E5DFD3] py-5 sm:grid-cols-[10rem_1fr] sm:gap-6"
                >
                  <dt className="text-[15px] font-semibold">{row.t}</dt>
                  <dd className="text-[15px] leading-[1.7] text-[#53635D]">{row.d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="lg:col-span-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/stays/indochine-kitchen-dining.jpg"
              alt={
                isVi
                  ? 'Bếp và bàn ăn gỗ mộc trong một chỗ ở tại Việt Nam'
                  : 'A wooden kitchen and dining table in a stay in Vietnam'
              }
              width={1408}
              height={768}
              loading="lazy"
              className="aspect-[4/3] w-full rounded-2xl object-cover"
            />
          </div>
        </div>
      </section>

      {/* 5 — How to get started */}
      <section className={`${CONTAINER} py-16 sm:py-24`}>
        <h2 className="font-serif-display text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[34px]">
          {isVi ? 'Bắt đầu như thế nào' : 'How to get started'}
        </h2>
        <ol className="mt-12 grid gap-12 sm:mt-16 sm:grid-cols-3 sm:gap-10">
          {steps.map((step, i) => (
            <li key={step.h} className="max-w-[36ch]">
              <span className="font-serif-display text-[26px] font-medium text-[#C25E28]">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-3 text-[18px] font-semibold leading-snug">{step.h}</h3>
              <p className="mt-2.5 text-[15px] leading-[1.75] text-[#53635D]">{step.p}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 6 — Frequently asked questions */}
      <section className={`${CONTAINER} py-16 sm:py-24`}>
        <div className="grid gap-10 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-4">
            <h2 className="font-serif-display text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[34px]">
              {isVi ? 'Câu hỏi thường gặp' : 'Frequently asked questions'}
            </h2>
          </div>
          <div className="lg:col-span-8">
            {faqs.map((item, i) => (
              <details
                key={item.q}
                data-testid="faq-item"
                className={`group border-t border-[#E5DFD3] ${i === faqs.length - 1 ? 'border-b' : ''}`}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[16px] font-semibold sm:text-[17px] [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#53635D] transition-transform group-open:rotate-180" />
                </summary>
                <p className="max-w-[62ch] pb-6 text-[15px] leading-[1.75] text-[#53635D] sm:text-[16px]">
                  {item.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 7 — Final CTA */}
      <section className="bg-[#0F392E] py-20 text-[#FAF8F3] sm:py-24">
        <div className={`${CONTAINER} flex flex-col items-start gap-8 sm:items-center sm:text-center`}>
          <h2 className="font-serif-display max-w-[24ch] text-[30px] font-medium leading-[1.15] tracking-[-0.01em] sm:text-[36px]">
            {isVi ? 'Đăng chỗ ở của bạn lên Stayora' : 'List your stay on Stayora'}
          </h2>
          <p className="max-w-[44ch] text-[16px] leading-[1.7] text-[#FAF8F3]/80 sm:text-[17px]">
            {isVi
              ? 'Tạo bản nháp miễn phí — bạn có thể quay lại hoàn thiện sau.'
              : 'Start a free draft — you can come back and finish it later.'}
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            {primaryCta(true)}
            {resumeCta(true)}
          </div>
        </div>
      </section>
    </div>
  );
}
