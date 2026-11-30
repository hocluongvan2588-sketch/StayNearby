'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import {
  MAX_NIGHTS,
  STAY_PACKAGE_TIERS,
  clampStayNights,
} from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { formatCountNoun, formatNightsLabel, formatStayDateLabel } from '@/lib/i18n';
import type { DestinationSummary, LifestyleItem, StayCardItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';
import { PaginatedStayGrid } from './PaginatedStayGrid';

export interface SearchFilterState {
  destination: string;
  lifestyle: string;
  checkIn: string;
  nights: number;
  minWifi: string;
  wifiVerified: boolean;
  workReady: boolean;
  workspace: boolean;
  chair: boolean;
  monitor: boolean;
  booth: boolean;
  kitchen: boolean;
  laundry: boolean;
  pet: boolean;
  sort: string;
}

export function SearchStaysClient({
  stays,
  destinations,
  lifestyles,
  filters,
  savedIds,
  isAuthenticated,
}: {
  stays: StayCardItem[];
  destinations: DestinationSummary[];
  lifestyles: LifestyleItem[];
  filters: SearchFilterState;
  savedIds: string[];
  isAuthenticated: boolean;
}) {
  const router = useRouter();
  const { locale, platformConfig } = usePreferences();
  const isVi = locale === 'vi';
  const minNights = platformConfig.defaultMinNights;
  const tierOptions = STAY_PACKAGE_TIERS.filter((n) => n >= minNights);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [mobileSheetSection, setMobileSheetSection] = useState<'none' | 'dates' | 'style' | 'amenities'>('none');
  
  const activeFilterCount = [
    filters.destination !== 'all',
    filters.lifestyle !== 'all',
    Boolean(filters.minWifi),
    filters.wifiVerified,
    filters.workReady,
    filters.workspace,
    filters.chair,
    filters.monitor,
    filters.booth,
    filters.kitchen,
    filters.laundry,
    filters.pet,
    filters.sort !== 'featured',
  ].filter(Boolean).length;

  function pushFilters(next: Partial<SearchFilterState>) {
    const merged = { ...filters, ...next };
    const sp = new URLSearchParams();
    if (merged.destination && merged.destination !== 'all') sp.set('destination', merged.destination);
    if (merged.lifestyle && merged.lifestyle !== 'all') sp.set('lifestyle', merged.lifestyle);
    if (merged.checkIn) sp.set('checkIn', merged.checkIn);
    if (merged.nights) sp.set('nights', String(merged.nights));
    if (merged.minWifi) sp.set('minWifi', merged.minWifi);
    if (merged.wifiVerified) sp.set('wifiVerified', '1');
    if (merged.workReady) sp.set('workReady', '1');
    if (merged.workspace) sp.set('workspace', '1');
    if (merged.chair) sp.set('chair', '1');
    if (merged.monitor) sp.set('monitor', '1');
    if (merged.booth) sp.set('booth', '1');
    if (merged.kitchen) sp.set('kitchen', '1');
    if (merged.laundry) sp.set('laundry', '1');
    if (merged.pet) sp.set('pet', '1');
    if (merged.sort && merged.sort !== 'featured') sp.set('sort', merged.sort);
    router.push(`/stays?${sp.toString()}`);
  }

  // Mobile Search Pill (top of results)
  const [destQuery, setDestQuery] = useState('');
  const query = destQuery.trim().toLowerCase();
  const filteredDestinations =
    query.length === 0
      ? destinations
      : destinations.filter(
          (d) =>
            d.nameVi.toLowerCase().includes(query) ||
            d.nameEn.toLowerCase().includes(query)
        );

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Mobile Search Pill Header */}
      <div className="mb-4 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileSheetSection('none')}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-[#E5DFD3] bg-white px-5 py-3.5 text-sm font-medium text-[#53635D] shadow-xl transition hover:text-[#17221E]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-lg">
            🌏
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-[#17221E]">
              {isVi ? 'Bắt đầu tìm kiếm' : 'Start searching'}
            </span>
            <span className="block truncate text-[13px] text-[#53635D]">
              {isVi ? `Nhận phòng ${formatStayDateLabel(filters.checkIn, locale)}. ${filters.nights} đêm.` : `Check-in ${formatStayDateLabel(filters.checkIn, locale)}. ${formatNightsLabel(filters.nights, locale)}.`}
            </span>
          </span>
        </button>
      </div>

      {/* Desktop Header */}
      <div className="hidden mb-8 flex flex-col justify-between gap-4 border-b border-[#E5DFD3] pb-6 md:flex-row md:items-end lg:block">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#17221E] sm:text-[28px]">
            {isVi
              ? `${stays.length} chỗ ở sẵn sàng cho ${filters.nights} đêm`
              : `${formatCountNoun(stays.length, 'stay', 'stays', 'chỗ ở', locale)} available for ${formatNightsLabel(filters.nights, locale)}`}
          </h1>
          <p className="mt-1.5 text-sm text-[#53635D]">
            {isVi
              ? `Nhận phòng ${formatStayDateLabel(filters.checkIn, locale)}. Tùy chỉnh theo thành phố, phong cách, tiện nghi sinh hoạt hoặc không gian làm việc.`
              : `Check-in ${formatStayDateLabel(filters.checkIn, locale)}. Refine by city, travel style, home comforts, or optional remote-work setup.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => pushFilters({ checkIn: addDaysIso(filters.checkIn, -1) })}
            className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-medium text-[#17221E] hover:bg-[#FAF8F3]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            {isVi ? 'Lùi 1 ngày' : 'Previous day'}
          </button>
          <button
            type="button"
            onClick={() => pushFilters({ checkIn: addDaysIso(filters.checkIn, 1) })}
            className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-medium text-[#17221E] hover:bg-[#FAF8F3]"
          >
            {isVi ? 'Tiến 1 ngày' : 'Next day'}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <select
            value={filters.sort}
            onChange={(e) => pushFilters({ sort: e.target.value })}
            className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#17221E] outline-none"
          >
            <option value="featured">{isVi ? 'Nổi bật nhất' : 'Featured'}</option>
            <option value="price_asc">{isVi ? 'Giá tốt nhất' : 'Lowest price'}</option>
            <option value="rating_desc">{isVi ? 'Đánh giá cao nhất' : 'Highest rated'}</option>
            <option value="savings_desc">{isVi ? 'Ưu đãi lưu trú dài nhiều nhất' : 'Best stay savings'}</option>
            <option value="wifi_desc">{isVi ? 'Wi-Fi nhanh nhất' : 'Fastest Wi-Fi'}</option>
          </select>
        </div>
      </div>

      {/* Mobile: collapsible filters bottom sheet / pill toggle */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => {
            setShowMobileFilters((v) => !v);
            setMobileSheetSection('none');
          }}
          className={`mb-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-4 py-2.5 text-sm font-semibold text-[#17221E] shadow-sm ${
            showMobileFilters ? 'bg-[#E7F1EC] text-[#164E3F]' : ''
          }`}
        >
          <SlidersHorizontal className="h-4 w-4 text-[#164E3F]" />
          {showMobileFilters
            ? isVi
              ? 'Ẩn bộ lọc'
              : 'Hide filters'
            : activeFilterCount > 0
            ? isVi
              ? `Bộ lọc (${activeFilterCount})`
              : `Filters (${activeFilterCount})`
            : isVi
            ? 'Bộ lọc'
            : 'Filters'}
        </button>

        {/* Mobile Filter Bottom Sheet */}
        {showMobileFilters && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={isVi ? 'Bộ lọc chỗ ở' : 'Filters'}
          >
            <button
              type="button"
              aria-label={isVi ? 'Đóng bộ lọc' : 'Close filters'}
              onClick={() => setShowMobileFilters(false)}
              className="absolute inset-0 bg-black/50"
            />
            <div className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-lg sm:rounded-3xl">
              <div className="flex items-center justify-between border-b border-[#E5DFD3] px-5 py-3">
                <span className="text-sm font-semibold text-[#17221E]">
                  {isVi ? 'Bộ lọc chỗ ở' : 'Filters'}
                </span>
                <button
                  type="button"
                  aria-label={isVi ? 'Đóng' : 'Close'}
                  onClick={() => setShowMobileFilters(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E5DFD3] text-[#17221E] transition hover:bg-[#FAF8F3]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
                {/* Địa điểm: live filter + suggested list */}
                <div>
                  <h2 className="mb-3 text-[22px] font-semibold tracking-tight text-[#17221E]">
                    {isVi ? 'Địa điểm' : 'Where'}
                  </h2>
                  <div className="flex items-center gap-2 rounded-xl border border-[#D4CEC2] px-3.5 py-3 focus-within:border-[#164E3F]">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-lg">
                      🌏
                    </span>
                    <input
                      type="text"
                      value={destQuery}
                      onChange={(e) => setDestQuery(e.target.value)}
                      placeholder={isVi ? 'Tìm kiếm điểm đến' : 'Search destinations'}
                      autoFocus
                      className="w-full bg-transparent text-base text-[#17221E] outline-none placeholder:text-[#8A9691]"
                    />
                    {destQuery && (
                      <button
                        type="button"
                        aria-label={isVi ? 'Xóa từ khóa' : 'Clear query'}
                        onClick={() => setDestQuery('')}
                        className="text-[#53635D] transition hover:text-[#17221E]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {query && (
                    <div className="mt-4 space-y-1">
                      <button
                        type="button"
                        onClick={() => pushFilters({ destination: 'all' })}
                        className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-[#FAF8F3] ${
                          filters.destination === 'all' ? 'bg-[#FAF8F3]' : ''
                        }`}
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-lg">
                          🌏
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-[#17221E]">
                            {isVi ? 'Khắp Việt Nam' : 'Anywhere in Vietnam'}
                          </span>
                          <span className="block truncate text-[13px] text-[#53635D]">
                            {isVi ? 'Xem tất cả chỗ ở' : 'Browse every stay'}
                          </span>
                        </span>
                      </button>
                      {filteredDestinations.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => pushFilters({ destination: d.slug })}
                          className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-[#FAF8F3] ${
                            filters.destination === d.slug ? 'bg-[#FAF8F3]' : ''
                          }`}
                        >
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-[#164E3F]">
                            <span className="text-lg">{d.nameEn.slice(0, 1)}</span>
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-[#17221E]">
                              {isVi ? d.nameVi : d.nameEn}
                            </span>
                            <span className="block truncate text-[13px] text-[#53635D]">
                              {d.liveStaysCount > 0
                                ? isVi
                                  ? `${d.liveStaysCount} chỗ ở`
                                  : `${d.liveStaysCount} ${d.liveStaysCount === 1 ? 'stay' : 'stays'}`
                                : isVi
                                ? d.regionVi.split(',')[0]
                                : d.regionEn.split(',')[0]}
                            </span>
                          </span>
                        </button>
                      ))}
                      {filteredDestinations.length === 0 && (
                        <p className="px-2 py-3 text-sm text-[#53635D]">
                          {isVi ? 'Không có điểm đến phù hợp.' : 'No destinations match.'}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Thời gian: accordion row */}
                <div className="border-t border-[#E5DFD3] pt-4">
                  <button
                    type="button"
                    onClick={() => setMobileSheetSection((s) => (s === 'dates' ? 'none' : 'dates'))}
                    aria-expanded={mobileSheetSection === 'dates'}
                    className="flex w-full items-center justify-between gap-3"
                  >
                    <span className="text-sm font-semibold text-[#17221E]">
                      {isVi ? 'Thời gian' : 'Dates'}
                    </span>
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#17221E]">
                      <span className="truncate">
                        {filters.checkIn} · {filters.nights}{' '}
                        {isVi ? 'đêm' : 'nights'}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#53635D] transition ${
                          mobileSheetSection === 'dates' ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </button>
                  {mobileSheetSection === 'dates' && (
                    <div className="mt-3 space-y-3">
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
                          {isVi ? 'Nhận phòng' : 'Check-in'}
                        </span>
                        <input
                          type="date"
                          value={filters.checkIn}
                          min={getTodayIsoVietnam()}
                          onChange={(e) => pushFilters({ checkIn: e.target.value })}
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3.5 py-2.5 text-base font-semibold text-[#17221E] outline-none"
                        />
                      </label>
                      <div>
                        <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
                          {isVi ? 'Thời gian lưu trú' : 'Stay length'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {tierOptions.map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => pushFilters({ nights: n })}
                              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                                filters.nights === n
                                  ? 'bg-[#164E3F] text-white'
                                  : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                              }`}
                            >
                              {n === 30
                                ? isVi
                                  ? '1 tháng'
                                  : '1 month'
                                : `${n} ${isVi ? 'đêm' : 'nights'}`}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => pushFilters({ nights: 30 })} // Custom handled via input
                            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                              filters.nights === 30
                                ? 'bg-[#164E3F] text-white'
                                : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                            }`}
                          >
                            {isVi ? 'Tùy chỉnh' : 'Custom'}
                          </button>
                        </div>
                        {/* Custom input inline in bottom sheet */}
                        <div className="mt-2 flex items-center gap-1.5">
                          <input
                            key={filters.nights}
                            type="number"
                            inputMode="numeric"
                            min={minNights}
                            max={MAX_NIGHTS}
                            defaultValue={filters.nights}
                            aria-label={isVi ? 'Số đêm tùy chỉnh' : 'Custom nights'}
                            placeholder={isVi ? `Tối thiểu ${minNights}` : `Min ${minNights}`}
                            onBlur={(e) => {
                              const v = clampStayNights(
                                Number(e.target.value) || minNights,
                                minNights
                              );
                              if (v !== filters.nights) pushFilters({ nights: v });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            className="h-9 w-24 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-2.5 text-xs font-semibold tabular-nums text-[#17221E] outline-none"
                          />
                          <span className="text-[11px] text-[#53635D]">
                            {isVi ? 'đêm tùy chỉnh' : 'custom nights'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Phong cách: accordion row */}
                <div className="border-t border-[#E5DFD3] pt-4">
                  <button
                    type="button"
                    onClick={() => setMobileSheetSection((s) => (s === 'style' ? 'none' : 'style'))}
                    aria-expanded={mobileSheetSection === 'style'}
                    className="flex w-full items-center justify-between gap-3"
                  >
                    <span className="text-sm font-semibold text-[#17221E]">
                      {isVi ? 'Phong cách' : 'Travel style'}
                    </span>
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#17221E]">
                      <span className="truncate">
                        {filters.lifestyle === 'all'
                          ? isVi
                            ? 'Mọi phong cách'
                            : 'Any style'
                          : (() => {
                              const l = lifestyles.find((x) => x.slug === filters.lifestyle);
                              return l ? (isVi ? l.nameVi : l.nameEn) : '';
                            })()}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#53635D] transition ${
                          mobileSheetSection === 'style' ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </button>
                  {mobileSheetSection === 'style' && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => pushFilters({ lifestyle: 'all' })}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                          filters.lifestyle === 'all'
                            ? 'bg-[#164E3F] text-white'
                            : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                        }`}
                      >
                        {isVi ? 'Mọi phong cách' : 'Any style'}
                      </button>
                      {lifestyles.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => pushFilters({ lifestyle: l.slug })}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                            filters.lifestyle === l.slug
                              ? 'bg-[#164E3F] text-white'
                              : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                          }`}
                        >
                          {isVi ? l.nameVi : l.nameEn}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Tiện nghi & Wi-Fi: accordion row */}
                <div className="border-t border-[#E5DFD3] pt-4">
                  <button
                    type="button"
                    onClick={() => setMobileSheetSection((s) => (s === 'amenities' ? 'none' : 'amenities'))}
                    aria-expanded={mobileSheetSection === 'amenities'}
                    className="flex w-full items-center justify-between gap-3"
                  >
                    <span className="text-sm font-semibold text-[#17221E]">
                      {isVi ? 'Tiện nghi & Wi-Fi' : 'Home & Internet'}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#53635D] transition ${
                        mobileSheetSection === 'amenities' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {mobileSheetSection === 'amenities' && (
                    <div className="mt-3 space-y-2">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-[#53635D]">
                          {isVi ? 'Tiện nghi sinh hoạt' : 'Home & Living'}
                        </label>
                        {[
                          { key: 'kitchen', val: filters.kitchen, label: isVi ? 'Bếp riêng đầy đủ' : 'Full kitchen' },
                          { key: 'laundry', val: filters.laundry, label: isVi ? 'Máy giặt trong phòng' : 'In-unit washer' },
                          { key: 'pet', val: filters.pet, label: isVi ? 'Cho phép thú cưng' : 'Pet friendly' },
                        ].map((item) => (
                          <label key={item.key} className="flex cursor-pointer items-center gap-2 text-sm text-[#17221E]">
                            <input
                              type="checkbox"
                              checked={item.val}
                              onChange={(e) => pushFilters({ [item.key]: e.target.checked })}
                              className="h-4 w-4 rounded accent-[#164E3F]"
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>

                      <div className="space-y-2 border-t border-[#E5DFD3] pt-3">
                        <div className="text-xs font-semibold text-[#53635D]">
                          {isVi ? 'Làm việc từ xa (tùy chọn)' : 'Workspace & Internet (Optional)'}
                        </div>
                        <select
                          value={filters.minWifi}
                          onChange={(e) => pushFilters({ minWifi: e.target.value })}
                          className="mb-1.5 w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-xs font-medium text-[#17221E] outline-none"
                        >
                          <option value="">{isVi ? 'Wi-Fi: Mọi tốc độ' : 'Wi-Fi: Any speed'}</option>
                          <option value="50">50+ Mbps</option>
                          <option value="150">150+ Mbps</option>
                          <option value="300">300+ Mbps</option>
                        </select>
                        {[
                          { key: 'workspace', val: filters.workspace, label: isVi ? 'Bàn làm việc riêng' : 'Dedicated desk' },
                          { key: 'chair', val: filters.chair, label: isVi ? 'Ghế công thái học' : 'Ergonomic chair' },
                          { key: 'monitor', val: filters.monitor, label: isVi ? 'Màn hình ngoài' : 'External monitor' },
                          { key: 'wifiVerified', val: filters.wifiVerified, label: isVi ? 'Wi-Fi đã kiểm định' : 'Wi-Fi Verified' },
                          { key: 'workReady', val: filters.workReady, label: isVi ? 'Chuẩn Work-Ready' : 'Work-Ready' },
                        ].map((item) => (
                          <label key={item.key} className="flex cursor-pointer items-center gap-2 text-sm text-[#17221E]">
                            <input
                              type="checkbox"
                              checked={item.val}
                              onChange={(e) => pushFilters({ [item.key]: e.target.checked })}
                              className="h-4 w-4 rounded accent-[#164E3F]"
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer: clear all + search */}
              <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] px-5 py-4">
                <button
                  type="button"
                  onClick={() => {
                    pushFilters({
                      destination: 'all',
                      lifestyle: 'all',
                      checkIn: addDaysIso(getTodayIsoVietnam(), 7),
                      nights: tierOptions[0] || 30,
                      minWifi: '',
                      wifiVerified: false,
                      workReady: false,
                      workspace: false,
                      chair: false,
                      monitor: false,
                      booth: false,
                      kitchen: false,
                      laundry: false,
                      pet: false,
                      sort: 'featured',
                    });
                    setShowMobileFilters(false);
                  }}
                  className="text-sm font-semibold text-[#17221E] underline underline-offset-2"
                >
                  {isVi ? 'Xóa tất cả' : 'Clear all'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileFilters(false);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#164E3F] px-6 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-[#0F392E]"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-lg">
                    🔍
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#17221E]">
                      {isVi ? 'Tìm kiếm' : 'Search'}
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Results Grid */}
      <div className="grid gap-4 lg:grid-cols-[260px_1fr] lg:items-start">
        {/* Desktop Sidebar Filters */}
        <aside
          className={`lg:block ${showMobileFilters ? 'block' : 'hidden'} space-y-6 rounded-2xl border border-[#E5DFD3] bg-white p-5`}
        >
          <div className="flex items-center justify-between border-b border-[#E5DFD3] pb-3">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#17221E]">
              <SlidersHorizontal className="h-4 w-4 text-[#164E3F]" />
              {isVi ? 'Bộ lọc chỗ ở' : 'Filters'}
            </span>
            <Link href="/stays" className="text-xs font-medium text-[#C25E28] hover:underline">
              {isVi ? 'Xóa bộ lọc' : 'Reset filters'}
            </Link>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Thành phố' : 'Destination'}
            </label>
            <select
              value={filters.destination}
              onChange={(e) => pushFilters({ destination: e.target.value })}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-sm font-medium text-[#17221E] outline-none"
            >
              <option value="all">{isVi ? 'Tất cả thành phố' : 'All cities'}</option>
              {destinations.map((d) => (
                <option key={d.id} value={d.slug}>
                  {isVi ? d.nameVi : d.nameEn}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Thời gian lưu trú' : 'Length of stay'}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {tierOptions.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => pushFilters({ nights: n })}
                  className={`rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                    filters.nights === n
                      ? 'bg-[#164E3F] text-white'
                      : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                  }`}
                >
                  {n === 30
                    ? isVi
                      ? '1 tháng'
                      : '1 month'
                    : `${n / 7} ${isVi ? 'tuần' : n === 7 ? 'week' : 'weeks'}`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                key={filters.nights}
                type="number"
                inputMode="numeric"
                min={minNights}
                max={MAX_NIGHTS}
                defaultValue={filters.nights}
                aria-label={isVi ? 'Số đêm tùy chỉnh' : 'Custom nights'}
                placeholder={isVi ? `Tối thiểu ${minNights}` : `Min ${minNights}`}
                onBlur={(e) => {
                  const v = clampStayNights(
                    Number(e.target.value) || minNights,
                    minNights
                  );
                  if (v !== filters.nights) pushFilters({ nights: v });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                className="h-9 w-24 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-2.5 text-xs font-semibold tabular-nums text-[#17221E] outline-none"
              />
              <span className="text-[11px] text-[#53635D]">
                {isVi ? 'đêm tùy chỉnh' : 'custom nights'}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Ngày nhận phòng' : 'Check-in date'}
            </label>
            <input
              type="date"
              min={getTodayIsoVietnam()}
              value={filters.checkIn}
              onChange={(e) => pushFilters({ checkIn: e.target.value })}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-sm font-medium text-[#17221E] outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Phong cách trải nghiệm' : 'Travel style'}
            </label>
            <select
              value={filters.lifestyle}
              onChange={(e) => pushFilters({ lifestyle: e.target.value })}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-sm font-medium text-[#17221E] outline-none"
            >
              <option value="all">{isVi ? 'Tất cả phong cách' : 'All styles'}</option>
              {lifestyles.map((l) => (
                <option key={l.id} value={l.slug}>
                  {isVi ? l.nameVi : l.nameEn}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 border-t border-[#E5DFD3] pt-3">
            <div className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Tiện nghi sinh hoạt' : 'Home & Living'}
            </div>
            {[
              { key: 'kitchen', val: filters.kitchen, label: isVi ? 'Bếp riêng đầy đủ' : 'Full kitchen' },
              { key: 'laundry', val: filters.laundry, label: isVi ? 'Máy giặt trong phòng' : 'In-unit washer' },
              { key: 'pet', val: filters.pet, label: isVi ? 'Cho phép thú cưng' : 'Pet friendly' },
            ].map((item) => (
              <label key={item.key} className="flex cursor-pointer items-center gap-2 text-sm text-[#17221E]">
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => pushFilters({ [item.key]: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#164E3F]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="space-y-2 border-t border-[#E5DFD3] pt-3">
            <div className="text-xs font-semibold text-[#53635D]">
              {isVi ? 'Làm việc từ xa (tùy chọn)' : 'Workspace & Internet (Optional)'}
            </div>
            <select
              value={filters.minWifi}
              onChange={(e) => pushFilters({ minWifi: e.target.value })}
              className="mb-1.5 w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-xs font-medium text-[#17221E] outline-none"
            >
              <option value="">{isVi ? 'Wi-Fi: Mọi tốc độ' : 'Wi-Fi: Any speed'}</option>
              <option value="50">50+ Mbps</option>
              <option value="150">150+ Mbps</option>
              <option value="300">300+ Mbps</option>
            </select>
            {[
              { key: 'workspace', val: filters.workspace, label: isVi ? 'Bàn làm việc riêng' : 'Dedicated desk' },
              { key: 'chair', val: filters.chair, label: isVi ? 'Ghế công thái học' : 'Ergonomic chair' },
              { key: 'monitor', val: filters.monitor, label: isVi ? 'Màn hình ngoài' : 'External monitor' },
              { key: 'wifiVerified', val: filters.wifiVerified, label: isVi ? 'Wi-Fi đã kiểm định' : 'Wi-Fi Verified' },
              { key: 'workReady', val: filters.workReady, label: isVi ? 'Chuẩn Work-Ready' : 'Work-Ready' },
            ].map((item) => (
              <label key={item.key} className="flex cursor-pointer items-center gap-2 text-sm text-[#17221E]">
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => pushFilters({ [item.key]: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#164E3F]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </aside>

        {/* Mobile Grid: 2 columns, 2.2 cards carousel, 4:3 ratio, badge, 7/30 nights */}
        <div className="lg:col-start-2">
          {stays.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E5DFD3] bg-white p-12 text-center">
              <h2 className="text-xl font-semibold text-[#17221E]">
                {isVi
                  ? 'Chưa có chỗ ở khớp hết tiêu chí bạn chọn'
                  : 'No stays match all selected filters'}
              </h2>
              <p className="mt-2 text-sm text-[#53635D]">
                {isVi
                  ? 'Hãy thử bỏ bớt bộ lọc hoặc chọn ngày nhận phòng khác.'
                  : 'Try clearing a filter or selecting a different check-in date.'}
              </p>
              <Link
                href="/stays"
                className="mt-5 inline-block rounded-xl bg-[#164E3F] px-5 py-2.5 text-sm font-semibold text-white"
              >
                {isVi ? 'Xem tất cả chỗ ở' : 'Show all stays'}
              </Link>
            </div>
          ) : (
            <PaginatedStayGrid
              stays={stays}
              savedIds={savedIds}
              isAuthenticated={isAuthenticated}
              // Mobile: 2 columns, 10px gap, 4:3 ratio (StayCard handles 4:3)
              gapClass="gap-2.5 lg:gap-6"
              colsClass="grid-cols-2 lg:grid-cols-3"
              perPage={9}
            />
          )}
        </div>
      </div>
    </div>
  );
}
