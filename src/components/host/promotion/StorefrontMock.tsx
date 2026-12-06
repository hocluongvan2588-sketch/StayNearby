'use client';

/**
 * A model of the guest surface around a promoted listing.
 *
 * It is drawn from the storefront's own measurements — the page width, the
 * section header, the rail and grid column counts, the results toolbar, and
 * the real `StayCard` — at the width the storefront really lays out at, then
 * scaled down to fit the preview column. So the proportions, the typography
 * and the card are the real thing, while the frame stays a picture: no links,
 * no scripts and no iframe of the live site.
 *
 * Every listing in the model is a real listing the surface returns, in the
 * order it returns them. When the catalogue has fewer listings than the
 * section shows, the empty cells are neutral skeletons — never an invented
 * listing, photo or price. The frame around the host's own card exists only
 * here: nothing on the storefront draws it.
 */
import { useEffect, useRef, useState } from 'react';
import { StayCard } from '@/components/StayCard';
import type { StayCardItem } from '@/modules/catalog';
import { MODEL_WIDTH, type SurfaceModel } from './preview-model';

/**
 * Scales the fixed-width model down to the column it sits in, and keeps the
 * frame the height of the scaled picture so nothing overlaps the copy below.
 * Falls back to no scaling when there is nothing to measure (a test
 * environment without ResizeObserver, or a server render).
 */
function useScaledModel(modelWidth: number) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const inner = innerRef.current;
    if (!wrap || !inner) return;
    const measure = () => {
      const available = wrap.clientWidth;
      const next = available > 0 ? Math.min(1, available / modelWidth) : 1;
      setScale(next);
      setHeight(inner.offsetHeight > 0 ? Math.ceil(inner.offsetHeight * next) : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [modelWidth]);

  return { wrapRef, innerRef, scale, height };
}

function BrandMark() {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#164E3F] text-[#FAF8F3]">
        <svg viewBox="0 0 28 28" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path d="M4 18.5L14 7l10 11.5H4z" strokeLinejoin="round" />
          <path d="M10.5 21.5a5 5 0 017 0" strokeLinecap="round" />
        </svg>
      </span>
      <span className="leading-tight">
        <span className="block font-serif-display text-lg font-semibold tracking-tight text-[#164E3F]">
          Stayora
        </span>
        <span className="block text-[9px] font-semibold uppercase tracking-[0.18em] text-[#53635D]">
          Vietnam Stays
        </span>
      </span>
    </span>
  );
}

/** The site header, with its real height, border and navigation labels. */
function MockHeader({ isVi, desktop }: { isVi: boolean; desktop: boolean }) {
  return (
    <div className="flex h-16 items-center justify-between gap-4 border-b border-[#E5DFD3] bg-white px-4 lg:px-8">
      <BrandMark />
      {desktop ? (
        <nav className="flex shrink-0 items-center gap-1 text-sm font-medium text-[#17221E]">
          <span className="rounded-full px-3 py-2">{isVi ? 'Khám phá' : 'Explore'}</span>
          <span className="rounded-full px-3 py-2">{isVi ? 'Chỗ ở' : 'Stays'}</span>
          <span className="rounded-full px-3 py-2 text-[#C25E28]">{isVi ? 'Ưu đãi' : 'Deals'}</span>
          <span className="rounded-full px-3 py-2">{isVi ? 'Cộng đồng' : 'Community'}</span>
          <span className="rounded-full px-3 py-2 text-[#A67C2E]">{isVi ? 'Hội viên' : 'Membership'}</span>
        </nav>
      ) : null}
      <div className="flex shrink-0 items-center gap-2">
        {desktop ? (
          <>
            <span className="rounded-full border border-[#E5DFD3] px-3 py-1.5 text-sm text-[#17221E]">
              {isVi ? 'Đăng nhập' : 'Sign in'}
            </span>
            <span className="h-8 w-8 rounded-full bg-[#EFEAE0]" />
          </>
        ) : (
          <span className="space-y-1.5">
            <span className="block h-0.5 w-5 rounded bg-[#17221E]" />
            <span className="block h-0.5 w-5 rounded bg-[#17221E]" />
            <span className="block h-0.5 w-3.5 rounded bg-[#17221E]" />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The home banner and its search panel. The field labels and their opening
 * values are the search bar's own; the banner copy stays a neutral block,
 * because that headline is published content and the model does not rewrite it.
 */
function MockHeroSearch({
  isVi,
  desktop,
  model,
}: {
  isVi: boolean;
  desktop: boolean;
  model: SurfaceModel;
}) {
  const fields: { label: string; value: string }[] = [
    {
      label: isVi ? 'Điểm đến' : 'Destination',
      value: isVi ? 'Khắp Việt Nam' : 'Anywhere in Vietnam',
    },
    {
      label: isVi ? 'Nhận phòng' : 'Check-in',
      value: isVi ? model.heroCheckInLabelVi : model.heroCheckInLabelEn,
    },
    {
      label: isVi ? 'Thời gian lưu trú' : 'Stay length',
      value: isVi ? `${model.heroNights} đêm` : `${model.heroNights} nights`,
    },
    {
      label: isVi ? 'Phong cách' : 'Travel style',
      value: isVi ? 'Mọi phong cách' : 'Any experience',
    },
  ];
  return (
    <div className={`bg-[#0F392E] ${desktop ? 'px-8 pb-10 pt-14' : 'px-4 pb-6 pt-8'}`}>
      <div className="space-y-3">
        <span className={`block rounded bg-white/15 ${desktop ? 'h-9 w-[440px]' : 'h-6 w-[230px]'}`} />
        <span className={`block rounded bg-white/10 ${desktop ? 'h-4 w-[600px]' : 'h-3 w-[270px]'}`} />
      </div>
      <div className={`bg-white ${desktop ? 'mt-9 flex items-stretch rounded-full p-1.5' : 'mt-6 rounded-2xl p-1.5'}`}>
        <div className={desktop ? 'flex flex-1 items-stretch' : ''}>
          {fields.map((field, index) => (
            <div
              key={field.label}
              className={`py-2.5 ${desktop ? 'flex-1 px-5' : 'px-3'} ${
                index < fields.length - 1 ? 'border-b border-[#E5DFD3]' : ''
              } ${desktop && index < fields.length - 1 ? 'lg:border-r' : ''}`}
            >
              <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
                {field.label}
              </span>
              <span className="block text-sm font-semibold text-[#17221E]">{field.value}</span>
            </div>
          ))}
        </div>
        <span
          className={`flex items-center justify-center bg-[#164E3F] text-sm font-semibold text-white ${
            desktop ? 'ml-2 rounded-full px-6 py-2.5' : 'mt-2 rounded-xl px-4 py-2.5'
          }`}
        >
          {isVi ? 'Tìm chỗ ở' : 'Search stays'}
        </span>
      </div>
    </div>
  );
}

/** The section header every guest rail and grid uses. */
function MockSectionHeader({
  title,
  linkLabel,
  desktop,
}: {
  title: string;
  linkLabel: string;
  desktop: boolean;
}) {
  return (
    <div className={`flex items-end justify-between gap-3 ${desktop ? 'mb-8' : 'mb-5'}`}>
      <h3
        className={`font-semibold tracking-tight text-[#17221E] ${
          desktop ? 'text-[24px]' : 'text-[19px]'
        }`}
      >
        {title}
      </h3>
      <span className="shrink-0 text-sm font-semibold text-[#164E3F]">{linkLabel} →</span>
    </div>
  );
}

/** The opening of a destination page: the city title and its section nav. */
function MockDestinationHead({
  isVi,
  desktop,
  model,
}: {
  isVi: boolean;
  desktop: boolean;
  model: SurfaceModel;
}) {
  return (
    <div className={`border-b border-[#E5DFD3] ${desktop ? 'px-8 pb-6 pt-10' : 'px-4 pb-5 pt-6'}`}>
      <h2
        className={`font-serif-display font-semibold tracking-tight text-[#17221E] ${
          desktop ? 'text-[44px] leading-[1.08]' : 'text-[26px] leading-tight'
        }`}
      >
        {isVi ? model.destinationNameVi : model.destinationNameEn}
      </h2>
      <div className="mt-5 flex items-center gap-5 text-sm font-medium text-[#53635D]">
        <span className="border-b-2 border-[#164E3F] pb-1.5 font-semibold text-[#17221E]">
          {isVi ? 'Chỗ ở' : 'Stays'}
        </span>
        <span className="pb-1.5">{isVi ? 'Khu vực' : 'Areas'}</span>
        <span className="pb-1.5">{isVi ? 'Khám phá' : 'Discover'}</span>
        {desktop ? (
          <>
            <span className="pb-1.5">{isVi ? 'Sự kiện' : 'Events'}</span>
            <span className="pb-1.5">{isVi ? 'Cẩm nang' : 'Guides'}</span>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The results toolbar: the real count line, the day steppers and the sort
 * control, with the mobile Filters button below on a phone.
 */
function MockResultsToolbar({
  isVi,
  desktop,
  model,
}: {
  isVi: boolean;
  desktop: boolean;
  model: SurfaceModel;
}) {
  const countLine = isVi
    ? `${model.totalResults} chỗ ở sẵn sàng cho ${model.nights} đêm · nhận phòng ${model.checkInLabelVi}`
    : `${model.totalResults} ${model.totalResults === 1 ? 'stay' : 'stays'} available for ${model.nights} nights · check-in ${model.checkInLabelEn}`;
  const pill =
    'flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-medium text-[#17221E]';

  return (
    <div className={desktop ? 'mb-8' : 'mb-5'}>
      <div
        className={`flex items-end justify-between gap-4 border-b border-[#E5DFD3] pb-6 ${
          desktop ? '' : 'flex-col items-start gap-3'
        }`}
      >
        <div>
          {model.placement === 'search' ? (
            <>
              <p
                className={`font-semibold tracking-tight text-[#17221E] ${
                  desktop ? 'text-[28px]' : 'text-[19px]'
                }`}
              >
                {isVi
                  ? `${model.totalResults} chỗ ở sẵn sàng cho ${model.nights} đêm`
                  : `${model.totalResults} ${model.totalResults === 1 ? 'stay' : 'stays'} available for ${model.nights} nights`}
              </p>
              <p className="mt-1.5 text-sm text-[#53635D]">
                {isVi
                  ? `Nhận phòng ${model.checkInLabelVi}. Tùy chỉnh theo thành phố, phong cách, tiện nghi sinh hoạt hoặc không gian làm việc.`
                  : `Check-in ${model.checkInLabelEn}. Refine by city, travel style, home comforts, or optional remote-work setup.`}
              </p>
            </>
          ) : (
            <p className="text-sm font-medium text-[#53635D]">{countLine}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={pill}>‹ {isVi ? 'Lùi 1 ngày' : 'Previous day'}</span>
          <span className={pill}>{isVi ? 'Tiến 1 ngày' : 'Next day'} ›</span>
          <span className={`${pill} font-semibold`}>{isVi ? 'Nổi bật nhất' : 'Featured'}</span>
        </div>
      </div>
      {!desktop ? (
        <span className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-4 py-2.5 text-sm font-semibold text-[#17221E]">
          {isVi ? 'Bộ lọc' : 'Filters'}
        </span>
      ) : null}
    </div>
  );
}

/** The filter sidebar that sits beside the results on a desktop. */
function MockFilterSidebar({ isVi }: { isVi: boolean }) {
  return (
    <aside className="w-[260px] shrink-0 space-y-6 rounded-2xl border border-[#E5DFD3] bg-white p-5">
      <div className="flex items-center justify-between border-b border-[#E5DFD3] pb-3">
        <span className="text-sm font-semibold text-[#17221E]">
          {isVi ? 'Bộ lọc chỗ ở' : 'Filters'}
        </span>
        <span className="text-xs font-medium text-[#C25E28]">
          {isVi ? 'Xóa bộ lọc' : 'Reset filters'}
        </span>
      </div>
      <div className="space-y-2">
        <span className="block text-xs font-semibold uppercase tracking-wider text-[#53635D]">
          {isVi ? 'Thời gian lưu trú' : 'Stay length'}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {[7, 14, 21, 30].map((n, index) => (
            <span
              key={n}
              className={`rounded-lg border px-2 py-1.5 text-center text-xs ${
                index === 3
                  ? 'border-[#164E3F] bg-[#E7F1EC] font-semibold text-[#164E3F]'
                  : 'border-[#E5DFD3] text-[#53635D]'
              }`}
            >
              {isVi ? `${n} đêm` : `${n} nights`}
            </span>
          ))}
        </div>
      </div>
      {[
        isVi ? 'Nhận phòng' : 'Check-in',
        isVi ? 'Điểm đến' : 'Destination',
        isVi ? 'Phong cách du lịch' : 'Travel style',
        isVi ? 'Không gian làm việc' : 'Work setup',
        isVi ? 'Tiện nghi sinh hoạt' : 'Home comforts',
      ].map((label) => (
        <div key={label} className="space-y-1.5">
          <span className="block text-xs font-semibold uppercase tracking-wider text-[#53635D]">
            {label}
          </span>
          <span className="block h-8 rounded-lg border border-[#E5DFD3]" />
        </div>
      ))}
    </aside>
  );
}

/** A cell with no real listing behind it: neutral, and labelled as empty. */
function SkeletonCard() {
  return (
    <div data-testid="preview-skeleton" aria-hidden="true">
      <div className="aspect-square rounded-[1.25rem] bg-[#EFEAE0]" />
      <span className="mt-3 block h-3.5 w-3/4 rounded bg-[#EFEAE0]" />
      <span className="mt-2 block h-3 w-1/2 rounded bg-[#EFEAE0]" />
      <span className="mt-2 block h-3 w-1/3 rounded bg-[#EFEAE0]" />
    </div>
  );
}

/** One card cell. The advertising position carries the preview-only frame. */
function CardCell({
  card,
  promoted,
  caption,
  widthClass,
}: {
  card: StayCardItem | null;
  promoted: boolean;
  caption: string;
  widthClass?: string;
}) {
  return (
    <div className={widthClass}>
      {card ? (
        <div
          className={
            promoted
              ? 'rounded-[1.4rem] ring-2 ring-[#164E3F] ring-offset-4 ring-offset-white'
              : undefined
          }
          data-promoted={promoted ? 'true' : undefined}
        >
          <StayCard stay={card} />
        </div>
      ) : (
        <SkeletonCard />
      )}
      {promoted && card ? (
        <p className="mt-2 text-[11px] font-semibold text-[#164E3F]" data-testid="preview-promoted-caption">
          {caption}
        </p>
      ) : null}
    </div>
  );
}

/** Which cell is the advertising position, for both the rail and the grid. */
function cellPromoted(model: SurfaceModel, index: number): boolean {
  const filled = model.visible.length;
  return model.scrolled ? index === filled - 1 : index === model.promotedIndex;
}

/** Horizontal rail, with the item widths the storefront rail uses. */
function MockRail({
  model,
  desktop,
  caption,
}: {
  model: SurfaceModel;
  desktop: boolean;
  caption: string;
}) {
  return (
    <div className="flex gap-3 overflow-hidden">
      {model.visible.map((card, index) => (
        <CardCell
          key={card.id}
          card={card}
          promoted={cellPromoted(model, index)}
          caption={caption}
          widthClass={`shrink-0 ${desktop ? 'w-[23%]' : 'w-[44%]'}`}
        />
      ))}
      {Array.from({ length: Math.max(0, model.cells - model.visible.length) }, (_, index) => (
        <div key={`empty-${index}`} className={`shrink-0 ${desktop ? 'w-[23%]' : 'w-[44%]'}`}>
          <SkeletonCard />
        </div>
      ))}
    </div>
  );
}

/** Results grid, with the column counts the storefront grid uses. */
function MockGrid({
  model,
  desktop,
  caption,
}: {
  model: SurfaceModel;
  desktop: boolean;
  caption: string;
}) {
  return (
    <div className={`grid gap-x-6 gap-y-10 ${desktop ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {model.visible.map((card, index) => (
        <CardCell key={card.id} card={card} promoted={cellPromoted(model, index)} caption={caption} />
      ))}
      {Array.from({ length: Math.max(0, model.cells - model.visible.length) }, (_, index) => (
        <SkeletonCard key={`empty-${index}`} />
      ))}
    </div>
  );
}

/**
 * The model itself: `placement` decides which surface is drawn, `viewport`
 * decides the page width and the column counts, and the listing the host picks
 * is marked where the ranking code really puts it.
 */
export function StorefrontMock({ model, isVi }: { model: SurfaceModel; isVi: boolean }) {
  const desktop = model.viewport === 'desktop';
  const width = MODEL_WIDTH[model.viewport];
  const { wrapRef, innerRef, scale, height } = useScaledModel(width);

  const rail = model.placement === 'homepage';
  const caption = isVi ? 'Vị trí quảng cáo của bạn' : 'Your advertising position';
  const sectionTitle = rail
    ? isVi
      ? 'Chỗ ở nổi bật'
      : 'Featured stays'
    : model.placement === 'destination'
      ? isVi
        ? `Chỗ ở tại ${model.destinationNameVi}`
        : `Stays in ${model.destinationNameEn}`
      : '';
  const sectionLink = rail
    ? isVi
      ? 'Xem tất cả chỗ ở'
      : 'Browse all stays'
    : isVi
      ? 'Xem tất cả'
      : 'See all stays';

  return (
    <div
      ref={wrapRef}
      className="overflow-hidden rounded-xl border border-[#E5DFD3] bg-white"
      style={height ? { height } : undefined}
      data-testid={`surface-${model.placement}`}
    >
      <div
        ref={innerRef}
        style={{
          width,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          pointerEvents: 'none',
        }}
        aria-hidden="true"
      >
        <MockHeader isVi={isVi} desktop={desktop} />

        {rail ? <MockHeroSearch isVi={isVi} desktop={desktop} model={model} /> : null}
        {model.placement === 'destination' ? (
          <MockDestinationHead isVi={isVi} desktop={desktop} model={model} />
        ) : null}

        <div className={desktop ? 'px-8 py-10' : 'px-4 py-6'}>
          {rail ? (
            <>
              <MockSectionHeader title={sectionTitle} linkLabel={sectionLink} desktop={desktop} />
              <MockRail model={model} desktop={desktop} caption={caption} />
            </>
          ) : (
            <>
              {model.placement === 'destination' ? (
                <MockSectionHeader title={sectionTitle} linkLabel={sectionLink} desktop={desktop} />
              ) : null}
              <MockResultsToolbar isVi={isVi} desktop={desktop} model={model} />
              <div className={`grid gap-8 ${desktop ? 'grid-cols-[260px_1fr] items-start' : ''}`}>
                {desktop ? <MockFilterSidebar isVi={isVi} /> : null}
                <MockGrid model={model} desktop={desktop} caption={caption} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
