'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Calendar, ChevronDown, Clock, Compass, MapPin, Search, X } from 'lucide-react';
import { destEmoji } from '@/lib/dest-emoji';
import {
  HOME_SEARCH_DEFAULT_NIGHTS,
  MAX_NIGHTS,
  STAY_PACKAGE_TIERS,
  clampStayNights,
} from '@/lib/business-rules';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import type { DestinationSummary, LifestyleItem } from '@/modules/catalog';
import { usePreferences } from './PreferencesProvider';

export function HomeSearchBar({
  destinations,
  lifestyles = [],
}: {
  destinations: DestinationSummary[];
  lifestyles?: LifestyleItem[];
}) {
  const router = useRouter();
  const { locale, platformConfig } = usePreferences();
  const isVi = locale === 'vi';
  const minNights = platformConfig.defaultMinNights;

  const defaultCheckIn = addDaysIso(getTodayIsoVietnam(), 7);
  const [destination, setDestination] = useState('all');
  const [checkIn, setCheckIn] = useState(defaultCheckIn);
  const [nights, setNights] = useState(String(HOME_SEARCH_DEFAULT_NIGHTS));
  const [customNights, setCustomNights] = useState(() => String(minNights));
  const [lifestyle, setLifestyle] = useState('all');
  // Mobile: the capsule opens a modal sheet (Airbnb pattern); desktop keeps
  // the inline segmented form.
  const [modalOpen, setModalOpen] = useState(false);
  const [destQuery, setDestQuery] = useState('');
  const [sheetSection, setSheetSection] = useState<'none' | 'dates' | 'style'>('none');

  // Lock page scroll while the search sheet is open; Esc closes it.
  useEffect(() => {
    if (!modalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setModalOpen(false);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [modalOpen]);

  // Quick picks come from shared Business Rules, filtered by the platform minimum.
  const tierOptions = STAY_PACKAGE_TIERS.filter((n) => n >= minNights);
  const showCustomInput = nights === 'custom' || tierOptions.length === 0;
  const selectValue =
    tierOptions.length === 0 || nights === 'custom'
      ? 'custom'
      : tierOptions.some((t) => t === Number(nights))
        ? nights
        : String(tierOptions[0]);

  function runSearch() {
    const params = new URLSearchParams();
    if (destination !== 'all') params.set('destination', destination);
    if (lifestyle !== 'all') params.set('lifestyle', lifestyle);
    const rawNights =
      selectValue === 'custom' ? Number(customNights) : Number(selectValue);
    params.set('nights', String(clampStayNights(rawNights || minNights, minNights)));
    if (checkIn) params.set('checkIn', checkIn);
    router.push(`/stays?${params.toString()}`);
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    runSearch();
  }

  function resetAll() {
    setDestination('all');
    setCheckIn(defaultCheckIn);
    setNights('14');
    setCustomNights(String(minNights));
    setLifestyle('all');
    setDestQuery('');
  }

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
    <>
    <form onSubmit={handleSearch} className="w-full">
      {/* Collapsed search capsule (Airbnb mobile pattern): opens the modal sheet */}
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-full border border-[#E5DFD3] bg-white px-5 py-3.5 text-sm font-medium text-[#53635D] shadow-xl transition hover:text-[#17221E] lg:hidden"
      >
        <Search className="h-4 w-4 text-[#17221E]" />
        {isVi ? 'Bắt đầu tìm kiếm' : 'Start searching'}
      </button>

      {/* Inline segmented form: desktop only (mobile uses the modal sheet) */}
      <div className="relative hidden flex-col gap-2 rounded-2xl border border-[#E5DFD3] bg-white p-2 shadow-xl lg:max-w-5xl lg:flex lg:flex-row lg:items-center lg:gap-1 lg:rounded-full lg:p-1.5">
        <div className="grid flex-1 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex cursor-pointer flex-col justify-center border-b border-[#E5DFD3] px-4 py-2.5 transition hover:bg-[#FAF8F3] sm:rounded-tl-xl sm:border-r lg:rounded-full lg:border-b-0 lg:px-5">
          <span className="mb-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#164E3F]" />
            {isVi ? 'Điểm đến' : 'Destination'}
          </span>
          <select
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            className="w-full cursor-pointer truncate bg-transparent text-sm font-semibold text-[#17221E] outline-none"
          >
            <option value="all">{isVi ? 'Khắp Việt Nam' : 'Anywhere in Vietnam'}</option>
            {destinations.map((d) => (
              <option key={d.id} value={d.slug}>
                {isVi ? d.nameVi : d.nameEn}
              </option>
            ))}
          </select>
        </label>

        <label className="flex cursor-pointer flex-col justify-center border-b border-[#E5DFD3] px-4 py-2.5 transition hover:bg-[#FAF8F3] sm:rounded-tr-xl lg:rounded-full lg:border-b-0 lg:border-r lg:px-5">
          <span className="mb-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#164E3F]" />
            {isVi ? 'Nhận phòng' : 'Check-in'}
          </span>
          <input
            type="date"
            value={checkIn}
            min={getTodayIsoVietnam()}
            onChange={(e) => setCheckIn(e.target.value)}
            className="w-full cursor-pointer bg-transparent text-sm font-semibold text-[#17221E] outline-none"
          />
        </label>

        <label className="flex cursor-pointer flex-col justify-center border-b border-[#E5DFD3] px-4 py-2.5 transition hover:bg-[#FAF8F3] sm:rounded-bl-xl sm:border-b-0 sm:border-r lg:rounded-full lg:px-5">
          <span className="mb-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#164E3F]" />
            {isVi ? 'Thời gian lưu trú' : 'Stay length'}
          </span>
          {tierOptions.length > 0 && (
            <select
              value={selectValue}
              onChange={(e) => setNights(e.target.value)}
              className="w-full cursor-pointer truncate bg-transparent text-sm font-semibold text-[#17221E] outline-none"
            >
              {tierOptions.map((n) => (
                <option key={n} value={String(n)}>
                  {n === 30
                    ? isVi
                      ? '1 tháng (30 đêm)'
                      : '1 month (30 nights)'
                    : isVi
                      ? `${n / 7} tuần (${n} đêm)`
                      : `${n / 7} ${n === 7 ? 'week' : 'weeks'} (${n} nights)`}
                </option>
              ))}
              <option value="custom">
                {isVi ? 'Tùy chỉnh (đêm)' : 'Custom (nights)'}
              </option>
            </select>
          )}
          {showCustomInput && (
            <input
              type="number"
              inputMode="numeric"
              min={minNights}
              max={MAX_NIGHTS}
              value={customNights}
              onChange={(e) => setCustomNights(e.target.value)}
              placeholder={isVi ? `Tối thiểu ${minNights} đêm` : `Min ${minNights} nights`}
              className="w-full bg-transparent text-sm font-semibold text-[#17221E] outline-none placeholder:font-normal placeholder:text-[#8A9691]"
              aria-label={isVi ? 'Số đêm tùy chỉnh' : 'Custom nights'}
            />
          )}
        </label>

        <label className="flex cursor-pointer flex-col justify-center px-4 py-2.5 transition hover:bg-[#FAF8F3] sm:rounded-br-xl lg:rounded-full lg:px-5">
          <span className="mb-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
            <Compass className="h-3.5 w-3.5 shrink-0 text-[#164E3F]" />
            {isVi ? 'Phong cách' : 'Travel style'}
          </span>
          <select
            value={lifestyle}
            onChange={(e) => setLifestyle(e.target.value)}
            className="w-full cursor-pointer truncate bg-transparent text-sm font-semibold text-[#17221E] outline-none"
          >
            <option value="all">{isVi ? 'Mọi phong cách' : 'Any experience'}</option>
            {lifestyles.map((l) => (
              <option key={l.id} value={l.slug}>
                {isVi ? l.nameVi : l.nameEn}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button
        type="submit"
        className="flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#164E3F] px-7 py-3.5 text-sm font-semibold text-white shadow-md transition hover:bg-[#0F392E] lg:rounded-full"
      >
        <Search className="h-4 w-4" />
        {isVi ? 'Tìm chỗ ở' : 'Search stays'}
      </button>
      </div>
    </form>

    {/* Search modal sheet (Airbnb mobile pattern): destination suggestions,
        expandable date/style rows, clear-all + search footer. */}
    {modalOpen && (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-label={isVi ? 'Tìm kiếm chỗ ở' : 'Search stays'}
      >
        <button
          type="button"
          aria-label={isVi ? 'Đóng tìm kiếm' : 'Close search'}
          onClick={() => setModalOpen(false)}
          className="absolute inset-0 bg-black/50"
        />
        <div className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-lg sm:rounded-3xl">
          <div className="flex items-center justify-between border-b border-[#E5DFD3] px-5 py-3">
            <span className="text-sm font-semibold text-[#53635D]">
              {isVi ? 'Tìm kiếm chỗ ở' : 'Search stays'}
            </span>
            <button
              type="button"
              aria-label={isVi ? 'Đóng' : 'Close'}
              onClick={() => setModalOpen(false)}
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
                <Search className="h-4 w-4 shrink-0 text-[#53635D]" />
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

              {/* No suggested list on open: results (plus a quick "search
                  everywhere" row) appear only while typing. Reset a picked
                  destination any time with the footer's "Xóa tất cả". */}
              {query && (
                <div className="mt-4 space-y-1">
                  <button
                    type="button"
                    onClick={() => setDestination('all')}
                    className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-[#FAF8F3] ${
                      destination === 'all' ? 'bg-[#FAF8F3]' : ''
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
                      onClick={() => setDestination(d.slug)}
                      className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-[#FAF8F3] ${
                        destination === d.slug ? 'bg-[#FAF8F3]' : ''
                      }`}
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F1EC] text-lg">
                        {destEmoji(d.slug)}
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
                onClick={() => setSheetSection((s) => (s === 'dates' ? 'none' : 'dates'))}
                aria-expanded={sheetSection === 'dates'}
                className="flex w-full items-center justify-between gap-3"
              >
                <span className="text-sm font-semibold text-[#17221E]">
                  {isVi ? 'Thời gian' : 'Dates'}
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#17221E]">
                  <span className="truncate">
                    {checkIn} · {nights === 'custom' ? customNights : nights}{' '}
                    {isVi ? 'đêm' : 'nights'}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#53635D] transition ${
                      sheetSection === 'dates' ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>
              {sheetSection === 'dates' && (
                <div className="mt-3 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#53635D]">
                      {isVi ? 'Nhận phòng' : 'Check-in'}
                    </span>
                    <input
                      type="date"
                      value={checkIn}
                      min={getTodayIsoVietnam()}
                      onChange={(e) => setCheckIn(e.target.value)}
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
                          onClick={() => setNights(String(n))}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                            selectValue === String(n)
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
                        onClick={() => setNights('custom')}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                          selectValue === 'custom'
                            ? 'bg-[#164E3F] text-white'
                            : 'border border-[#E5DFD3] bg-[#FAF8F3] text-[#17221E] hover:bg-[#E7F1EC]'
                        }`}
                      >
                        {isVi ? 'Tùy chỉnh' : 'Custom'}
                      </button>
                    </div>
                    {selectValue === 'custom' && (
                      <input
                        type="number"
                        inputMode="numeric"
                        min={minNights}
                        max={MAX_NIGHTS}
                        value={customNights}
                        onChange={(e) => setCustomNights(e.target.value)}
                        placeholder={
                          isVi ? `Tối thiểu ${minNights} đêm` : `Min ${minNights} nights`
                        }
                        className="mt-2 w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3.5 py-2.5 text-base font-semibold text-[#17221E] outline-none"
                        aria-label={isVi ? 'Số đêm tùy chỉnh' : 'Custom nights'}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Phong cách: accordion row */}
            <div className="border-t border-[#E5DFD3] pt-4">
              <button
                type="button"
                onClick={() => setSheetSection((s) => (s === 'style' ? 'none' : 'style'))}
                aria-expanded={sheetSection === 'style'}
                className="flex w-full items-center justify-between gap-3"
              >
                <span className="text-sm font-semibold text-[#17221E]">
                  {isVi ? 'Phong cách' : 'Travel style'}
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#17221E]">
                  <span className="truncate">
                    {lifestyle === 'all'
                      ? isVi
                        ? 'Mọi phong cách'
                        : 'Any style'
                      : (() => {
                          const l = lifestyles.find((x) => x.slug === lifestyle);
                          return l ? (isVi ? l.nameVi : l.nameEn) : '';
                        })()}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#53635D] transition ${
                      sheetSection === 'style' ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>
              {sheetSection === 'style' && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLifestyle('all')}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                      lifestyle === 'all'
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
                      onClick={() => setLifestyle(l.slug)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                        lifestyle === l.slug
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
          </div>

          {/* Footer: clear all + search */}
          <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] px-5 py-4">
            <button
              type="button"
              onClick={resetAll}
              className="text-sm font-semibold text-[#17221E] underline underline-offset-2"
            >
              {isVi ? 'Xóa tất cả' : 'Clear all'}
            </button>
            <button
              type="button"
              onClick={() => {
                runSearch();
                setModalOpen(false);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#164E3F] px-6 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-[#0F392E]"
            >
              <Search className="h-4 w-4" />
              {isVi ? 'Tìm kiếm' : 'Search'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
