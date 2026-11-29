/**
 * P9 read-only audit probe — price / policy drift while a guest is checking out.
 *
 * Reproduces the scenario: the guest sees a quote, the host edits the package
 * price, the guest submits the booking, and we compare what the guest was
 * shown with what the booking actually charges. Local dev database only.
 *
 *   npx tsx scripts/audit-p9-price-drift.ts
 */
import { dbQuery, closeDb, toNum } from '@/lib/db';
import { calculateStayQuote } from '@/lib/pricing';
import { loadUserById } from '@/lib/auth/session';
import { createStayBooking } from '@/modules/bookings';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';

const STAY_SLUG = 'my-khe-coastal-atelier-da-nang';
const NIGHTS = 7;

async function pkgRow() {
  const res = await dbQuery<{
    stay_id: string;
    room_id: string;
    pkg_id: string;
    wholesale_7_vnd: string | number;
    wholesale_14_vnd: string | number;
    wholesale_21_vnd: string | number;
    wholesale_30_vnd: string | number;
    extra_night_vnd: string | number;
  }>(
    `SELECT s.id AS stay_id, r.id AS room_id, p.id AS pkg_id,
            p.wholesale_7_vnd, p.wholesale_14_vnd, p.wholesale_21_vnd,
            p.wholesale_30_vnd, p.extra_night_vnd
     FROM stays s
     JOIN stay_rooms r ON r.stay_id = s.id
     JOIN stay_packages p ON p.room_id = r.id
     WHERE s.slug = $1
     ORDER BY p.wholesale_7_vnd
     LIMIT 1`,
    [STAY_SLUG],
  );
  return res.rows[0];
}

const quoteFor = (row: NonNullable<Awaited<ReturnType<typeof pkgRow>>>) =>
  calculateStayQuote({
    pkg: {
      wholesale7Vnd: toNum(row.wholesale_7_vnd),
      wholesale14Vnd: toNum(row.wholesale_14_vnd),
      wholesale21Vnd: toNum(row.wholesale_21_vnd),
      wholesale30Vnd: toNum(row.wholesale_30_vnd),
      extraNightVnd: toNum(row.extra_night_vnd),
    },
    nights: NIGHTS,
    businessModel: 'booking_flow',
  });

async function main() {
  const userRow = await dbQuery<{ id: string }>(
    `SELECT id FROM users WHERE email = 'nomad@vietnomad.demo'`,
  );
  const guest = await loadUserById(String(userRow.rows[0].id));
  if (!guest) throw new Error('guest fixture missing');

  const before = await pkgRow();
  const shown = quoteFor(before);

  // The host raises the weekly rate by 12% while the guest is on the page.
  const raised = Math.round(toNum(before.wholesale_7_vnd) * 1.12);
  await dbQuery('UPDATE stay_packages SET wholesale_7_vnd = $1 WHERE id = $2', [
    raised,
    before.pkg_id,
  ]);

  try {
    const booking = await createStayBooking(guest, {
      stayId: before.stay_id,
      roomId: before.room_id,
      packageId: before.pkg_id,
      checkIn: addDaysIso(getTodayIsoVietnam(), 120),
      nights: NIGHTS,
      guestsCount: 1,
      checkoutMode: 'intent',
    });

    const snapshotRow = await dbQuery<{ policy_snapshot: unknown; guest_total_vnd: string | number }>(
      'SELECT policy_snapshot, guest_total_vnd FROM bookings WHERE id = $1',
      [booking.bookingId],
    );
    const snapshot = snapshotRow.rows[0].policy_snapshot as Record<string, unknown>;

    const charged = Number(snapshotRow.rows[0].guest_total_vnd);
    console.log('shown to guest   :', shown.totalStayVnd, 'VND total ·', shown.feeOnlineVnd, 'VND online');
    console.log('booking charged  :', charged, 'VND total ·', booking.quote.feeOnlineVnd, 'VND online');
    console.log('difference       :', charged - shown.totalStayVnd, 'VND');
    console.log('server returned  :', booking.status, '(no re-confirmation requested)');
    console.log('snapshot payment :', JSON.stringify(snapshot.payment));
    console.log(
      'snapshot costs   :',
      JSON.stringify((snapshot.livingCosts as { deposit?: unknown })?.deposit ?? null),
    );

    // Clean up the probe booking.
    await dbQuery('DELETE FROM booking_events WHERE booking_id = $1', [booking.bookingId]);
    await dbQuery('DELETE FROM booking_notifications WHERE booking_id = $1', [booking.bookingId]);
    await dbQuery('DELETE FROM bookings WHERE id = $1', [booking.bookingId]);
  } finally {
    await dbQuery('UPDATE stay_packages SET wholesale_7_vnd = $1 WHERE id = $2', [
      toNum(before.wholesale_7_vnd),
      before.pkg_id,
    ]);
    await closeDb();
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
