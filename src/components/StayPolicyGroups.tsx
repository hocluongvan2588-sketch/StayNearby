'use client';

import { useEffect, useState } from 'react';
import {
  BedDouble,
  Brush,
  CalendarDays,
  Cigarette,
  Clock,
  LogIn,
  LogOut,
  Moon,
  PartyPopper,
  PawPrint,
  ScrollText,
  UserPlus,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import {
  buildPolicyGroups,
  policyGroupHeadings,
  type PolicyGroups,
  type PolicyRow,
  type StayPolicyInput,
} from '@/lib/stay-policy';

/**
 * "Những điều cần biết" — the three policy groups shown on the stay detail page
 * and, from a frozen snapshot, inside My Trips and Booking 360 (P7).
 *
 * Groups reuse the page's existing open-section style (no cards, no fills).
 * A group shows a short summary and opens a modal with the full text whenever
 * the content can be longer than the column (additional rules, utility rates,
 * a large deposit note). Cancellation & payment stays plain prose.
 */

const ICON_CLASS = 'h-[18px] w-[18px] shrink-0 text-[#53635D] stroke-[1.5]';

function PolicyIcon({ rowKey }: { rowKey: string }) {
  switch (rowKey) {
    case 'checkin':
      return <LogIn className={ICON_CLASS} aria-hidden="true" />;
    case 'checkout':
      return <LogOut className={ICON_CLASS} aria-hidden="true" />;
    case 'smoking':
      return <Cigarette className={ICON_CLASS} aria-hidden="true" />;
    case 'parties':
      return <PartyPopper className={ICON_CLASS} aria-hidden="true" />;
    case 'pets':
      return <PawPrint className={ICON_CLASS} aria-hidden="true" />;
    case 'visitors':
      return <Users className={ICON_CLASS} aria-hidden="true" />;
    case 'overnight':
      return <BedDouble className={ICON_CLASS} aria-hidden="true" />;
    case 'quiet':
      return <Moon className={ICON_CLASS} aria-hidden="true" />;
    case 'additional':
      return <ScrollText className={ICON_CLASS} aria-hidden="true" />;
    case 'minNights':
      return <CalendarDays className={ICON_CLASS} aria-hidden="true" />;
    case 'utilities':
      return <Zap className={ICON_CLASS} aria-hidden="true" />;
    case 'deposit':
      return <Wallet className={ICON_CLASS} aria-hidden="true" />;
    case 'cleaning':
      return <Brush className={ICON_CLASS} aria-hidden="true" />;
    case 'extraGuest':
      return <UserPlus className={ICON_CLASS} aria-hidden="true" />;
    default:
      return <Clock className={ICON_CLASS} aria-hidden="true" />;
  }
}

function PolicyRowView({ row, clamp = false }: { row: PolicyRow; clamp?: boolean }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-[3px] flex">
        <PolicyIcon rowKey={row.key} />
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] leading-6 text-[#17221E]">{row.label}</span>
        {row.detail ? (
          <span
            className={`block text-sm leading-6 text-[#53635D] ${
              clamp ? 'line-clamp-2' : 'whitespace-pre-line'
            }`}
          >
            {row.detail}
          </span>
        ) : null}
        {clamp && row.long ? (
          <span className="mt-0.5 block truncate text-sm text-[#53635D]">{row.long}</span>
        ) : null}
        {!clamp && row.long ? (
          <span className="mt-1 block whitespace-pre-line text-sm leading-6 text-[#53635D]">
            {row.long}
          </span>
        ) : null}
      </span>
    </li>
  );
}

function GroupModal({
  title,
  groups,
  group,
  locale,
  onClose,
}: {
  title: string;
  groups: PolicyGroups;
  group: 'rules' | 'conditions' | 'payment';
  locale: Locale;
  onClose: () => void;
}) {
  const isVi = locale === 'vi';
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E5DFD3] pb-3.5">
          <h3 className="text-base font-semibold text-[#17221E] sm:text-lg">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={isVi ? 'Đóng' : 'Close'}
            className="rounded-full p-1.5 text-[#53635D] hover:bg-[#FAF8F3]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {group === 'payment' ? (
          <div className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#53635D]">
            <p className="font-medium text-[#17221E]">{groups.payment.policyLabel}</p>
            {groups.payment.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        ) : (
          <ul className="mt-4 space-y-3.5 text-sm">
            {groups[group].map((row) => (
              <PolicyRowView key={row.key} row={row} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

interface GroupShellProps {
  heading: string;
  rows?: PolicyRow[];
  paragraphs?: string[];
  policyLabel?: string;
  expandable: boolean;
  locale: Locale;
  onOpen: () => void;
}

function GroupColumn({ heading, rows, paragraphs, policyLabel, expandable, locale, onOpen }: GroupShellProps) {
  const isVi = locale === 'vi';
  return (
    <div className="min-w-0">
      <h3 className="text-base font-semibold text-[#17221E]">{heading}</h3>
      {rows ? (
        <ul className="mt-3 space-y-2.5">
          {rows.map((row) => (
            <PolicyRowView key={row.key} row={row} clamp />
          ))}
        </ul>
      ) : null}
      {paragraphs ? (
        <div className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#53635D]">
          {policyLabel ? <p className="font-medium text-[#17221E]">{policyLabel}</p> : null}
          {paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      ) : null}
      {expandable ? (
        <button
          type="button"
          onClick={onOpen}
          className="mt-3 inline-flex items-center text-sm font-semibold text-[#164E3F] underline-offset-4 hover:underline"
        >
          {isVi ? 'Xem đầy đủ' : 'Show all details'}
        </button>
      ) : null}
    </div>
  );
}

export function StayPolicyGroups({
  policy,
  locale,
  layout = 'columns',
  summaryLimit = 8,
}: {
  policy: StayPolicyInput;
  locale: Locale;
  layout?: 'columns' | 'stacked';
  summaryLimit?: number;
}) {
  const isVi = locale === 'vi';
  const groups = buildPolicyGroups(policy, locale);
  const headings = policyGroupHeadings(locale);
  const [openGroup, setOpenGroup] = useState<'rules' | 'conditions' | 'payment' | null>(null);

  /** A group needs the modal when the summary would cut real content. */
  const isExpandable = (rowsToCheck: PolicyRow[]) =>
    rowsToCheck.length > summaryLimit || rowsToCheck.some((row) => Boolean(row.long));

  const rulesSummary = groups.rules.slice(0, summaryLimit);
  const conditionsSummary = groups.conditions.slice(0, summaryLimit);

  const modalTitles: Record<'rules' | 'conditions' | 'payment', string> = {
    rules: headings.rules,
    conditions: headings.conditions,
    payment: headings.payment,
  };

  return (
    <div>
      <div className={layout === 'columns' ? 'grid gap-8 md:grid-cols-3' : 'space-y-7'}>
        <GroupColumn
          heading={headings.rules}
          rows={rulesSummary}
          expandable={isExpandable(groups.rules)}
          locale={locale}
          onOpen={() => setOpenGroup('rules')}
        />
        <GroupColumn
          heading={headings.conditions}
          rows={conditionsSummary}
          expandable={isExpandable(groups.conditions)}
          locale={locale}
          onOpen={() => setOpenGroup('conditions')}
        />
        <GroupColumn
          heading={headings.payment}
          paragraphs={groups.payment.paragraphs}
          policyLabel={groups.payment.policyLabel}
          expandable={groups.payment.paragraphs.join(' ').length > 220}
          locale={locale}
          onOpen={() => setOpenGroup('payment')}
        />
      </div>

      {openGroup ? (
        <GroupModal
          title={modalTitles[openGroup]}
          groups={groups}
          group={openGroup}
          locale={locale}
          onClose={() => setOpenGroup(null)}
        />
      ) : null}

      <p className="sr-only">
        {isVi
          ? 'Nội quy và điều kiện thuê do chủ nhà công bố cho chỗ ở này.'
          : 'House rules and rental conditions as published by the host for this stay.'}
      </p>
    </div>
  );
}

/**
 * Compact entry point for checkout, My Trips and Booking 360: one line +
 * a modal that holds all three groups. Keeps those surfaces short while the
 * guest can still read every policy line.
 */
export function StayPolicyButton({
  policy,
  locale,
  label,
  sublabel,
  className = '',
}: {
  policy: StayPolicyInput;
  locale: Locale;
  label?: string;
  sublabel?: string;
  className?: string;
}) {
  const isVi = locale === 'vi';
  const [open, setOpen] = useState(false);
  const groups = buildPolicyGroups(policy, locale);
  const headings = policyGroupHeadings(locale);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ||
          'inline-flex items-center gap-1.5 text-xs font-semibold text-[#164E3F] underline-offset-4 hover:underline'
        }
      >
        <ScrollText className="h-4 w-4 shrink-0 stroke-[1.5]" aria-hidden="true" />
        <span>
          {label || (isVi ? 'Nội quy & điều kiện thuê' : 'House rules & rental conditions')}
          {sublabel ? <span className="ml-1 font-normal text-[#53635D]">{sublabel}</span> : null}
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isVi ? 'Nội quy & chính sách' : 'House rules & policies'}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E5DFD3] pb-3.5">
              <h3 className="text-base font-semibold text-[#17221E] sm:text-lg">
                {isVi ? 'Những điều cần biết' : 'Things to know'}
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={isVi ? 'Đóng' : 'Close'}
                className="rounded-full p-1.5 text-[#53635D] hover:bg-[#FAF8F3]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-5 space-y-6">
              <section>
                <h4 className="text-sm font-semibold text-[#17221E]">{headings.rules}</h4>
                <ul className="mt-2.5 space-y-2.5">
                  {groups.rules.map((row) => (
                    <PolicyRowView key={row.key} row={row} />
                  ))}
                </ul>
              </section>
              <section>
                <h4 className="text-sm font-semibold text-[#17221E]">{headings.conditions}</h4>
                <ul className="mt-2.5 space-y-2.5">
                  {groups.conditions.map((row) => (
                    <PolicyRowView key={row.key} row={row} />
                  ))}
                </ul>
              </section>
              <section>
                <h4 className="text-sm font-semibold text-[#17221E]">{headings.payment}</h4>
                <div className="mt-2.5 space-y-2 text-sm leading-relaxed text-[#53635D]">
                  <p className="font-medium text-[#17221E]">{groups.payment.policyLabel}</p>
                  {groups.payment.paragraphs.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
