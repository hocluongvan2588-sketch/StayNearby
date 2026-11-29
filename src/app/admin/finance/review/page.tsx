import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Banknote, ReceiptText } from 'lucide-react';
import { AdminAccessWall, requireAdminPageAccess } from '@/lib/admin-page-guard';
import { listPaymentsNeedingReview } from '@/modules/admin-bos';

export const dynamic = 'force-dynamic';

function money(v: number) {
  return `${v.toLocaleString('en-US')} VND`;
}

function when(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toISOString().replace('T', ' ').slice(0, 16);
}

const ISSUE_COPY: Record<string, string> = {
  no_booking: 'Payment with no booking attached',
  booking_not_confirmed: 'Money received, booking not confirmed',
  booking_cancelled: 'Money received for a cancelled booking',
  refund_flagged: 'Refund required (late / duplicate / inventory conflict)',
};

/**
 * P9B P1-04 — the queue that was missing in the audit.
 *
 * Server-rendered on purpose: an operator opening this page during an incident
 * should see the truth as of that request, not a client cache.
 */
export default async function AdminPaymentsReviewPage() {
  const access = await requireAdminPageAccess('finance_refunds', 'view');
  if (!access.allowed) return <AdminAccessWall reason={access.reason} email={access.email} />;

  const queue = await listPaymentsNeedingReview();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#17221E]">Payments needing review</h1>
          <p className="mt-1 text-xs text-[#53635D]">
            Every case where money moved but the booking or refund did not settle. Work the rows
            top-down; nothing here should stay open for a day.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#53635D]">
          <span className="rounded-md border border-[#E5DFD3] px-2 py-1">
            {queue.counts.payments} payment{queue.counts.payments === 1 ? '' : 's'}
          </span>
          <span className="rounded-md border border-[#E5DFD3] px-2 py-1">
            {queue.counts.refunds} refund{queue.counts.refunds === 1 ? '' : 's'}
          </span>
          <span className="rounded-md border border-[#E5DFD3] px-2 py-1">
            {queue.counts.incidents} incident{queue.counts.incidents === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {queue.counts.total === 0 && (
        <div className="rounded-lg border border-[#E5DFD3] bg-white px-4 py-10 text-center text-sm text-[#53635D]">
          Nothing to review. Every received payment has a settled booking and every refund has
          proof.
        </div>
      )}

      {queue.payments.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
          <header className="flex items-center gap-2 border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5">
            <Banknote className="h-4 w-4 text-[#164E3F]" />
            <h2 className="text-[13px] font-semibold text-[#17221E]">Received payments</h2>
          </header>
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[#E5DFD3] text-[11px] font-medium text-[#53635D]">
              <tr>
                <th className="px-4 py-2">Reference</th>
                <th className="px-4 py-2">Booking</th>
                <th className="px-4 py-2">Issue</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Paid at</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD3]">
              {queue.payments.map((row) => (
                <tr key={row.transactionId}>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[#3C4A44]">
                    {row.referenceCode}
                    <div className="text-[10px] uppercase text-[#8A968F]">
                      {row.provider} · {row.mode}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-[#3C4A44]">
                    {row.bookingCode ?? '—'}
                    <div className="text-[10px] text-[#8A968F]">
                      {row.bookingStatus ?? 'no booking'} · {row.paymentStatus ?? '—'}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-[#3C4A44]">
                    {ISSUE_COPY[row.issue]}
                    {row.refundError && (
                      <div className="text-[10px] text-[#C25E28]">{row.refundError}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium">{money(row.amountVnd)}</td>
                  <td className="px-4 py-2.5 text-[11px] text-[#53635D]">{when(row.paidAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {queue.refunds.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
          <header className="flex items-center justify-between gap-2 border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <ReceiptText className="h-4 w-4 text-[#164E3F]" />
              <h2 className="text-[13px] font-semibold text-[#17221E]">Refunds without proof</h2>
            </div>
            <Link
              href="/admin/finance/refunds"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#164E3F] hover:underline"
            >
              Open refunds <ArrowUpRight className="h-3 w-3" />
            </Link>
          </header>
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[#E5DFD3] text-[11px] font-medium text-[#53635D]">
              <tr>
                <th className="px-4 py-2">Booking</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Reason</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2 text-right">Age</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD3]">
              {queue.refunds.map((row) => (
                <tr key={row.refundId}>
                  <td className="px-4 py-2.5 text-[#3C4A44]">{row.bookingCode ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-md border border-[#E5DFD3] px-1.5 py-0.5 text-[10px] uppercase">
                      {row.status}
                    </span>
                    {!row.hasProof && (
                      <div className="text-[10px] text-[#C25E28]">no reference / receipt</div>
                    )}
                  </td>
                  <td className="max-w-[380px] px-4 py-2.5 text-[11px] text-[#53635D]">
                    {row.reason}
                    {row.refundError && (
                      <div className="text-[10px] text-[#C25E28]">{row.refundError}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium">{money(row.amountVnd)}</td>
                  <td className="px-4 py-2.5 text-right text-[11px] text-[#53635D]">
                    {row.ageHours}h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {queue.incidents.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
          <header className="flex items-center gap-2 border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5">
            <AlertTriangle className="h-4 w-4 text-[#C25E28]" />
            <h2 className="text-[13px] font-semibold text-[#17221E]">Payment incidents</h2>
          </header>
          <ul className="divide-y divide-[#E5DFD3]">
            {queue.incidents.map((row) => (
              <li key={row.id} className="px-4 py-2.5 text-[12px] text-[#3C4A44]">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[11px] text-[#53635D]">{row.source}</span>
                  <span className="text-[10px] text-[#8A968F]">
                    {when(row.occurredAt)} {row.alerted ? '· alerted' : '· not alerted'}
                  </span>
                </div>
                <div className="mt-1 line-clamp-2">{row.message}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
