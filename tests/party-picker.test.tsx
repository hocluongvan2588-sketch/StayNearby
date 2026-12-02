// @vitest-environment jsdom
/**
 * "Who's coming" in the booking widget and at checkout.
 *
 * Pinned here, because the money and the beds depend on it:
 *  - the collapsed field says the capacity number the listing advertises, plus
 *    only what changes what the host prepares (infants, pets);
 *  - children count toward the room maximum, infants never do;
 *  - the pets row exists only where the stay allows pets;
 *  - at the room maximum the stepper stops and says why, instead of letting a
 *    guest declare a party the host cannot sleep.
 */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PartyRows, PartySummary } from '@/components/booking/PartyPicker';
import type { BookingSelectionController } from '@/components/booking/useBookingSelection';
import { formatPartyShort, type PartyComposition } from '@/lib/party';

const TWO_ADULTS: PartyComposition = {
  adultsCount: 2,
  childrenCount: 0,
  infantsCount: 0,
  petsCount: 0,
};

function Harness({
  maxGuests = 3,
  petsAllowed = true,
  isVi = true,
  initial = TWO_ADULTS,
  startOpen = true,
}: {
  maxGuests?: number;
  petsAllowed?: boolean;
  isVi?: boolean;
  initial?: PartyComposition;
  startOpen?: boolean;
} = {}) {
  const [party, setParty] = useState<PartyComposition>(initial);
  const [open, setOpen] = useState(startOpen);
  const ctl = {
    isVi,
    locale: isVi ? 'vi' : 'en',
    maxGuests,
    petsAllowed,
    ...party,
    setAdultsCount: (value: number) => setParty((p) => ({ ...p, adultsCount: value })),
    setChildrenCount: (value: number) => setParty((p) => ({ ...p, childrenCount: value })),
    setInfantsCount: (value: number) => setParty((p) => ({ ...p, infantsCount: value })),
    setPetsCount: (value: number) => setParty((p) => ({ ...p, petsCount: value })),
  } as unknown as BookingSelectionController;

  return (
    <div>
      <PartySummary
        ctl={ctl}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        summary={formatPartyShort(party, isVi ? 'vi' : 'en')}
      />
      {open && <PartyRows ctl={ctl} />}
    </div>
  );
}

const summary = () => screen.getByRole('button', { name: /Số khách|Guests/ });
const more = (row: string) => screen.getByRole('button', { name: new RegExp(`Thêm ${row}`, 'i') });
const fewer = (row: string) => screen.getByRole('button', { name: new RegExp(`Bớt ${row}`, 'i') });

afterEach(cleanup);

describe("who's coming panel", () => {
  it('opens from the guests field and lists the four rows', () => {
    render(<Harness />);
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('2 khách')).toBeTruthy();
    expect(screen.getByText('Người lớn')).toBeTruthy();
    expect(screen.getByText('13 tuổi trở lên')).toBeTruthy();
    expect(screen.getByText('Trẻ em')).toBeTruthy();
    expect(screen.getByText('2 – 12 tuổi')).toBeTruthy();
    expect(screen.getByText('Em bé')).toBeTruthy();
    expect(screen.getByText('Dưới 2 tuổi')).toBeTruthy();
    expect(screen.getByText('Thú cưng')).toBeTruthy();
  });

  it('closes again, and says so to a screen reader', () => {
    render(<Harness startOpen={false} />);
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Người lớn')).toBeNull();
    fireEvent.click(summary());
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Người lớn')).toBeTruthy();
  });

  it('carries a caret, because the field opens a panel', () => {
    render(<Harness startOpen={false} />);
    const caret = () => summary().querySelector('svg');
    // The old guests <select> had a native arrow; the button that replaced it
    // must keep that affordance, and flip it while the panel is open.
    expect(caret()).toBeTruthy();
    expect(caret()!.getAttribute('aria-hidden')).toBe('true');
    expect(caret()!.getAttribute('class')).not.toContain('rotate-180');
    fireEvent.click(summary());
    expect(caret()!.getAttribute('class')).toContain('rotate-180');
    fireEvent.click(summary());
    expect(caret()!.getAttribute('class')).not.toContain('rotate-180');
  });

  it('keeps the caret level with the value, like the select next to it', () => {
    render(<Harness startOpen={false} />);
    const caret = summary().querySelector('svg')!;
    const row = caret.parentElement!;
    // A native <select> draws its arrow beside its own text, not beside the
    // field label. The guests cell must sit at the same height as the
    // "Kỳ lưu trú" arrow beside it, so the caret shares the value's row.
    expect(row.textContent).toContain('2 khách');
    expect(row.textContent).not.toContain('Số khách');
    expect(row.className).toContain('items-center');
    expect(caret.className.baseVal).toContain('h-3.5');
  });

  it('counts a child toward the guests, an infant not', () => {
    render(<Harness />);
    fireEvent.click(more('trẻ em'));
    expect(screen.getByText('3 khách')).toBeTruthy();

    fireEvent.click(more('em bé'));
    // The infant rides along: the capacity number does not move.
    expect(screen.getByText('3 khách · 1 em bé')).toBeTruthy();

    fireEvent.click(fewer('trẻ em'));
    expect(screen.getByText('2 khách · 1 em bé')).toBeTruthy();
  });

  it('stops at the room maximum and says why', () => {
    render(<Harness maxGuests={3} />);
    fireEvent.click(more('trẻ em')); // 2 adults + 1 child = 3 beds
    expect((more('trẻ em') as HTMLButtonElement).disabled).toBe(true);
    expect((more('người lớn') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Phòng này nhận tối đa 3 khách.')).toBeTruthy();
    // Infants are not beds, so their stepper keeps working.
    expect((more('em bé') as HTMLButtonElement).disabled).toBe(false);
  });

  it('never lets the last adult leave', () => {
    render(<Harness initial={{ ...TWO_ADULTS, adultsCount: 1 }} />);
    expect((fewer('người lớn') as HTMLButtonElement).disabled).toBe(true);
    expect((fewer('trẻ em') as HTMLButtonElement).disabled).toBe(true);
  });

  it('counts pets, which are not guests', () => {
    render(<Harness petsAllowed />);
    fireEvent.click(more('thú cưng'));
    fireEvent.click(more('thú cưng'));
    expect(screen.getByText('2 khách · 2 thú cưng')).toBeTruthy();
  });

  it('hides the pets row where the stay does not allow pets', () => {
    render(<Harness petsAllowed={false} />);
    expect(screen.queryByText('Thú cưng')).toBeNull();
    expect(screen.queryByRole('button', { name: /thú cưng/i })).toBeNull();
  });

  it('speaks English when the guest does', () => {
    render(<Harness isVi={false} />);
    expect(screen.getByText('Adults')).toBeTruthy();
    expect(screen.getByText('Ages 13+')).toBeTruthy();
    expect(screen.getByText('Children')).toBeTruthy();
    expect(screen.getByText('Ages 2 – 12')).toBeTruthy();
    expect(screen.getByText('Infants')).toBeTruthy();
    expect(screen.getByText('Under 2')).toBeTruthy();
    expect(screen.getByText('Pets')).toBeTruthy();
    expect(screen.getByText('2 guests')).toBeTruthy();
    expect(screen.getByRole('group').getAttribute('aria-label')).toBe("Who's coming");
  });
});
