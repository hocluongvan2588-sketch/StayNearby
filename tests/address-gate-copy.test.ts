/**
 * The booking-locked email is sent at the exact moment the member dashboard
 * unlocks `stays.exact_address` (`unlockAddress` in modules/bookings.ts fires on
 * RESERVED_LOCKED). It used to tell the guest the opposite — "Door instructions
 * arrive on check-in day" and "the exact address and door code are shared on
 * check-in day, to keep the property private" — so the guest's first read after
 * paying was that the address was still withheld from them.
 *
 * This drives the real dispatcher with a stubbed transaction and a stubbed
 * Resend call, and asserts on the HTML the guest actually receives. No DB: the
 * dispatcher only issues one SELECT and three INSERTs through the tx it is given.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

process.env.RESEND_API_KEY = 're_test_address_gate';
process.env.RESEND_FROM_EMAIL = 'VietNomad Stays <bookings@vietnomad.test>';
delete process.env.ADMIN_ALERT_WEBHOOK_URL;

const { dispatchBookingLockedNotifications } = await import('@/modules/notifications');

const GUEST_EMAIL = 'guest@vietnomad.test';
const HOST_EMAIL = 'host@vietnomad.test';
const STREET = '18 Xuan Dieu Alley 31, Quang An, Tay Ho, Hanoi';

/** Any phrasing that defers the address past the locked-night moment. */
const LATER_REVEAL =
  /on arrival day|on check-in day|door instructions arrive|closer to your arrival|arrive closer/i;

const bookingRow = {
  id: 'booking-locked-1',
  booking_code: 'VN-LOCK01',
  check_in: '2027-03-01',
  check_out: '2027-03-08',
  nights: 7,
  guests_count: 2,
  booking_fee_online_vnd: 2_988_000,
  pay_at_checkin_vnd: 24_000_000,
  guest_total_vnd: 26_988_000,
  applied_service_fee_rate: 0.12,
  stay_title: 'Tay Ho Jade Lake Residence',
  exact_address: STREET,
  checkin_instructions_en: 'Smart lock PIN 4412, gate code 08.',
  wifi_download_mbps: 465,
  wifi_upload_mbps: 465,
  wifi_jitter_ms: 3,
  verification_tier: 'SPEEDTEST_PROOF',
  speedtest_proof_url: null,
  host_whatsapp: '+84905112889',
  room_name: 'Lake View Suite',
  guest_name: 'Nomad Guest',
  guest_email: GUEST_EMAIL,
  host_name: 'Linh Tran',
  host_email: HOST_EMAIL,
};

/** One SELECT for the booking, three INSERTs into booking_notifications. */
function stubTx() {
  const inserts: string[][] = [];
  const tx = {
    query: async (sql: string, params: unknown[]) => {
      if (/FROM bookings/i.test(sql)) return { rows: [bookingRow] };
      inserts.push(params.map((p) => String(p)));
      return { rows: [] };
    },
  };
  return { tx, inserts };
}

interface SentEmail {
  to: string;
  subject: string;
  html: string;
}

async function dispatchAndCapture(): Promise<{ sent: SentEmail[]; inserts: string[][] }> {
  const sent: SentEmail[] = [];
  const fetchMock = vi.fn(async (_url: string, init: { body?: string }) => {
    const body = JSON.parse(init.body ?? '{}') as {
      to?: string[];
      subject?: string;
      html?: string;
    };
    sent.push({ to: body.to?.[0] ?? '', subject: body.subject ?? '', html: body.html ?? '' });
    return { ok: true, status: 200 } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);

  const { tx, inserts } = stubTx();
  await dispatchBookingLockedNotifications(tx as never, bookingRow.id);
  vi.unstubAllGlobals();
  return { sent, inserts };
}

describe('booking-locked email — the moment the address unlocks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not promise the address later', async () => {
    const { sent } = await dispatchAndCapture();
    const guest = sent.find((e) => e.to === GUEST_EMAIL);
    expect(guest, 'the guest email was not sent').toBeDefined();
    expect(guest!.html).not.toMatch(LATER_REVEAL);
    expect(guest!.subject).toBe('[VN-LOCK01] Confirmed: Tay Ho Jade Lake Residence');
  });

  it('sends the guest to the trip page, where the address already is', async () => {
    const { sent } = await dispatchAndCapture();
    const guest = sent.find((e) => e.to === GUEST_EMAIL)!;
    expect(guest.html).toMatch(/trip page/i);
    expect(guest.html).toMatch(/dates are locked/i);
  });

  it('still keeps the street address out of the email body', async () => {
    // The dashboard is the one place the address is shown; the email only says
    // where to find it. Email is a weaker channel than a signed-in page.
    const { sent } = await dispatchAndCapture();
    for (const email of sent) {
      expect(email.html, `${email.to} leaked the street address`).not.toContain(STREET);
    }
  });

  it('keeps the privacy reason, aimed at the public listing rather than the guest', async () => {
    const { sent } = await dispatchAndCapture();
    const guest = sent.find((e) => e.to === GUEST_EMAIL)!;
    expect(guest.html).toMatch(/off the public listing/i);
  });

  it('records the guest notification as the booking_confirmed milestone', async () => {
    const { inserts } = await dispatchAndCapture();
    expect(inserts).toHaveLength(3); // guest email, host email, admin webhook
    const guestRecord = inserts.find((params) => params.includes(GUEST_EMAIL));
    expect(guestRecord).toBeDefined();
    expect(guestRecord).toContain('booking_confirmed');
  });
});
