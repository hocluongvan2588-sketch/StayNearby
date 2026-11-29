import { dbQuery } from '@/lib/db';
async function main() {
  const id = '70000000-0000-4000-8000-000000000001';
  await dbQuery(
    `UPDATE bookings SET stay_status='upcoming', status='RESERVED_LOCKED', booking_status='confirmed',
       guest_checkin_confirmed_at=NULL, host_checkin_confirmed_at=NULL, checkout_confirmed_at=NULL,
       no_show_reported_at=NULL, no_show_note='', expected_arrival_time=NULL, flight_info='',
       arrival_note='', payout_status='pending' WHERE id=$1`, [id]);
  await dbQuery(`UPDATE host_payouts SET status='pending', paid_at=NULL WHERE booking_id=$1`, [id]);
  await dbQuery(`DELETE FROM booking_events WHERE booking_id=$1 AND event_type IN ('guest_checkin_confirmed','host_checkin_confirmed','checkout_confirmed')`, [id]);
  await dbQuery(`DELETE FROM booking_notifications WHERE booking_id=$1 AND kind LIKE 'action_%'`, [id]);
  const r = await dbQuery(`SELECT status, stay_status, payout_status FROM bookings WHERE id=$1`, [id]);
  console.log(r.rows[0]);
}
main();
