'use client';

import { ChevronDown, Minus, Plus } from 'lucide-react';
import type { BookingSelectionController } from './useBookingSelection';
import { MAX_INFANTS, MAX_PETS, PARTY_ROW_LABELS, partyGuestsCount } from '@/lib/party';

/**
 * Airbnb's "Who's coming", in two pieces so the trigger can sit inside the
 * selection grid while the panel opens full width below it — a floating panel
 * would be clipped by the phone sheet's scroll area.
 *
 * The rules live in `@/lib/party`, not here: adults and children occupy beds
 * (and are what the room maximum counts), infants never do, and the pets row is
 * only offered where the stay allows pets.
 */

const FIELD_LABEL = 'block text-[10px] font-semibold uppercase tracking-wider text-[#53635D]';

function Stepper({
  value,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
  atMin,
  atMax,
}: {
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
  atMin: boolean;
  atMax: boolean;
}) {
  const btn =
    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-35';
  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={onDecrement}
        disabled={atMin}
        aria-label={decrementLabel}
        className={`${btn} border-[#9AA39E] text-[#17221E] hover:border-[#164E3F] disabled:hover:border-[#9AA39E]`}
      >
        <Minus className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span className="w-5 text-center text-[13px] font-semibold tabular-nums text-[#17221E]">
        {value}
      </span>
      <button
        type="button"
        onClick={onIncrement}
        disabled={atMax}
        aria-label={incrementLabel}
        className={`${btn} border-[#9AA39E] text-[#17221E] hover:border-[#164E3F] disabled:hover:border-[#9AA39E]`}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

/** The cell inside the selection grid: label + who is coming + chevron. */
export function PartySummary({
  ctl,
  summary,
  open,
  onToggle,
  dense = false,
}: {
  ctl: BookingSelectionController;
  summary: string;
  open: boolean;
  onToggle: () => void;
  dense?: boolean;
}) {
  const { isVi } = ctl;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="party-panel"
      className={`block w-full text-left ${dense ? 'px-3 py-2' : 'px-3.5 py-2.5'}`}
    >
      <span className={FIELD_LABEL}>{isVi ? 'Số khách' : 'Guests'}</span>
      {/* The caret belongs on the value row, not beside the label: that is the
          height a native <select> draws its arrow at, so this cell's arrow lines
          up with the one in "Kỳ lưu trú" next to it instead of floating a row
          higher. Same 14px hairline chevron the rest of the widget uses. */}
      <span className="mt-0.5 flex items-center justify-between gap-2">
        <span
          className={`min-w-0 truncate font-semibold text-[#17221E] ${
            dense ? 'text-[12px]' : 'text-[13px]'
          }`}
        >
          {summary}
        </span>
        <ChevronDown
          aria-hidden
          strokeWidth={1.75}
          className={`h-3.5 w-3.5 shrink-0 text-[#53635D] transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </span>
    </button>
  );
}

type RowKey = keyof typeof PARTY_ROW_LABELS;

/** The four counters. Rendered only while the summary cell is open. */
export function PartyRows({ ctl }: { ctl: BookingSelectionController }) {
  const { isVi } = ctl;
  const adults = ctl.adultsCount;
  const children = ctl.childrenCount;
  const infants = ctl.infantsCount;
  const pets = ctl.petsCount;
  const beds = partyGuestsCount({
    adultsCount: adults,
    childrenCount: children,
    infantsCount: infants,
    petsCount: pets,
  });
  const roomFull = beds >= ctl.maxGuests;

  const rows: Array<{
    key: RowKey;
    value: number;
    atMin: boolean;
    atMax: boolean;
    onDecrement: () => void;
    onIncrement: () => void;
  }> = [
    {
      key: 'adults',
      value: adults,
      atMin: adults <= 1,
      atMax: roomFull,
      onDecrement: () => ctl.setAdultsCount(adults - 1),
      onIncrement: () => ctl.setAdultsCount(adults + 1),
    },
    {
      key: 'children',
      value: children,
      atMin: children <= 0,
      atMax: roomFull,
      onDecrement: () => ctl.setChildrenCount(children - 1),
      onIncrement: () => ctl.setChildrenCount(children + 1),
    },
    // Infants never count toward the room maximum — only toward their own cap.
    {
      key: 'infants',
      value: infants,
      atMin: infants <= 0,
      atMax: infants >= MAX_INFANTS,
      onDecrement: () => ctl.setInfantsCount(infants - 1),
      onIncrement: () => ctl.setInfantsCount(infants + 1),
    },
  ];
  if (ctl.petsAllowed) {
    rows.push({
      key: 'pets',
      value: pets,
      atMin: pets <= 0,
      atMax: pets >= MAX_PETS,
      onDecrement: () => ctl.setPetsCount(pets - 1),
      onIncrement: () => ctl.setPetsCount(pets + 1),
    });
  }

  return (
    <div
      id="party-panel"
      role="group"
      aria-label={isVi ? 'Ai đi cùng bạn' : "Who's coming"}
      className="space-y-3 rounded-xl border border-[#D4CEC2] bg-white px-3.5 py-3"
    >
      {rows.map((row) => {
        const label = PARTY_ROW_LABELS[row.key];
        const hint = isVi ? label.viHint : label.enHint;
        const name = isVi ? label.vi : label.en;
        return (
          <div key={row.key} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#17221E]">{name}</p>
              {hint && <p className="text-[11px] text-[#53635D]">{hint}</p>}
            </div>
            <Stepper
              value={row.value}
              atMin={row.atMin}
              atMax={row.atMax}
              onDecrement={row.onDecrement}
              onIncrement={row.onIncrement}
              decrementLabel={isVi ? `Bớt ${name.toLowerCase()}` : `Fewer ${name.toLowerCase()}`}
              incrementLabel={isVi ? `Thêm ${name.toLowerCase()}` : `More ${name.toLowerCase()}`}
            />
          </div>
        );
      })}

      {roomFull && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? `Phòng này nhận tối đa ${ctl.maxGuests} khách.`
            : `This room sleeps up to ${ctl.maxGuests}.`}
        </p>
      )}
    </div>
  );
}
