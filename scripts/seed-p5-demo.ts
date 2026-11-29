/**
 * Local-only demo fixture for the P5 review screenshots (Admin Operations).
 * Creates realistic exceptions across every queue: a guest locked out, a
 * property not ready for tomorrow, an overdue check-out, an unanswered
 * service request, a stuck refund, a failed journey email, an extension left
 * undecided and a dispute. Never run against production.
 *
 *   npx tsx scripts/seed-p5-demo.ts
 */
import crypto from 'node:crypto';
import { dbQuery } from '@/lib/db';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const HOST_EMAIL = 'host@vietnomad.demo';

interface GuestFixture {
  email: string;
  name: string;
  phone: string;
}

const GUESTS: Record<string, GuestFixture> = {
  lockedOut: { email: 'sofia.marchetti@example.com', name: 'Sofia Marchetti', phone: '+84 912 334 556' },
  hostLate: { email: 'daniel.okafor@example.com', name: 'Daniel Okafor', phone: '+84 903 118 220' },
  overstay: { email: 'mai.tran@example.com', name: 'Mai Tran', phone: '+84 976 550 412' },
  noShow: { email: 'lucas.bernard@example.com', name: 'Lucas Bernard', phone: '+84 933 802 671' },
  service: { email: 'hana.sato@example.com', name: 'Hana Sato', phone: '+84 908 771 330' },
  dispute: { email: 'omar.haddad@example.com', name: 'Omar Haddad', phone: '+84 931 220 887' },
};

async function ensureGuest(email: string, name: string, phone: string): Promise<string> {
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
  await dbQuery('DROP TABLE IF EXISTS _p5_guest');
  await dbQuery("CREATE TEMP TABLE _p5_guest AS SELECT * FROM users WHERE email = 'nomad@vietnomad.demo'");
  await dbQuery('UPDATE _p5_guest SET id = $1, email = $2, full_name = $3, phone = $4', [id, email, name, phone]);
  await dbQuery('INSERT INTO users SELECT * FROM _p5_guest');
  await dbQuery('DROP TABLE _p5_guest');
  return id;
}

interface BookingSpec {
  code: string;
  guestKey: keyof typeof GUESTS;
  checkIn: string;
  checkOut: string;
  stayStatus: string;
  guestConfirmed: boolean;
  hostConfirmed: boolean;
  checkoutConfirmed?: boolean;
  noShow?: boolean;
}

async function ensureBooking(
  seedBookingId: string,
  spec: BookingSpec,
  guestId: string,
): Promise<string> {
  const existing = await dbQuery<{ id: string }>('SELECT id FROM bookings WHERE booking_code = $1', [spec.code]);
  const nights = Math.max(
    7,
    Math.round(
      (new Date(`${spec.checkOut}T00:00:00Z`).getTime() - new Date(`${spec.checkIn}T00:00:00Z`).getTime()) /
        86_400_000,
    ),
  );
  let id = existing.rows[0] ? String(existing.rows[0].id) : null;
  if (!id) {
    id = crypto.randomUUID();
    await dbQuery('DROP TABLE IF EXISTS _p5_booking');
    await dbQuery('CREATE TEMP TABLE _p5_booking AS SELECT * FROM bookings WHERE id = $1', [seedBookingId]);
    await dbQuery(
      `UPDATE _p5_booking
       SET id = $1, booking_code = $2, guest_id = $3, check_in = $4::date, check_out = $5::date,
           nights = $6, status = $7, booking_status = 'confirmed', stay_status = $8,
           guest_checkin_confirmed_at = CASE WHEN $9 THEN NOW() - INTERVAL '3 days' ELSE NULL END,
           host_checkin_confirmed_at = CASE WHEN $10 THEN NOW() - INTERVAL '3 days' ELSE NULL END,
           checkout_confirmed_at = CASE WHEN $11 THEN NOW() ELSE NULL END,
           no_show_reported_at = CASE WHEN $12 THEN NOW() ELSE NULL END,
           created_at = NOW() - INTERVAL '12 days'`,
      [
        id,
        spec.code,
        guestId,
        spec.checkIn,
        spec.checkOut,
        nights,
        spec.stayStatus === 'checked_out' ? 'CHECKED_IN_COMPLETED' : 'RESERVED_LOCKED',
        spec.stayStatus,
        spec.guestConfirmed,
        spec.hostConfirmed,
        Boolean(spec.checkoutConfirmed),
        Boolean(spec.noShow),
      ],
    );
    await dbQuery('INSERT INTO bookings SELECT * FROM _p5_booking');
    await dbQuery('DROP TABLE _p5_booking');
  }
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
  const admin = await dbQuery<{ id: string }>("SELECT id FROM users WHERE role = 'admin' LIMIT 1");

  const guests = new Map<string, string>();
  for (const [key, guest] of Object.entries(GUESTS)) {
    guests.set(key, await ensureGuest(guest.email, guest.name, guest.phone));
  }

  const lockedOut = await ensureBooking(
    seedBookingId,
    {
      code: 'P5-LOCKED-OUT',
      guestKey: 'lockedOut',
      checkIn: today,
      checkOut: addDaysIso(today, 9),
      stayStatus: 'upcoming',
      guestConfirmed: false,
      hostConfirmed: true,
    },
    guests.get('lockedOut')!,
  );
  await ensureBooking(
    seedBookingId,
    {
      code: 'P5-HOST-LATE',
      guestKey: 'hostLate',
      checkIn: addDaysIso(today, 1),
      checkOut: addDaysIso(today, 10),
      stayStatus: 'upcoming',
      guestConfirmed: true,
      hostConfirmed: false,
    },
    guests.get('hostLate')!,
  );
  const overstay = await ensureBooking(
    seedBookingId,
    {
      code: 'P5-OVERSTAY',
      guestKey: 'overstay',
      checkIn: addDaysIso(today, -12),
      checkOut: addDaysIso(today, -2),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: true,
    },
    guests.get('overstay')!,
  );
  await ensureBooking(
    seedBookingId,
    {
      code: 'P5-NO-SHOW',
      guestKey: 'noShow',
      checkIn: addDaysIso(today, -1),
      checkOut: addDaysIso(today, 8),
      stayStatus: 'upcoming',
      guestConfirmed: false,
      hostConfirmed: false,
    },
    guests.get('noShow')!,
  );
  const serviceBooking = await ensureBooking(
    seedBookingId,
    {
      code: 'P5-SERVICE',
      guestKey: 'service',
      checkIn: addDaysIso(today, -3),
      checkOut: addDaysIso(today, 6),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: true,
    },
    guests.get('service')!,
  );
  const disputeBooking = await ensureBooking(
    seedBookingId,
    {
      code: 'P5-DISPUTE',
      guestKey: 'dispute',
      checkIn: addDaysIso(today, -4),
      checkOut: addDaysIso(today, 5),
      stayStatus: 'in_house',
      guestConfirmed: true,
      hostConfirmed: false,
    },
    guests.get('dispute')!,
  );

  // --- Support tickets (each appears exactly once in the queue).
  const tickets: Array<{
    code: string;
    category: string;
    priority: string;
    status: string;
    bookingId: string | null;
    guestKey: keyof typeof GUESTS | null;
    subject: string;
    description: string;
    slaOffsetHours: number | null;
    assigned?: boolean;
  }> = [
    {
      code: 'SUP-P5-ACCESS',
      category: 'checkin_access',
      priority: 'urgent',
      status: 'in_progress',
      bookingId: lockedOut,
      guestKey: 'lockedOut',
      subject: 'Guest cannot open the smart lock',
      description: 'Sofia is at the door with the code from the email but the lock keeps blinking red.',
      slaOffsetHours: -2,
      assigned: true,
    },
    {
      code: 'SUP-P5-REFUND',
      category: 'payment_refund',
      priority: 'high',
      status: 'open',
      bookingId: overstay,
      guestKey: 'overstay',
      subject: 'Refund for the cancelled extra night',
      description: 'Guest paid for one extra night that the host could not provide.',
      slaOffsetHours: 3,
    },
    {
      code: 'SUP-P5-LISTING',
      category: 'listing_accuracy',
      priority: 'medium',
      status: 'open',
      bookingId: disputeBooking,
      guestKey: 'dispute',
      subject: 'Photos did not match the studio',
      description: 'The guest says the balcony shown in the photos is not part of this unit.',
      slaOffsetHours: 6,
    },
  ];

  for (const t of tickets) {
    const existing = await dbQuery<{ id: string }>('SELECT id FROM support_tickets WHERE ticket_code = $1', [t.code]);
    const id = existing.rows[0] ? String(existing.rows[0].id) : crypto.randomUUID();
    const guestId = t.guestKey ? guests.get(t.guestKey)! : null;
    if (existing.rows[0]) {
      await dbQuery(
        `UPDATE support_tickets
         SET subject = $2, description = $3, priority = $4, status = $5,
             sla_due_at = NOW() + ($6 || ' hours')::interval,
             assigned_staff_id = $7, updated_at = NOW()
         WHERE id = $1`,
        [
          id,
          t.subject,
          t.description,
          t.priority,
          t.status,
          String(t.slaOffsetHours ?? 6),
          t.assigned ? (admin.rows[0] ? String(admin.rows[0].id) : null) : null,
        ],
      );
    } else {
      await dbQuery(
        `INSERT INTO support_tickets (
           id, ticket_code, category, priority, status, booking_id, stay_id, host_id, guest_id,
           assigned_staff_id, sla_due_at, subject, description, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, NOW() + ($11 || ' hours')::interval, $12,$13,
                   NOW() - INTERVAL '5 hours', NOW())`,
        [
          id,
          t.code,
          t.category,
          t.priority,
          t.status,
          t.bookingId,
          stayId,
          hostId,
          guestId,
          t.assigned ? (admin.rows[0] ? String(admin.rows[0].id) : null) : null,
          String(t.slaOffsetHours ?? 6),
          t.subject,
          t.description,
        ],
      );
    }
    if (t.assigned) {
      const hasNote = await dbQuery<{ id: string }>(
        'SELECT id FROM support_ticket_messages WHERE ticket_id = $1 LIMIT 1',
        [id],
      );
      if (!hasNote.rows[0]) {
        await dbQuery(
          `INSERT INTO support_ticket_messages (id, ticket_id, sender_id, is_internal_note, body, created_at)
           VALUES ($1,$2,$3,TRUE,$4, NOW() - INTERVAL '40 minutes')`,
          [
            crypto.randomUUID(),
            id,
            admin.rows[0] ? String(admin.rows[0].id) : null,
            'Called the guest, the lock battery is empty. Host is on the way with a spare key.',
          ],
        );
      }
    }
  }

  // --- Service request left unanswered for 30 hours.
  const stayService = await dbQuery<{ id: string }>(
    'SELECT id FROM stay_services WHERE stay_id = $1 LIMIT 1',
    [stayId],
  );
  let stayServiceId = stayService.rows[0] ? String(stayService.rows[0].id) : '';
  if (!stayServiceId) {
    const catalog = await dbQuery<{ id: string }>("SELECT id FROM service_catalog WHERE key = 'airport_pickup'");
    stayServiceId = crypto.randomUUID();
    await dbQuery(
      `INSERT INTO stay_services (id, stay_id, catalog_id, enabled, price_vnd, price_unit)
       VALUES ($1,$2,$3,TRUE,250000,'trip')`,
      [stayServiceId, stayId, String(catalog.rows[0]!.id)],
    );
  }
  await dbQuery("DELETE FROM service_requests WHERE booking_id = $1 AND status = 'pending'", [serviceBooking]);
  await dbQuery(
    `INSERT INTO service_requests (id, booking_id, stay_service_id, source, status, snapshot, quantity,
                                   desired_at, guest_note, created_at, updated_at)
     VALUES ($1,$2,$3,'post_booking','pending',$4::jsonb,1, NOW() - INTERVAL '1 day',
             'Airport pickup at 09:00, two people.', NOW() - INTERVAL '30 hours', NOW())`,
    [
      crypto.randomUUID(),
      serviceBooking,
      stayServiceId,
      JSON.stringify({ nameEn: 'Airport pickup', nameVi: 'Đón tại sân bay' }),
    ],
  );

  // --- Refund stuck for 30 hours.
  await dbQuery('DELETE FROM refund_requests WHERE booking_id = $1', [overstay]);
  await dbQuery(
    `INSERT INTO refund_requests (id, booking_id, refund_type, amount_vnd, reason, status, created_at, updated_at)
     VALUES ($1,$2,'dispute_settlement',450000,'Extra night not provided','requested',
             NOW() - INTERVAL '30 hours', NOW())`,
    [crypto.randomUUID(), overstay],
  );

  // --- Failed journey email.
  await dbQuery("DELETE FROM booking_notifications WHERE kind = 'p5_demo_failed'");
  await dbQuery(
    `INSERT INTO booking_notifications (
       id, booking_id, recipient_role, channel, recipient_contact, subject, payload_json,
       status, kind, dedupe_key, attempts, locale, scheduled_for, last_error, created_at, updated_at
     ) VALUES ($1,$2,'guest','email',$3,'Your check-in guide is ready',$4::jsonb,
               'failed','p5_demo_failed',$5,3,'en', NOW() - INTERVAL '2 hours',
               'resend: mailbox unavailable (550)', NOW() - INTERVAL '6 hours', NOW())`,
    [
      crypto.randomUUID(),
      lockedOut,
      GUESTS.lockedOut.email,
      JSON.stringify({ note: 'demo' }),
      `p5-demo:${Date.now()}:failed`,
    ],
  );

  // --- Extension request waiting for a decision.
  await dbQuery('DELETE FROM stay_extension_requests WHERE booking_id = $1', [overstay]);
  await dbQuery(
    `INSERT INTO stay_extension_requests (
       id, booking_id, requested_check_out, status, quoted_total_vnd, fee_vnd,
       extension_nights, nightly_rate_vnd, rent_vnd, old_check_out, guest_note,
       host_response_due_at, created_at, updated_at)
     VALUES ($1,$2,$3::date,'pending_host',2240000,240000,2,1000000,2000000,$4::date,
             'Can I stay two more nights?', NOW() + INTERVAL '18 hours',
             NOW() - INTERVAL '30 hours', NOW())`,
    [crypto.randomUUID(), overstay, addDaysIso(today, 1), addDaysIso(today, -2)],
  );

  // --- Dispute raised by the guest.
  await dbQuery("DELETE FROM safety_reports WHERE summary LIKE 'P5 demo%'");
  await dbQuery(
    `INSERT INTO safety_reports (id, report_type, severity, status, booking_id, stay_id, reported_user_id,
                                 reporter_user_id, summary, created_at)
     VALUES ($1,'dispute','high','open',$2,$3,$4,$5,
             'P5 demo: guest disputes the cleaning fee after check-out', NOW() - INTERVAL '8 hours')`,
    [crypto.randomUUID(), disputeBooking, stayId, hostId, guests.get('dispute')!],
  );

  console.log('P5 demo fixtures ready');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
