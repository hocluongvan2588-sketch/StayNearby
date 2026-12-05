'use client';

import { useEffect, useRef, useState } from 'react';
import type { AddressCandidate } from '@/lib/geocode';

/**
 * Address autocomplete for the listing editor's location section: the host
 * types an address, picks the right OpenStreetMap suggestion (proxied through
 * /api/host/geocode), and the exact-address field plus the pin coordinates
 * fill themselves — no copy-pasting a Google Maps link. The link field stays
 * for hosts who already have one.
 */
export function AddressAutocomplete({
  locale,
  onPick,
  className,
}: {
  locale: 'vi' | 'en';
  onPick: (candidate: AddressCandidate) => void;
  className?: string;
}) {
  const isVi = locale === 'vi';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState<AddressCandidate[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // Too-short queries never reach the effect body's async path; the panel
    // simply stays closed because showPanel requires four characters.
    if (query.trim().length < 4) return;
    searchTimer.current = setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          const res = await fetch(
            `/api/host/geocode?q=${encodeURIComponent(query.trim())}`
          );
          const json = (await res.json().catch(() => null)) as {
            ok?: boolean;
            candidates?: AddressCandidate[];
            error?: { message?: string };
          } | null;
          if (!res.ok || !json?.ok) {
            setError(
              json?.error?.message ??
                (isVi
                  ? 'Tạm thời không tìm được địa chỉ.'
                  : 'Address search is unavailable right now.')
            );
            setCandidates([]);
          } else {
            setError('');
            setCandidates(json.candidates ?? []);
          }
        } catch {
          setError(
            isVi
              ? 'Tạm thời không tìm được địa chỉ.'
              : 'Address search is unavailable right now.'
          );
          setCandidates([]);
        } finally {
          setLoading(false);
          setOpen(true);
        }
      })();
    }, 400);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [query, isVi]);

  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 150);
  };
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  };

  const showPanel = open && query.trim().length >= 4;

  return (
    <div className={className}>
      <label className="mb-1 block text-[13px] font-semibold text-[#17221E]">
        {isVi ? 'Tìm địa chỉ nhanh (gợi ý tự động)' : 'Quick address search (autocomplete)'}
      </label>
      <input
        type="text"
        data-testid="address-autocomplete"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={cancelClose}
        onBlur={scheduleClose}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        placeholder={
          isVi
            ? 'Gõ địa chỉ, ví dụ: 12 Trần Phú, Đà Lạt…'
            : 'Type an address, e.g. 12 Tran Phu, Da Lat…'
        }
        className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-[14px] text-[#17221E] outline-none focus:border-[#164E3F]"
      />
      {showPanel && (
        <div
          data-testid="address-panel"
          onMouseDown={cancelClose}
          className="mt-1 overflow-hidden rounded-lg border border-[#E5DFD3] bg-white shadow-sm"
        >
          {error ? (
            <p className="px-3 py-2 text-[13px] text-[#B42318]">{error}</p>
          ) : candidates.length > 0 ? (
            <ul role="listbox">
              {candidates.map((c, i) => (
                <li key={`${c.mapsUrl}-${i}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    data-testid="address-option"
                    onClick={() => {
                      onPick(c);
                      setQuery('');
                      setOpen(false);
                      setCandidates([]);
                    }}
                    className="block w-full px-3 py-2 text-left text-[13px] text-[#17221E] hover:bg-[#FAF8F3]"
                  >
                    {c.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : loading ? (
            <p className="px-3 py-2 text-[13px] text-[#53635D]">
              {isVi ? 'Đang tìm…' : 'Searching…'}
            </p>
          ) : (
            <p className="px-3 py-2 text-[13px] text-[#53635D]">
              {isVi ? 'Không tìm thấy kết quả phù hợp.' : 'No matching results.'}
            </p>
          )}
        </div>
      )}
      <p className="mt-1 text-[12px] text-[#53635D]">
        {isVi
          ? 'Chọn gợi ý đúng để tự điền địa chỉ và tọa độ (nguồn OpenStreetMap, không API trả phí). Link Google Maps bên dưới vẫn dùng được nếu bạn đã có.'
          : 'Pick the right suggestion to fill the address and pin automatically (OpenStreetmap, no paid API). The Google Maps field below still works if you already have a link.'}
      </p>
    </div>
  );
}
