/**
 * Local-only demo fixture for the P5B review screenshots (Stay Extension).
 *
 * Creates an isolated room + package and two in-house bookings for the demo
 * guest, so the whole extension flow can be exercised through the real UI:
 *   P5B-EXT-DEMO     — no request yet: guest picks dates, host approves, guest pays
 *   P5B-EXT-PENDING  — a request already waiting for the host's decision
 *
 * Never run against production.
 *
 *   npx tsx scripts/seed-p5b-demo.ts
 */
import crypto from 'node:crypto';
import { dbQuery } from '@/lib/db';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const HOST_EMAIL = 'host@vietnomad.demo';
const GUEST_EMAIL = 'nomad@vietnomad.demo';
const SECOND_GUEST_EMAIL = 'premium@vietnomad.demo';

const ROOM_ID = 'b5b00000-0000-4000-8000-000000000001';
const PACKAGE_ID = 'b5b00000-0000-4000-8000-000000000002';
const DEMO_BOOKING_ID = 'b5b00000-0000-4000-8000-000000000010';
const PENDING_BOOKING_ID = 'b5b00000-0000-4000-8000-000000000011';
const REFUND_BOOKING_ID = 'b5b00000-0000-4000-8000-000000000012';

const RENT_PER_NIGHT = 1_000_000;

async function userIdByEmail(email: string): Promise<string> {
  const res = await dbQuery<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  if (!res.rows[0]) throw new Error(`Seed user missing: ${email}`);
  return String(res.rows[0].id);
}

async function upsertRoom(stayId: string): Promise<void> {
  await dbQuery(
    `INSERT INTO stay_rooms (
       id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features
     ) VALUES ($1,$2,'Extension Studio','Studio gia hạn',
       'Private studio used to demo the stay-extension flow.',
       'Studio riêng dùng để demo luồng gia hạn kỳ lưu trú.',
       2, 1, 2, 'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=1200',
       '["wifi","desk"]'::jsonb)
     ON CONFLICT (id) DO UPDATE SET stay_id = EXCLUDED.stay_id, units_total = 2`,
    [ROOM_ID, stayId],
  );

  await dbQuery(
    `INSERT INTO stay_packages (
       id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd,
       wholesale_21_vnd, wholesale_30_vnd, extra_night_vnd
     ) VALUES ($1,$2,$3,'Extension package','Gói gia hạn',
       'Weekly package for the extension demo.','Gói tuần cho demo gia hạn.',
       CURRENT_DATE - 30, CURRENT_DATE + 365, TRUE,
       $4,$5,$6,$7,$8)
     ON CONFLICT (id) DO UPDATE SET extra_night_vnd = EXCLUDED.extra_night_vnd`,
    [
      PACKAGE_ID,
      stayId,
      ROOM_ID,
      RENT_PER_NIGHT * 7,
      RENT_PER_NIGHT * 14,
      RENT_PER_NIGHT * 21,
      RENT_PER_NIGHT * 30,
      RENT_PER_NIGHT,
    ],
  );
}

async function upsertBooking(input: {
  id: string;
  code: string;
  guestId: string;
  seedBookingId: string;
  checkIn: string;
  checkOut: string;
}): Promise<void> {
  const nights = Math.round(
    (new Date(`${input.checkOut}T00:00:00Z`).getTime() -
      new Date(`${input.checkIn}T00:00:00Z`).getTime()) /
      86_400_000,
  );
  const rent = RENT_PER_NIGHT * nights;
  const fee = Math.round(rent * 0.12);

  const exists = await dbQuery('SELECT id FROM bookings WHERE id = $1', [input.id]);
  if (!exists.rows[0]) {
    await dbQuery('DROP TABLE IF EXISTS _p5b_booking');
    await dbQuery('CREATE TEMP TABLE _p5b_booking AS SELECT * FROM bookings WHERE id = $1', [
      input.seedBookingId,
    ]);
    await dbQuery(
      `UPDATE _p5b_booking
       SET id = $1, booking_code = $2, guest_id = $3, room_id = $4, package_id = $5,
           check_in = $6::date, check_out = $7::date, nights = $8,
           status = 'RESERVED_LOCKED', booking_status = 'confirmed', stay_status = 'in_house',
           guest_checkin_confirmed_at = NOW() - INTERVAL '3 days',
           host_checkin_confirmed_at = NOW() - INTERVAL '3 days',
           checkout_confirmed_at = NULL, no_show_reported_at = NULL,
           wholesale_total_vnd = $9::bigint, pay_at_checkin_vnd = $9::bigint,
           service_fee_vnd = $10::bigint, booking_fee_online_vnd = $10::bigint,
           guest_total_vnd = $9::bigint + $10::bigint,
           payment_status = 'paid', payout_status = 'paid',
           created_at = NOW() - INTERVAL '20 days'`,
      [
        input.id,
        input.code,
        input.guestId,
        ROOM_ID,
        PACKAGE_ID,
        input.checkIn,
        input.checkOut,
        nights,
        rent,
        fee,
      ],
    );
    await dbQuery('INSERT INTO bookings SELECT * FROM _p5b_booking');
    await dbQuery('DROP TABLE _p5b_booking');
  } else {
    await dbQuery(
      `UPDATE bookings
       SET check_in = $2::date, check_out = $3::date, nights = $4,
           wholesale_total_vnd = $5::bigint, pay_at_checkin_vnd = $5::bigint,
           service_fee_vnd = $6::bigint, booking_fee_online_vnd = $6::bigint,
           guest_total_vnd = $5::bigint + $6::bigint,
           booking_status = 'confirmed', stay_status = 'in_house',
           checkout_confirmed_at = NULL
       WHERE id = $1`,
      [input.id, input.checkIn, input.checkOut, nights, rent, fee],
    );
  }

  // Keep the inventory row consistent with the booking window.
  await dbQuery(
    `DELETE FROM room_night_locks WHERE room_id = $1 AND stay_date >= $2::date`,
    [ROOM_ID, input.checkIn],
  );
  const nightsDates = Array.from({ length: nights }, (_, i) => addDaysIso(input.checkIn, i));
  for (const dateIso of nightsDates) {
    await dbQuery(
      `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units, held_units)
       VALUES ($1,$2,$3::date,1,0,0)
       ON CONFLICT (room_id, stay_date) DO UPDATE SET booked_units = 1, held_units = 0`,
      [crypto.randomUUID(), ROOM_ID, dateIso],
    );
  }
}

async function main(): Promise<void> {
  const today = getTodayIsoVietnam();
  const hostId = await userIdByEmail(HOST_EMAIL);
  const guestId = await userIdByEmail(GUEST_EMAIL);
  const secondGuestId = await userIdByEmail(SECOND_GUEST_EMAIL);

  const stay = await dbQuery<{ stay_id: string; booking_id: string }>(
    `SELECT b.stay_id, b.id AS booking_id
     FROM bookings b JOIN stays s ON s.id = b.stay_id
     WHERE s.host_id = $1
     ORDER BY b.created_at ASC LIMIT 1`,
    [hostId],
  );
  if (!stay.rows[0]) throw new Error('No seeded stay for the demo host.');
  const stayId = String(stay.rows[0].stay_id);
  const seedBookingId = String(stay.rows[0].booking_id);

  await upsertRoom(stayId);

  // Guest finishing a stay in two days — the extension demo.
  await upsertBooking({
    id: DEMO_BOOKING_ID,
    code: 'P5B-EXT-DEMO',
    guestId,
    seedBookingId,
    checkIn: addDaysIso(today, -6),
    checkOut: addDaysIso(today, 2),
  });

  // Second booking with a request already waiting for the host.
  await upsertBooking({
    id: PENDING_BOOKING_ID,
    code: 'P5B-EXT-PENDING',
    guestId: secondGuestId,
    seedBookingId,
    checkIn: addDaysIso(today, -4),
    checkOut: addDaysIso(today, 4),
  });

  // Third booking: guest paid the fee after the hold expired — refund queue.
  await upsertBooking({
    id: REFUND_BOOKING_ID,
    code: 'P5B-EXT-REFUND',
    guestId: secondGuestId,
    seedBookingId,
    checkIn: addDaysIso(today, -5),
    checkOut: addDaysIso(today, 3),
  });

  await dbQuery(
    'DELETE FROM stay_extension_requests WHERE booking_id IN ($1::uuid, $2::uuid, $3::uuid)',
    [DEMO_BOOKING_ID, PENDING_BOOKING_ID, REFUND_BOOKING_ID],
  );
  await dbQuery('DELETE FROM refund_requests WHERE booking_id = $1::uuid', [REFUND_BOOKING_ID]);

  const rent = RENT_PER_NIGHT * 3;
  const fee = Math.round(rent * 0.12);
  await dbQuery(
    `INSERT INTO stay_extension_requests (
       id, booking_id, requested_check_out, status, quoted_total_vnd, fee_vnd, guest_note,
       extension_nights, nightly_rate_vnd, rent_vnd, old_check_out,
       host_response_due_at, last_action_by, created_at, updated_at
     ) VALUES ($1,$2,$3::date,'pending_host',$4,$5,'One more week to finish the project.',
       3,$6,$7,$8::date, NOW() + INTERVAL '20 hours','guest',
       NOW() - INTERVAL '4 hours', NOW())`,
    [
      crypto.randomUUID(),
      PENDING_BOOKING_ID,
      addDaysIso(today, 7),
      rent + fee,
      fee,
      RENT_PER_NIGHT,
      rent,
      addDaysIso(today, 4),
    ],
  );

  const refundId = crypto.randomUUID();
  const refundFee = 240_000;
  await dbQuery(
    `INSERT INTO stay_extension_requests (
       id, booking_id, requested_check_out, status, quoted_total_vnd, fee_vnd, guest_note,
       extension_nights, nightly_rate_vnd, rent_vnd, old_check_out,
       host_response_due_at, hold_expires_at, guest_confirmed_at, settled_at, expired_at,
       cancelled_reason, refund_required, last_action_by, created_at, updated_at
     ) VALUES ($1,$2,$3::date,'expired',$4,$5,'Extension fee paid after the hold expired.',
       2,$6,$7,$8::date, NOW() - INTERVAL '30 hours', NOW() - INTERVAL '6 hours',
       NOW() - INTERVAL '7 hours', NOW() - INTERVAL '6 hours', NOW() - INTERVAL '6 hours',
       'hold_expired_before_payment', TRUE, 'system',
       NOW() - INTERVAL '2 days', NOW() - INTERVAL '6 hours')`,
    [
      crypto.randomUUID(),
      REFUND_BOOKING_ID,
      addDaysIso(today, 5),
      refundFee + RENT_PER_NIGHT * 2,
      refundFee,
      RENT_PER_NIGHT,
      RENT_PER_NIGHT * 2,
      addDaysIso(today, 3),
    ],
  );
  await dbQuery(
    `INSERT INTO refund_requests (
       id, booking_id, requested_by, refund_type, amount_vnd, reason, status, created_at, updated_at
     ) VALUES ($1,$2,$3,'admin_goodwill',$4,
       'Extension fee paid after the request expired — refund the guest.', 'requested',
       NOW() - INTERVAL '6 hours', NOW() - INTERVAL '6 hours')`,
    [refundId, REFUND_BOOKING_ID, secondGuestId, refundFee],
  );

  const summary = await dbQuery<{ rooms: string }>(
    `SELECT COUNT(*)::text AS rooms FROM room_night_locks WHERE room_id = $1`,
    [ROOM_ID],
  );
  console.log(
    `P5B demo fixtures ready · room locks: ${summary.rows[0]?.rooms ?? '0'} · bookings P5B-EXT-DEMO / P5B-EXT-PENDING / P5B-EXT-REFUND`,
  );
}

main().catch((err) => {
  console.error('[seed-p5b] failed:', err);
  process.exit(1);
});
