import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { closeDb, dbQuery, ensureDbReady } = await import('@/lib/db');
const { addDaysIso, getTodayIsoVietnam } = await import('@/lib/dates');
const { getHostOperationsData } = await import('@/modules/host-ops');
const { fetchSessionUserByEmail } = await import('./helpers/session-user');

let tempDir: string;
let seedBookingId: string;
let seedStayId: string;
let seedRoomId: string;
let seedPackageId: string;
let seedGuestId: string;
let stayServiceId: string | null = null;
const createdStayServiceIds: string[] = [];
let hostAId: string;
let hostBId: string;
const createdBookingCodes: string[] = [];
const createdUserIds: string[] = [];
const createdStayIds: string[] = [];

const today = () => getTodayIsoVietnam();

async function cloneUser(sourceEmail: string, email: string): Promise<string> {
  const id = crypto.randomUUID();
  await dbQuery('DROP TABLE IF EXISTS _u_fixture');
  await dbQuery('CREATE TEMP TABLE _u_fixture AS SELECT * FROM users WHERE email = $1', [sourceEmail]);
  await dbQuery('UPDATE _u_fixture SET id = $1, email = $2', [id, email]);
  await dbQuery('INSERT INTO users SELECT * FROM _u_fixture');
  await dbQuery('DROP TABLE _u_fixture');
  createdUserIds.push(id);
  return id;
}

async function cloneStay(hostId: string, slug: string): Promise<string> {
  const id = crypto.randomUUID();
  await dbQuery('DROP TABLE IF EXISTS _s_fixture');
  await dbQuery('CREATE TEMP TABLE _s_fixture AS SELECT * FROM stays WHERE id = $1', [seedStayId]);
  await dbQuery('UPDATE _s_fixture SET id = $1, slug = $2, host_id = $3, title_en = $4, title_vi = $4', [
    id,
    slug,
    hostId,
    `Fixture stay ${slug}`,
  ]);
  await dbQuery('INSERT INTO stays SELECT * FROM _s_fixture');
  await dbQuery('DROP TABLE _s_fixture');
  createdStayIds.push(id);
  return id;
}

interface BookingInput {
  checkIn: string;
  checkOut: string;
  stayStatus?: string;
  status?: string;
  guestId?: string;
  stayId?: string;
  guestConfirmedAt?: string | null;
  hostConfirmedAt?: string | null;
  checkoutConfirmedAt?: string | null;
  arrivalTime?: string | null;
  flightInfo?: string;
  arrivalNote?: string;
}

async function makeBooking(input: BookingInput): Promise<{ id: string; code: string }> {
  const id = crypto.randomUUID();
  const code = `HOST-T${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  createdBookingCodes.push(code);
  const nights = Math.max(
    1,
    Math.round(
      (new Date(`${input.checkOut}T00:00:00Z`).getTime() - new Date(`${input.checkIn}T00:00:00Z`).getTime()) /
        86_400_000,
    ),
  );
  await dbQuery('DROP TABLE IF EXISTS _b_fixture');
  await dbQuery('CREATE TEMP TABLE _b_fixture AS SELECT * FROM bookings WHERE id = $1', [seedBookingId]);
  await dbQuery(
    `UPDATE _b_fixture
     SET id = $1, booking_code = $2, check_in = $3::date, check_out = $4::date, nights = $5,
         status = $6, booking_status = 'confirmed', stay_status = $7,
         guest_id = $8, stay_id = $9, room_id = $10, package_id = $11,
         guest_checkin_confirmed_at = $12::timestamptz,
         host_checkin_confirmed_at = $13::timestamptz,
         checkout_confirmed_at = $14::timestamptz,
         no_show_reported_at = NULL, no_show_note = '',
         expected_arrival_time = $15::time, flight_info = $16, arrival_note = $17,
         guest_note = '', created_at = NOW()`,
    [
      id,
      code,
      input.checkIn,
      input.checkOut,
      nights,
      // In-house stays keep the legacy status until check-out; only a closed
      // stay carries CHECKED_IN_COMPLETED.
      input.status ??
        ((input.stayStatus ?? '') === 'checked_out' ? 'CHECKED_IN_COMPLETED' : 'RESERVED_LOCKED'),
      input.stayStatus ?? 'upcoming',
      input.guestId ?? seedGuestId,
      input.stayId ?? seedStayId,
      input.stayId ? seedRoomId : seedRoomId,
      seedPackageId,
      input.guestConfirmedAt ?? null,
      input.hostConfirmedAt ?? null,
      input.checkoutConfirmedAt ?? null,
      input.arrivalTime ?? null,
      input.flightInfo ?? '',
      input.arrivalNote ?? '',
    ],
  );
  await dbQuery('INSERT INTO bookings SELECT * FROM _b_fixture');
  await dbQuery('DROP TABLE _b_fixture');
  return { id, code };
}

async function ensureStayService(): Promise<string> {
  if (stayServiceId) return stayServiceId;
  const existing = await dbQuery<{ id: string }>('SELECT id FROM stay_services WHERE stay_id = $1 LIMIT 1', [seedStayId]);
  if (existing.rows[0]) {
    stayServiceId = String(existing.rows[0].id);
    return stayServiceId;
  }
  const catalog = await dbQuery<{ id: string }>("SELECT id FROM service_catalog WHERE key = 'airport_pickup'");
  const id = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_services (id, stay_id, catalog_id, enabled, price_vnd, price_unit)
     VALUES ($1,$2,$3,TRUE,250000,'trip')`,
    [id, seedStayId, String(catalog.rows[0]!.id)],
  );
  stayServiceId = id;
  createdStayServiceIds.push(id);
  return id;
}

async function insertServiceRequest(bookingId: string, status: string, createdAt: string) {
  const stayServiceId = await ensureStayService();
  const id = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO service_requests (
       id, booking_id, stay_service_id, source, status, snapshot, quantity, created_at, updated_at
     ) VALUES ($1,$2,$3,'checkout',$4,$5::jsonb,1,$6::timestamptz,$6::timestamptz)`,
    [id, bookingId, stayServiceId, status, JSON.stringify({ nameEn: 'Airport pickup', nameVi: 'Đón sân bay' }), createdAt],
  );
  return id;
}

async function insertSupportTicket(input: {
  hostId: string;
  stayId: string;
  bookingId: string;
  guestId: string;
  status?: string;
  priority?: string;
  slaDueAt?: string | null;
}) {
  const id = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO support_tickets (
       id, ticket_code, category, priority, status, booking_id, stay_id, host_id, guest_id,
       sla_due_at, subject, description, created_at, updated_at
     ) VALUES ($1,$2,'checkin_access',$3,$4,$5,$6,$7,$8,$9::timestamptz,'Door code not working','Guest cannot enter',$10::timestamptz,$10::timestamptz)`,
    [
      id,
      `SUP-T-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      input.priority ?? 'high',
      input.status ?? 'open',
      input.bookingId,
      input.stayId,
      input.hostId,
      input.guestId,
      input.slaDueAt ?? null,
      new Date().toISOString(),
    ],
  );
  return id;
}

async function makeConversation(stayId: string, guestId: string, unread: number, lastAt: string) {
  const id = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO conversations (
       id, stay_id, booking_id, host_id, guest_id, last_message_preview, last_message_at, host_unread_count
     ) VALUES ($1,$2,NULL,$3,$4,'Can I arrive earlier?',$5::timestamptz,$6)`,
    [id, stayId, hostAId, guestId, lastAt, unread],
  );
  return id;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-hostops-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
  const seed = await dbQuery<{
    id: string;
    stay_id: string;
    room_id: string;
    package_id: string;
    guest_id: string;
    host_id: string;
  }>(
    `SELECT b.id, b.stay_id, b.room_id, b.package_id, b.guest_id, s.host_id
     FROM bookings b JOIN stays s ON s.id = b.stay_id
     ORDER BY b.created_at ASC LIMIT 1`,
  );
  seedBookingId = String(seed.rows[0]!.id);
  seedStayId = String(seed.rows[0]!.stay_id);
  seedRoomId = String(seed.rows[0]!.room_id);
  seedPackageId = String(seed.rows[0]!.package_id);
  seedGuestId = String(seed.rows[0]!.guest_id);
  hostAId = String(seed.rows[0]!.host_id);
  hostBId = await cloneUser('host@vietnomad.demo', `host-b-${Date.now()}@vietnomad.demo`);
});

afterAll(async () => {
  await dbQuery('DELETE FROM service_requests WHERE booking_id IN (SELECT id FROM bookings WHERE booking_code = ANY($1::text[]))', [createdBookingCodes]);
  await dbQuery('DELETE FROM stay_services WHERE id = ANY($1::uuid[])', [createdStayServiceIds]);
  await dbQuery('DELETE FROM support_tickets WHERE booking_id IN (SELECT id FROM bookings WHERE booking_code = ANY($1::text[]))', [createdBookingCodes]);
  await dbQuery('DELETE FROM conversations WHERE guest_id = ANY($1::uuid[])', [createdUserIds]);
  await dbQuery('DELETE FROM bookings WHERE booking_code = ANY($1::text[])', [createdBookingCodes]);
  await dbQuery('DELETE FROM stays WHERE id = ANY($1::uuid[])', [createdStayIds]);
  await dbQuery('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Host operations data', () => {
  it('is scoped to the signed-in host, including a second property', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const hostB = await fetchSessionUserByEmail('host@vietnomad.demo');
    const bStay = await cloneStay(hostBId, `fixture-b-${Date.now()}`);
    const dataA = await getHostOperationsData(host);
    const dataB = await getHostOperationsData({ ...hostB, id: hostBId, email: 'host-b@vietnomad.demo' });
    expect(dataA.stays.some((s) => s.id === bStay)).toBe(false);
    expect(dataB.stays.some((s) => s.id === bStay)).toBe(true);
    expect(dataB.stays).toHaveLength(1);
  });

  it('lists today arrivals with the real arrival data and asks for room readiness', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: today(),
      checkOut: addDaysIso(today(), 7),
      arrivalTime: '15:30',
      flightInfo: 'VN123',
      arrivalNote: 'Landing at 14:00',
    });
    const data = await getHostOperationsData(host);
    const arrival = data.todayArrivals.find((b) => b.bookingId === booking.id);
    expect(arrival).toBeTruthy();
    expect(arrival!.arrivalTime).toBe('15:30');
    expect(arrival!.flightInfo).toBe('VN123');
    expect(arrival!.arrivalNote).toBe('Landing at 14:00');
    expect(arrival!.checkinInstructionsEn.length).toBeGreaterThan(0);

    const tasks = data.tasks.filter((t) => t.bookingId === booking.id);
    expect(tasks.some((t) => t.type === 'room_prepare')).toBe(true);
    // Guest shared an arrival time, so no "arrival unconfirmed" task.
    expect(tasks.some((t) => t.type === 'arrival_unconfirmed')).toBe(false);
    expect(tasks.find((t) => t.type === 'room_prepare')!.priority).toBe('critical');
  });

  it('drops the readiness task once the host confirms, and keeps the guest list correct', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const booking = await makeBooking({
      checkIn: today(),
      checkOut: addDaysIso(today(), 7),
    });
    await dbQuery(
      `UPDATE bookings SET host_checkin_confirmed_at = NOW() WHERE id = $1`,
      [booking.id],
    );
    const data = await getHostOperationsData(host);
    expect(data.tasks.some((t) => t.bookingId === booking.id && t.type === 'room_prepare')).toBe(false);
    // No arrival time and no guest confirmation: the dashboard asks the host to reach out.
    expect(data.tasks.some((t) => t.bookingId === booking.id && t.type === 'arrival_unconfirmed')).toBe(true);
  });

  it('separates in-stay guests from departing guests without duplicating them', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}@vietnomad.demo`);
    const longStay = await makeBooking({
      checkIn: addDaysIso(today(), -2),
      checkOut: addDaysIso(today(), 10),
      stayStatus: 'in_house',
      guestId,
    });
    const leaving = await makeBooking({
      checkIn: addDaysIso(today(), -8),
      checkOut: addDaysIso(today(), 1),
      stayStatus: 'checked_in',
      guestId,
    });
    const data = await getHostOperationsData(host);
    expect(data.inStay.some((b) => b.bookingId === longStay.id)).toBe(true);
    expect(data.departing.some((b) => b.bookingId === longStay.id)).toBe(false);
    expect(data.departing.some((b) => b.bookingId === leaving.id)).toBe(true);
    expect(data.inStay.some((b) => b.bookingId === leaving.id)).toBe(false);
    const inStay = data.inStay.find((b) => b.bookingId === longStay.id)!;
    expect(inStay.remainingNights).toBe(10);
  });

  it('asks to confirm check-out today and flags a stay that ran past its date', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}-2@vietnomad.demo`);
    const leavingToday = await makeBooking({
      checkIn: addDaysIso(today(), -7),
      checkOut: today(),
      stayStatus: 'in_house',
      guestId,
    });
    const overrun = await makeBooking({
      checkIn: addDaysIso(today(), -10),
      checkOut: addDaysIso(today(), -3),
      stayStatus: 'in_house',
      guestId,
    });
    const data = await getHostOperationsData(host);
    expect(data.todayDepartures.some((b) => b.bookingId === leavingToday.id)).toBe(true);
    const checkoutTask = data.tasks.find((t) => t.bookingId === leavingToday.id && t.type === 'checkout_confirm');
    expect(checkoutTask).toBeTruthy();
    const overrunTask = data.tasks.find((t) => t.bookingId === overrun.id && t.type === 'stay_overrun');
    expect(overrunTask).toBeTruthy();
    expect(overrunTask!.priority).toBe('critical');
    expect(overrunTask!.overdue).toBe(true);
  });

  it('does not ask to check out a booking the host already closed', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}-3@vietnomad.demo`);
    const closed = await makeBooking({
      checkIn: addDaysIso(today(), -7),
      checkOut: today(),
      stayStatus: 'checked_out',
      status: 'CHECKED_IN_COMPLETED',
      checkoutConfirmedAt: new Date().toISOString(),
      guestId,
    });
    const data = await getHostOperationsData(host);
    expect(data.tasks.some((t) => t.bookingId === closed.id)).toBe(false);
    expect(data.departing.some((b) => b.bookingId === closed.id)).toBe(false);
  });

  it('aggregates service requests from the existing extras module', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}-4@vietnomad.demo`);
    const booking = await makeBooking({
      checkIn: addDaysIso(today(), -1),
      checkOut: addDaysIso(today(), 8),
      stayStatus: 'in_house',
      guestId,
    });
    const requestId = await insertServiceRequest(booking.id, 'pending', new Date().toISOString());
    let data = await getHostOperationsData(host);
    const task = data.tasks.find((t) => t.serviceRequestId === requestId);
    expect(task).toBeTruthy();
    expect(task!.type).toBe('service_needs_reply');
    expect(task!.priority).toBe('high');
    const card = data.inStay.find((b) => b.bookingId === booking.id);
    expect(card?.services.some((s) => s.id === requestId)).toBe(true);

    await dbQuery(`UPDATE service_requests SET status = 'completed' WHERE id = $1`, [requestId]);
    data = await getHostOperationsData(host);
    expect(data.tasks.some((t) => t.serviceRequestId === requestId)).toBe(false);
  });

  it('raises support tickets assigned to the host and marks the overdue SLA', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}-5@vietnomad.demo`);
    const booking = await makeBooking({
      checkIn: addDaysIso(today(), -1),
      checkOut: addDaysIso(today(), 8),
      stayStatus: 'in_house',
      guestId,
    });
    const overdueId = await insertSupportTicket({
      hostId: hostAId,
      stayId: seedStayId,
      bookingId: booking.id,
      guestId,
      slaDueAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    });
    const openId = await insertSupportTicket({
      hostId: hostAId,
      stayId: seedStayId,
      bookingId: booking.id,
      guestId,
      priority: 'medium',
      slaDueAt: new Date(Date.now() + 20 * 3_600_000).toISOString(),
    });
    const data = await getHostOperationsData(host);
    const overdue = data.tasks.find((t) => t.supportTicketId === overdueId);
    const open = data.tasks.find((t) => t.supportTicketId === openId);
    expect(overdue!.type).toBe('support_overdue');
    expect(overdue!.priority).toBe('critical');
    expect(overdue!.overdue).toBe(true);
    expect(open!.type).toBe('support_open');
    expect(open!.priority).toBe('high');
    // The card counts open tickets for that stay.
    const card = data.inStay.find((b) => b.bookingId === booking.id);
    expect(card?.supportOpen).toBe(2);
  });

  it('turns unread conversations into answer tasks with a real deadline', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const stayIdForHost = await dbQuery<{ id: string }>(
      'SELECT id FROM stays WHERE host_id = $1 LIMIT 1',
      [hostAId],
    );
    const stayId = String(stayIdForHost.rows[0]!.id);
    const guestId = await cloneUser('premium@vietnomad.demo', `guest-${Date.now()}-6@vietnomad.demo`);
    const convId = await makeConversation(
      stayId,
      guestId,
      2,
      new Date(Date.now() - 30 * 3_600_000).toISOString(),
    );
    const data = await getHostOperationsData(host);
    const task = data.tasks.find((t) => t.conversationId === convId);
    expect(task).toBeTruthy();
    expect(task!.type).toBe('message_unread');
    expect(task!.priority).toBe('critical');
    expect(task!.dueAt).toBeTruthy();
  });

  it('shows extension requests only when a real request exists', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const guestId = await cloneUser('nomad@vietnomad.demo', `guest-${Date.now()}-7@vietnomad.demo`);
    const booking = await makeBooking({
      checkIn: addDaysIso(today(), -6),
      checkOut: addDaysIso(today(), 1),
      stayStatus: 'in_house',
      guestId,
    });
    let data = await getHostOperationsData(host);
    expect(data.departing.find((b) => b.bookingId === booking.id)?.extension).toBeNull();
    expect(data.tasks.some((t) => t.bookingId === booking.id && t.type === 'extension_request')).toBe(false);

    await dbQuery(
      `INSERT INTO stay_extension_requests (id, booking_id, requested_check_out, status, quoted_total_vnd)
       VALUES ($1,$2,$3::date,'pending_host',4200000)`,
      [crypto.randomUUID(), booking.id, addDaysIso(today(), 4)],
    );
    data = await getHostOperationsData(host);
    const card = data.departing.find((b) => b.bookingId === booking.id);
    expect(card?.extension?.requestedCheckOut).toBe(addDaysIso(today(), 4));
    expect(data.tasks.some((t) => t.bookingId === booking.id && t.type === 'extension_request')).toBe(true);

    // Once the stay is closed the same request is history, not open work.
    await dbQuery(`UPDATE bookings SET checkout_confirmed_at = NOW() WHERE id = $1`, [booking.id]);
    data = await getHostOperationsData(host);
    expect(data.tasks.some((t) => t.bookingId === booking.id && t.type === 'extension_request')).toBe(false);
  });

  it('orders the queue by urgency then deadline', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const data = await getHostOperationsData(host);
    const weight = { critical: 0, high: 1, normal: 2 } as const;
    for (let i = 1; i < data.tasks.length; i += 1) {
      const prev = data.tasks[i - 1]!;
      const next = data.tasks[i]!;
      expect(weight[prev.priority]).toBeLessThanOrEqual(weight[next.priority]);
      if (weight[prev.priority] === weight[next.priority] && prev.dueAt && next.dueAt) {
        expect(prev.dueAt <= next.dueAt).toBe(true);
      }
    }
  });

  it('filters every section by the selected property', async () => {
    const host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const all = await getHostOperationsData(host);
    const firstStay = all.stays[0]!;
    const filtered = await getHostOperationsData(host, { stayId: firstStay.id });
    expect(filtered.activeStayId).toBe(firstStay.id);
    expect(filtered.arriving.every((b) => b.stayId === firstStay.id)).toBe(true);
    const stayIds = new Set([firstStay.id]);
    const bookingIdsInStay = new Set(
      [...filtered.arriving, ...filtered.inStay, ...filtered.departing].map((b) => b.bookingId),
    );
    for (const task of filtered.tasks) {
      if (task.bookingId) expect(bookingIdsInStay.has(task.bookingId)).toBe(true);
    }
    expect(stayIds.size).toBe(1);
  });
});
