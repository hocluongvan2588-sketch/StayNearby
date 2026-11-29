/**
 * P9 read-only audit probe — what happens to money when two guests pay for the
 * last unit at the same time.
 *
 * Sets one room to a single unit, has two guests reach the payment step, pays
 * both, and then reports what the database says about the loser's payment.
 * Local dev database only; everything is restored at the end.
 *
 *   npx tsx scripts/audit-p9-sold-out-payment.ts
 */
import { dbQuery, dbTransaction, closeDb } from '@/lib/db';
import { loadUserById } from '@/lib/auth/session';
import { createStayBooking } from '@/modules/bookings';
import { confirmSandboxTransaction, createGatewayCheckoutSession } from '@/modules/payments';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const STAY_SLUG = 'my-khe-coastal-atelier-da-nang';
const NIGHTS = 7;

async function main() {
  const users = await dbQuery<{ id: string; email: string }>(
    `SELECT id, email FROM users WHERE email IN ('nomad@vietnomad.demo','premium@vietnomad.demo')`,
  );
  const guestA = await loadUserById(String(users.rows[0].id));
  const guestB = await loadUserById(String(users.rows[1].id));
  if (!guestA || !guestB) throw new Error('guest fixtures missing');

  const room = await dbQuery<{ stay_id: string; room_id: string; pkg_id: string; units_total: number }>(
    `SELECT s.id AS stay_id, r.id AS room_id, p.id AS pkg_id, r.units_total
     FROM stays s
     JOIN stay_rooms r ON r.stay_id = s.id
     JOIN stay_packages p ON p.room_id = r.id
     WHERE s.slug = $1
     ORDER BY p.wholesale_7_vnd
     LIMIT 1`,
    [STAY_SLUG],
  );
  const target = room.rows[0];
  const checkIn = addDaysIso(getTodayIsoVietnam(), 200);

  await dbQuery('UPDATE stay_rooms SET units_total = 1 WHERE id = $1', [target.room_id]);

  const created: string[] = [];
  const transactions: string[] = [];
  try {
    const [a, b] = await Promise.all([
      createStayBooking(guestA, {
        stayId: target.stay_id,
        roomId: target.room_id,
        packageId: target.pkg_id,
        checkIn,
        nights: NIGHTS,
        guestsCount: 1,
        checkoutMode: 'intent',
      }),
      createStayBooking(guestB, {
        stayId: target.stay_id,
        roomId: target.room_id,
        packageId: target.pkg_id,
        checkIn,
        nights: NIGHTS,
        guestsCount: 1,
        checkoutMode: 'intent',
      }),
    ]);
    created.push(a.bookingId, b.bookingId);

    const [sa, sb] = await Promise.all([
      createGatewayCheckoutSession(guestA, { purpose: 'booking_fee', provider: 'vietqr', bookingId: a.bookingId }),
      createGatewayCheckoutSession(guestB, { purpose: 'booking_fee', provider: 'vietqr', bookingId: b.bookingId }),
    ]);
    transactions.push(sa.id, sb.id);

    const settled = await Promise.allSettled([
      confirmSandboxTransaction(guestA, sa.id),
      confirmSandboxTransaction(guestB, sb.id),
    ]);
    const winner = settled[0].status === 'fulfilled' ? 1 : 2;
    console.log(`guest ${winner} got the room`);
    const loserTx = settled[0].status === 'fulfilled' ? sb.id : sa.id;
    const loserBooking = settled[0].status === 'fulfilled' ? b.bookingId : a.bookingId;

    const txRow = await dbQuery<{ status: string; amount_vnd: string | number }>(
      'SELECT status, amount_vnd FROM payment_transactions WHERE id = $1',
      [loserTx],
    );
    const refunds = await dbQuery<{ count: string | number }>(
      'SELECT COUNT(*) AS count FROM refund_requests WHERE payment_transaction_id = $1 OR booking_id = $2',
      [loserTx, loserBooking],
    );
    const bookingRow = await dbQuery<{ status: string; payment_status: string }>(
      'SELECT status, payment_status FROM bookings WHERE id = $1',
      [loserBooking],
    );

    console.log('loser rejection     :', String(
      (settled[0].status === 'rejected' ? settled[0].reason : (settled[1] as PromiseRejectedResult).reason),
    ).slice(0, 120));
    console.log('loser transaction   :', txRow.rows[0]?.status, '·', txRow.rows[0]?.amount_vnd, 'VND');
    console.log('loser booking       :', bookingRow.rows[0]?.status, '/', bookingRow.rows[0]?.payment_status);
    console.log('refund rows queued  :', refunds.rows[0]?.count);
    console.log('ops alert queued    :', 'n/a (no alert path for this case)');
  } finally {
    await dbTransaction(async (tx) => {
      for (const id of transactions) {
        await tx.query('DELETE FROM payment_transactions WHERE id = $1', [id]);
      }
      for (const id of created) {
        await tx.query('DELETE FROM booking_events WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM booking_notifications WHERE booking_id = $1', [id]);
        await tx.query('DELETE FROM bookings WHERE id = $1', [id]);
      }
      await tx.query(
        'DELETE FROM room_night_locks WHERE room_id = $1 AND stay_date >= $2::date AND stay_date < $3::date',
        [target.room_id, checkIn, addDaysIso(checkIn, NIGHTS)],
      );
      await tx.query('UPDATE stay_rooms SET units_total = $1 WHERE id = $2', [
        target.units_total,
        target.room_id,
      ]);
    });
    await closeDb();
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
