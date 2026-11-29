/**
 * Local-only demo fixture for the P3 review screenshots.
 * Never run against production: it writes one failed notification so the Admin
 * delivery-issues view has something to show.
 *
 *   npx tsx scripts/seed-p3-demo.ts
 */
import crypto from 'node:crypto';
import { dbQuery } from '@/lib/db';

const BOOKING_ID = '70000000-0000-4000-8000-000000000001';

async function main() {
  // Guest checked in for a day → post check-in care is available.
  await dbQuery(
    `UPDATE bookings
     SET stay_status = 'checked_in', status = 'RESERVED_LOCKED', booking_status = 'confirmed',
         guest_checkin_confirmed_at = NOW() - INTERVAL '25 hours',
         host_checkin_confirmed_at = NOW() - INTERVAL '25 hours',
         checkout_confirmed_at = NULL, no_show_reported_at = NULL, no_show_note = '',
         expected_arrival_time = NULL, flight_info = '', arrival_note = ''
     WHERE id = $1`,
    [BOOKING_ID],
  );
  await dbQuery(`DELETE FROM stay_care_checkins WHERE booking_id = $1`, [BOOKING_ID]);

  // Preferences enabled so the guest sees both toggles on.
  await dbQuery(
    `INSERT INTO notification_preferences (user_id, category, enabled)
     SELECT guest_id, 'care', TRUE FROM bookings WHERE id = $1
     ON CONFLICT (user_id, category) DO UPDATE SET enabled = TRUE`,
    [BOOKING_ID],
  );
  await dbQuery(
    `INSERT INTO notification_preferences (user_id, category, enabled)
     SELECT guest_id, 'discovery', TRUE FROM bookings WHERE id = $1
     ON CONFLICT (user_id, category) DO UPDATE SET enabled = TRUE`,
    [BOOKING_ID],
  );

  // One failed delivery for the Admin view (local demo data only).
  const guest = await dbQuery<{ guest_id: string; email: string }>(
    `SELECT b.guest_id, u.email FROM bookings b JOIN users u ON u.id = b.guest_id WHERE b.id = $1`,
    [BOOKING_ID],
  );
  const guestId = String(guest.rows[0]!.guest_id);
  await dbQuery(
    `DELETE FROM booking_notifications
     WHERE booking_id = $1 AND dedupe_key = 'journey:discovery_in_stay:' || $1 || ':2026-12-11'`,
    [BOOKING_ID],
  );
  await dbQuery(
    `INSERT INTO booking_notifications (
       id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
       status, kind, dedupe_key, attempts, locale, scheduled_for, category, anchor_date,
       milestone_due_at, last_error, created_at, updated_at
     ) VALUES ($1,$2,'guest','email',$3,'Local suggestions for your stay','{}',
       'failed','discovery_in_stay',$4,3,'vi',NOW() - INTERVAL '2 days','discovery','2026-12-11',
       NOW() - INTERVAL '2 days','resend_http_502: provider unavailable', NOW() - INTERVAL '2 days', NOW())`,
    [
      crypto.randomUUID(),
      BOOKING_ID,
      String(guest.rows[0]!.email),
      `journey:discovery_in_stay:${BOOKING_ID}:2026-12-11`,
    ],
  );

  // A pending milestone, to show the scheduler state in the same view.
  await dbQuery(
    `DELETE FROM booking_notifications
     WHERE booking_id = $1 AND dedupe_key = 'journey:checkout_24h:' || $1 || ':2026-12-23'`,
    [BOOKING_ID],
  );
  await dbQuery(
    `INSERT INTO booking_notifications (
       id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
       status, kind, dedupe_key, attempts, locale, scheduled_for, category, anchor_date,
       milestone_due_at, created_at, updated_at
     ) VALUES ($1,$2,'guest','email',$3,'Check-out is tomorrow','{}',
       'pending','checkout_24h',$4,0,'vi',NOW() + INTERVAL '9 days','business','2026-12-23',
       NOW() + INTERVAL '9 days', NOW(), NOW())`,
    [
      crypto.randomUUID(),
      BOOKING_ID,
      String(guest.rows[0]!.email),
      `journey:checkout_24h:${BOOKING_ID}:2026-12-23`,
    ],
  );

  console.log(`P3 demo ready · guest ${guestId} · booking ${BOOKING_ID}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
