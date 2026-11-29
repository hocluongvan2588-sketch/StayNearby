/**
 * P9 read-only audit probe — duplicate payment for the same booking.
 *
 * A guest can open two checkout sessions for the same booking (two tabs, a
 * retried redirect, a second device). Both are payable. This probe pays both
 * and reports what the database records. Local dev database only.
 *
 *   npx tsx scripts/audit-p9-duplicate-payment.ts
 */
import { dbQuery, dbTransaction, closeDb } from '@/lib/db';
import { loadUserById } from '@/lib/auth/session';
import { createStayBooking } from '@/modules/bookings';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const STAY_SLUG = 'phu-quoc-emerald-bay-work-villa';
const NIGHTS = 7;

async function main() {
  const userRow = await dbQuery<{ id: string }>(
    `SELECT id FROM users WHERE email = 'nomad@vietnomad.demo'`,
  );
  const guest = await loadUserById(String(userRow.rows[0].id));
  if (!guest) throw new Error('guest fixture missing');

  const room = await dbQuery<{ stay_id: string; room_id: string; pkg_id: string }>(
    `SELECT s.id AS stay_id, r.id AS room_id, p.id AS pkg_id
     FROM stays s
     JOIN stay_rooms r ON r.stay_id = s.id
     JOIN stay_packages p ON p.room_id = r.id
     WHERE s.slug = $1
     ORDER BY p.wholesale_7_vnd
     LIMIT 1`,
    [STAY_SLUG],
  );
  const target = room.rows[0];
  const checkIn = addDaysIso(getTodayIsoVietnam(), 160);

  const created: string[] = [];
  const transactions: string[] = [];
  try {
    const booking = await createStayBooking(guest, {
      stayId: target.stay_id,
      roomId: target.room_id,
      packageId: target.pkg_id,
      checkIn,
      nights: NIGHTS,
      guestsCount: 1,
      checkoutMode: 'intent',
    });
    created.push(booking.bookingId);

    const first = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    const second = await createGatewayCheckoutSession(guest, {
      purpose: 'booking_fee',
      provider: 'vietqr',
      bookingId: booking.bookingId,
    });
    transactions.push(first.id, second.id);

    await confirmSandboxTransaction(guest, first.id);
    await confirmSandboxTransaction(guest, second.id);

    const rows = await dbQuery<{ reference_code: string; status: string; amount_vnd: string | number }>(
      `SELECT reference_code, status, amount_vnd FROM payment_transactions
       WHERE booking_id = $1 ORDER BY created_at`,
      [booking.bookingId],
    );
    const refunds = await dbQuery<{ total: string | number }>(
      `SELECT COALESCE(SUM(amount_vnd),0) AS total FROM refund_requests WHERE booking_id = $1`,
      [booking.bookingId],
    );
    const bookingRow = await dbQuery<{ status: string; payment_status: string }>(
      'SELECT status, payment_status FROM bookings WHERE id = $1',
      [booking.bookingId],
    );

    console.log('booking             :', bookingRow.rows[0]?.status, '/', bookingRow.rows[0]?.payment_status);
    for (const r of rows.rows) {
      console.log('payment transaction :', r.reference_code, r.status, r.amount_vnd, 'VND');
    }
    console.log('refund queued (VND) :', refunds.rows[0]?.total);
  } finally {
    await dbTransaction(async (tx) => {
      for (const id of transactions) {
        await tx.query('DELETE FROM payment_transactions WHERE id = $1', [id]);
      }
      for (const id of created) {
        await tx.query('DELETE FROM booking_events WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM booking_notifications WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM invoices WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM ledger_entries WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM bookings WHERE id = $1', [id]);
      }
      await tx.query(
        'DELETE FROM room_night_locks WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $3::date',
        [target.room_id, checkIn, addDaysIso(checkIn, NIGHTS)],
      );
    });
    await closeDb();
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
