/**
 * Local-only demo fixture for the P4 review screenshots (Host Operations).
 * Creates realistic operating situations on top of the standard seed: a guest
 * arriving today with no ETA, a guest arriving in two days with flight data,
 * an in-stay guest with a pending service request and an overdue support
 * ticket, plus a guest leaving today who asked for an extension.
 *
 * Never run against production.
 *
 *   npx tsx scripts/seed-p4-demo.ts
 */
import crypto from 'node:crypto';
import { dbQuery } from '@/lib/db';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const HOST_EMAIL = 'host@vietnomad.demo';
const GUEST_EMAIL = 'nomad@vietnomad.demo';


interface Fixture {
  id?: string;
  code: string;
  guestEmail: string;
  guestName: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  stayStatus: string;
  status: string;
  guestConfirmed: boolean;
  hostConfirmed: boolean;
  checkoutConfirmed: boolean;
  arrivalTime: string | null;
  flightInfo: string;
  arrivalNote: string;
}

async function ensureGuest(sourceEmail: string, email: string, name: string, phone: string): Promise<string> {
  const existing = await dbQuery<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rows[0]) {
    await dbQuery('UPDATE users SET full_name = $2, phone = $3 WHERE id = $1', [
      String(existing.rows[0].id),
      name,
      phone,
    ]);
    return String(existing.rows[0].id);
  }
  const id = crypto.randomUUID();
  await dbQuery('DROP TABLE IF EXISTS _p4_guest');
  await dbQuery('CREATE TEMP TABLE _p4_guest AS SELECT * FROM users WHERE email = $1', [sourceEmail]);
  await dbQuery('UPDATE _p4_guest SET id = $1, email = $2, full_name = $3, phone = $4', [id, email, name, phone]);
  await dbQuery('INSERT INTO users SELECT * FROM _p4_guest');
  await dbQuery('DROP TABLE _p4_guest');
  return id;
}

async function main() {
  const today = getTodayIsoVietnam();
  const seed = await dbQuery<{ id: string; stay_id: string }>(
    `SELECT b.id, b.stay_id FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     JOIN users u ON u.id = s.host_id
     WHERE u.email = $1
     ORDER BY b.created_at ASC LIMIT 1`,
    [HOST_EMAIL],
  );
  const seedBookingId = String(seed.rows[0]!.id);
  const stayId = String(seed.rows[0]!.stay_id);

  const host = await dbQuery<{ id: string }>('SELECT id FROM users WHERE email = $1', [HOST_EMAIL]);
  const hostId = String(host.rows[0]!.id);

  const guestIds = new Map<string, string>();
  const fixtures: Fixture[] = [
    {
      code: 'P4-ARR-TODAY',
      guestEmail: 'sofia.marchetti@example.com',
      guestName: 'Sofia Marchetti',
      guestPhone: '+84 912 334 556',
      checkIn: today,
      checkOut: addDaysIso(today, 9),
      stayStatus: 'upcoming',
      status: 'RESERVED_LOCKED',
      guestConfirmed: false,
      hostConfirmed: false,
      checkoutConfirmed: false,
      arrivalTime: null,
      flightInfo: '',
      arrivalNote: '',
    },
    {
      code: 'P4-ARR-SOON',
      guestEmail: 'daniel.okafor@example.com',
      guestName: 'Daniel Okafor',
      guestPhone: '+84 903 118 220',
      checkIn: addDaysIso(today, 2),
      checkOut: addDaysIso(today, 13),
      stayStatus: 'upcoming',
      status: 'RESERVED_LOCKED',
      guestConfirmed: true,
      hostConfirmed: false,
      checkoutConfirmed: false,
      arrivalTime: '16:45',
      flightInfo: 'VN257 · HAN → SGN',
      arrivalNote: 'Arriving from Noi Bai, will take a taxi from the airport.',
    },
    {
      code: 'P4-STAY',
      guestEmail: 'mai.tran@example.com',
      guestName: 'Mai Tran',
      guestPhone: '+84 976 550 412',
      checkIn: addDaysIso(today, -6),
      checkOut: addDaysIso(today, 8),
      stayStatus: 'in_house',
      // Legacy status stays untouched until check-out (see booking-lifecycle).
      status: 'RESERVED_LOCKED',
      guestConfirmed: true,
      hostConfirmed: true,
      checkoutConfirmed: false,
      arrivalTime: '14:00',
      flightInfo: '',
      arrivalNote: '',
    },
    {
      code: 'P4-OUT-TODAY',
      guestEmail: 'lucas.bernard@example.com',
      guestName: 'Lucas Bernard',
      guestPhone: '+84 933 802 671',
      checkIn: addDaysIso(today, -8),
      checkOut: today,
      stayStatus: 'in_house',
      // Legacy status stays untouched until check-out (see booking-lifecycle).
      status: 'RESERVED_LOCKED',
      guestConfirmed: true,
      hostConfirmed: true,
      checkoutConfirmed: false,
      arrivalTime: '15:00',
      flightInfo: '',
      arrivalNote: '',
    },
  ];

  for (const f of fixtures) {
    guestIds.set(f.code, await ensureGuest(GUEST_EMAIL, f.guestEmail, f.guestName, f.guestPhone));
    const existing = await dbQuery<{ id: string }>('SELECT id FROM bookings WHERE booking_code = $1', [f.code]);
    let id = existing.rows[0] ? String(existing.rows[0].id) : null;
    const nights = Math.round(
      (new Date(`${f.checkOut}T00:00:00Z`).getTime() - new Date(`${f.checkIn}T00:00:00Z`).getTime()) / 86_400_000,
    );
    if (!id) {
      id = crypto.randomUUID();
      await dbQuery('DROP TABLE IF EXISTS _p4_fixture');
      await dbQuery('CREATE TEMP TABLE _p4_fixture AS SELECT * FROM bookings WHERE id = $1', [seedBookingId]);
      await dbQuery(
        `UPDATE _p4_fixture
         SET id = $1, booking_code = $2, check_in = $3::date, check_out = $4::date, nights = $5,
             status = $6, booking_status = 'confirmed', stay_status = $7, guest_id = $8,
             guest_checkin_confirmed_at = CASE WHEN $9 THEN NOW() - INTERVAL '2 days' ELSE NULL END,
             host_checkin_confirmed_at = CASE WHEN $10 THEN NOW() - INTERVAL '2 days' ELSE NULL END,
             checkout_confirmed_at = NULL, no_show_reported_at = NULL, no_show_note = '',
             expected_arrival_time = $11::time, flight_info = $12, arrival_note = $13,
             guest_note = '', created_at = NOW()`,
        [
          id,
          f.code,
          f.checkIn,
          f.checkOut,
          nights,
          f.status,
          f.stayStatus,
          guestIds.get(f.code)!,
          f.guestConfirmed,
          f.hostConfirmed,
          f.arrivalTime,
          f.flightInfo,
          f.arrivalNote,
        ],
      );
      await dbQuery('INSERT INTO bookings SELECT * FROM _p4_fixture');
      await dbQuery('DROP TABLE _p4_fixture');
    } else {
      await dbQuery(
        `UPDATE bookings
         SET check_in = $2::date, check_out = $3::date, nights = $4, status = $5, stay_status = $6,
             expected_arrival_time = $7::time, flight_info = $8, arrival_note = $9
         WHERE id = $1`,
        [id, f.checkIn, f.checkOut, nights, f.status, f.stayStatus, f.arrivalTime, f.flightInfo, f.arrivalNote],
      );
      await dbQuery('UPDATE bookings SET guest_id = $2 WHERE id = $1', [id, guestIds.get(f.code)!]);
    }
    f.id = id;
  }

  const stayBooking = fixtures.find((f) => f.code === 'P4-STAY')!;
  const outBooking = fixtures.find((f) => f.code === 'P4-OUT-TODAY')!;

  // Real service request (airport pickup) pending the host's answer.
  const service = await dbQuery<{ id: string }>(
    `SELECT id FROM stay_services WHERE stay_id = $1 ORDER BY created_at ASC LIMIT 1`,
    [stayId],
  );
  if (!service.rows[0]) {
    const catalog = await dbQuery<{ id: string }>("SELECT id FROM service_catalog WHERE key = 'airport_pickup'");
    await dbQuery(
      `INSERT INTO stay_services (id, stay_id, catalog_id, enabled, price_vnd, price_unit)
       VALUES ($1,$2,$3,TRUE,250000,'trip')`,
      [crypto.randomUUID(), stayId, String(catalog.rows[0]!.id)],
    );
  }
  const stayService = await dbQuery<{ id: string }>(
    `SELECT id FROM stay_services WHERE stay_id = $1 ORDER BY created_at ASC LIMIT 1`,
    [stayId],
  );
  await dbQuery(`DELETE FROM service_requests WHERE booking_id = ANY($1::uuid[])`, [
    [stayBooking.id!, outBooking.id!],
  ]);
  await dbQuery(
    `INSERT INTO service_requests (id, booking_id, stay_service_id, source, status, snapshot, quantity, desired_at, guest_note, quote_price_vnd)
     VALUES ($1,$2,$3,'post_booking','pending',$4::jsonb,1,NOW() + INTERVAL '1 day','Need a pickup at 09:00, two people.',250000)`,
    [
      crypto.randomUUID(),
      stayBooking.id,
      String(stayService.rows[0]!.id),
      JSON.stringify({ nameEn: 'Airport pickup', nameVi: 'Đón tại sân bay' }),
    ],
  );

  // Overdue support ticket that belongs to the host.
  await dbQuery(
    `DELETE FROM support_tickets WHERE ticket_code = 'SUP-P4-DEMO'`,
  );
  await dbQuery(
    `INSERT INTO support_tickets (id, ticket_code, category, priority, status, booking_id, stay_id, host_id, guest_id, sla_due_at, subject, description)
     VALUES ($1,'SUP-P4-DEMO','checkin_access','high','open',$2,$3,$4,$5, NOW() - INTERVAL '4 hours',
             'Wi-Fi drops in the evening', 'The connection drops every evening around 20:00.')`,
    [crypto.randomUUID(), stayBooking.id, stayId, hostId, guestIds.get(stayBooking.code)!],
  );

  // A real extension request on the guest leaving today.
  await dbQuery(`DELETE FROM stay_extension_requests WHERE booking_id = $1`, [outBooking.id]);
  await dbQuery(
    `INSERT INTO stay_extension_requests (
       id, booking_id, requested_check_out, status, quoted_total_vnd, fee_vnd,
       extension_nights, nightly_rate_vnd, rent_vnd, old_check_out, created_at, updated_at)
     VALUES ($1,$2,$3::date,'pending_host',4650000,540000,3,1370000,4110000,$4::date,NOW(),NOW())`,
    [crypto.randomUUID(), outBooking.id, addDaysIso(today, 3), addDaysIso(today, 0)],
  );

  // Unread host conversation on the arriving-today booking.
  const arrivingGuestId = guestIds.get('P4-ARR-TODAY')!;
  await dbQuery(`DELETE FROM conversations WHERE guest_id = $1 AND host_id = $2`, [arrivingGuestId, hostId]);
  await dbQuery(
    `INSERT INTO conversations (id, stay_id, booking_id, host_id, guest_id, last_message_preview, last_message_at, host_unread_count)
     VALUES ($1,$2,$3,$4,$5,'My flight lands early, can I drop bags at 11:00?', NOW() - INTERVAL '14 hours', 1)`,
    [crypto.randomUUID(), stayId, stayBooking.id, hostId, arrivingGuestId],
  );

  for (const f of fixtures) console.log(`fixture ${f.code} · ${f.id}`);
  console.log('P4 demo fixtures ready');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
