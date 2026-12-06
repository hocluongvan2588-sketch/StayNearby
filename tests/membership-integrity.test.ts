/**
 * Membership integrity (2026-12-06).
 *
 * Two promises are held here:
 *  - a Nomad Pass is a *period*, not a flag. A pass whose twelve months ran out
 *    earns no reward credit, gets no VAT-free invoice, and reads as `free`
 *    everywhere — in the session, in the price a guest is quoted, and in the
 *    stored row the reports read. Credit already earned is the guest's and
 *    survives the expiry, because it was paid for with a completed stay.
 *  - a demo payment is only a demo while the platform has no way to take real
 *    money. The moment one gateway is live, an unconfigured provider is refused
 *    instead of quietly becoming a sandbox obligation a guest confirms
 *    themselves — which is how a membership, or a whole stay, could be had for
 *    nothing while real payments were being taken next to it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { loadUserById } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  effectiveMembershipTier,
  isPremiumActive,
  membershipState,
} from '@/lib/membership';
import { getAdminActorContext } from '@/modules/admin-rbac';
import { listGuestsCrm } from '@/modules/admin-bos';
import { downgradeExpiredMemberships } from '@/modules/membership-lifecycle';
import { getStayDetailBySlug } from '@/modules/catalog';
import { priceStayBooking } from '@/modules/bookings';
import {
  confirmSandboxTransaction,
  createGatewayCheckoutSession,
  getPaymentGatewayStatus,
} from '@/modules/payments';

let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'stayora-membership-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  await closeDb();
  await ensureDbReady();
});

afterAll(async () => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.VIETQR_BANK_BIN;
  delete process.env.VIETQR_ACCOUNT_NO;
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

const DEMO_MEMBER = 'nomad@vietnomad.demo';

/** The session the application would really build for this account. */
async function sessionFor(email: string): Promise<SessionUser> {
  const res = await dbQuery<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  const id = String(res.rows[0]!.id);
  const user = await loadUserById(id);
  if (!user) throw new Error(`no user ${email}`);
  return user;
}

async function setMembership(
  email: string,
  tier: 'free' | 'premium',
  expiresAt: string | null,
  opts: { vatTaxId?: string | null; rewardCreditVnd?: number } = {}
): Promise<void> {
  await dbQuery(
    `UPDATE users
     SET membership_tier = $2,
         membership_expires_at = $3::timestamptz,
         vat_tax_id = COALESCE($4, vat_tax_id),
         reward_credit_vnd = COALESCE($5, reward_credit_vnd)
     WHERE email = $1`,
    [
      email,
      tier,
      expiresAt,
      opts.vatTaxId ?? null,
      opts.rewardCreditVnd === undefined ? null : opts.rewardCreditVnd,
    ]
  );
}

const daysFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

describe('a pass is a period, not a flag', () => {
  it('reads the stored tier through its expiry', () => {
    expect(membershipState('premium', daysFromNow(10))).toBe('active');
    expect(membershipState('premium', daysFromNow(-1))).toBe('lapsed');
    expect(membershipState('free', daysFromNow(10))).toBe('free');
    expect(effectiveMembershipTier('premium', daysFromNow(-1))).toBe('free');
    expect(effectiveMembershipTier('premium', daysFromNow(1))).toBe('premium');
    expect(isPremiumActive('premium', daysFromNow(-1))).toBe(false);
  });

  it('keeps a membership that was granted with no end date', () => {
    // Every paid pass writes an expiry, so a null means a membership granted by
    // hand with no end chosen. Taking that away on a technicality would be
    // worse than the ambiguity.
    expect(membershipState('premium', null)).toBe('active');
    expect(effectiveMembershipTier('premium', null)).toBe('premium');
  });

  it('treats an unreadable expiry as the member the row claims to be', () => {
    expect(membershipState('premium', 'not-a-date')).toBe('active');
  });
});

describe('the session says which of the three states a guest is in', () => {
  it('reports an expired pass as lapsed and free, not as never bought', async () => {
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(-3));
    const lapsed = await sessionFor(DEMO_MEMBER);
    expect(lapsed.membershipTier).toBe('free');
    expect(lapsed.membershipLapsed).toBe(true);
    expect(lapsed.membershipExpiresAt).not.toBeNull();

    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(300));
    const active = await sessionFor(DEMO_MEMBER);
    expect(active.membershipTier).toBe('premium');
    expect(active.membershipLapsed).toBe(false);

    await setMembership(DEMO_MEMBER, 'free', null);
    const free = await sessionFor(DEMO_MEMBER);
    expect(free.membershipTier).toBe('free');
    expect(free.membershipLapsed).toBe(false);
  });
});

describe('an expired pass earns nothing and discounts nothing', () => {
  async function quoteFor(user: SessionUser, opts: { useRewardCredit?: boolean } = {}) {
    const stay = await getStayDetailBySlug('tay-ho-jade-residence-hanoi');
    const room = stay!.rooms[0]!;
    const pkg = room.packages[0]!;
    const priced = await priceStayBooking(user, {
      stayId: stay!.id,
      roomId: room.id,
      packageId: pkg.id,
      checkIn: '2027-07-01',
      nights: 14,
      guestsCount: 1,
      applyVatFree: true,
      useRewardCredit: opts.useRewardCredit ?? false,
      checkoutMode: 'intent',
    });
    return priced.quote;
  }

  it('gives an active member the reward credit and the VAT-free invoice', async () => {
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(300), {
      vatTaxId: 'VN0318889999',
      rewardCreditVnd: 0,
    });
    const member = await sessionFor(DEMO_MEMBER);
    const quote = await quoteFor(member);

    expect(quote.rewardCreditEarnedVnd).toBeGreaterThan(0);
    expect(quote.vatDiscountVnd).toBeGreaterThan(0);
    expect(quote.appliedPremiumRewardRate).toBeGreaterThan(0);
  });

  it('gives an expired member neither, even when the session cookie still claims premium', async () => {
    const activeSession = await sessionFor(DEMO_MEMBER);
    expect(activeSession.membershipTier).toBe('premium');

    // The pass runs out between the guest loading the page and the server
    // pricing it. The price is decided by the row, not by the cookie.
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(-1));
    const stale = { ...activeSession, membershipTier: 'premium' as const };
    const quote = await quoteFor(stale);

    expect(quote.rewardCreditEarnedVnd).toBe(0);
    expect(quote.vatDiscountVnd).toBe(0);
  });

  it('lets credit already earned still pay the online fee after the pass ends', async () => {
    // What /membership promises in writing: earning stops, the balance does not
    // disappear. A guest who is told otherwise would be told a falsehood.
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(-1), {
      vatTaxId: 'VN0318889999',
      rewardCreditVnd: 400_000,
    });
    const expired = await sessionFor(DEMO_MEMBER);
    expect(expired.membershipTier).toBe('free');
    expect(expired.rewardCreditVnd).toBe(400_000);

    const quote = await quoteFor(expired, { useRewardCredit: true });
    expect(quote.rewardCreditUsedVnd).toBeGreaterThan(0);
    expect(quote.rewardCreditEarnedVnd).toBe(0);
    expect(quote.feeOnlineVnd).toBe(quote.serviceFeeVnd - quote.rewardCreditUsedVnd);
  });
});

describe('demo money stops being money when a gateway goes live', () => {
  it('refuses an unconfigured provider instead of falling back to sandbox', async () => {
    await setMembership(DEMO_MEMBER, 'free', null);
    const member = await sessionFor(DEMO_MEMBER);

    // Nothing configured: the whole platform is a demo, and both providers
    // produce sandbox obligations a guest can confirm.
    expect(getPaymentGatewayStatus().stripeLive).toBe(false);
    expect(getPaymentGatewayStatus().vietqrLive).toBe(false);
    const demo = await createGatewayCheckoutSession(member, {
      purpose: 'membership_pass',
      provider: 'stripe',
    });
    expect(demo.mode).toBe('sandbox');

    try {
      // VietQR goes live. Stripe has no key, so choosing Stripe must be refused
      // rather than silently turned into a free membership.
      process.env.VIETQR_BANK_BIN = '970436';
      process.env.VIETQR_ACCOUNT_NO = '0318889999';
      expect(getPaymentGatewayStatus().vietqrLive).toBe(true);

      await expect(
        createGatewayCheckoutSession(member, { purpose: 'membership_pass', provider: 'stripe' })
      ).rejects.toThrow(/Stripe is not available on this platform\. Pay with VietQR instead\./);

      const live = await createGatewayCheckoutSession(member, {
        purpose: 'membership_pass',
        provider: 'vietqr',
      });
      expect(live.mode).toBe('live');

      // And the sandbox obligation created before the switch cannot be
      // confirmed by the guest any more.
      await expect(confirmSandboxTransaction(member, demo.id)).rejects.toThrow(
        /Sandbox payments are disabled now that a live payment gateway is configured\./
      );

      const stillDemo = await dbQuery<{ membership_tier: string }>(
        'SELECT membership_tier FROM users WHERE email = $1',
        [DEMO_MEMBER]
      );
      expect(stillDemo.rows[0]!.membership_tier).toBe('free');
    } finally {
      delete process.env.VIETQR_BANK_BIN;
      delete process.env.VIETQR_ACCOUNT_NO;
    }

    // Back to a platform with no gateway: the demo path works again.
    const again = await createGatewayCheckoutSession(member, {
      purpose: 'membership_pass',
      provider: 'stripe',
    });
    expect(again.mode).toBe('sandbox');
    await confirmSandboxTransaction(member, again.id);
    const paid = await dbQuery<{ membership_tier: string }>(
      'SELECT membership_tier FROM users WHERE email = $1',
      [DEMO_MEMBER]
    );
    expect(paid.rows[0]!.membership_tier).toBe('premium');
  });
});

describe('the admin member list reads the same rule', () => {
  it('stops counting a lapsed guest as premium before the sweep has run', async () => {
    // The sweep lowers the stored row once a day. Until it does, every surface
    // that reads the column directly would still call this guest a member — and
    // this list is who the owner emails.
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(-1));
    const admin = await sessionFor('admin@vietnomad.demo');
    const actor = await getAdminActorContext(admin);

    const guests = await listGuestsCrm(actor);
    const row = guests.find((g) => g.email.includes('nomad@vietnomad.demo'));
    expect(row).toBeDefined();
    expect(row!.membershipTier).toBe('free');
    expect(row!.membershipExpiresAt).not.toBeNull();

    const premiumOnly = await listGuestsCrm(actor, { tier: 'premium' });
    expect(premiumOnly.some((g) => g.email.includes('nomad@vietnomad.demo'))).toBe(false);

    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(300));
    const activeOnly = await listGuestsCrm(actor, { tier: 'premium' });
    expect(
      activeOnly.find((g) => g.email.includes('nomad@vietnomad.demo'))?.membershipTier
    ).toBe('premium');
  });
});

describe('the daily sweep keeps the stored row honest', () => {
  it('lowers an expired pass, leaves an active one and keeps earned credit', async () => {
    await setMembership(DEMO_MEMBER, 'premium', daysFromNow(-2), { rewardCreditVnd: 750_000 });
    await setMembership('premium@vietnomad.demo', 'premium', daysFromNow(200));

    const first = await downgradeExpiredMemberships();
    expect(first.downgraded).toBeGreaterThanOrEqual(1);
    expect(first.members.some((m) => m.email === DEMO_MEMBER)).toBe(true);

    const rows = await dbQuery<{ email: string; membership_tier: string; reward_credit_vnd: string | number }>(
      `SELECT email, membership_tier, reward_credit_vnd FROM users
       WHERE email IN ($1, $2)`,
      [DEMO_MEMBER, 'premium@vietnomad.demo']
    );
    const expired = rows.rows.find((r) => r.email === DEMO_MEMBER)!;
    const active = rows.rows.find((r) => r.email === 'premium@vietnomad.demo')!;

    // The tier is corrected; the credit the guest already earned is not touched.
    expect(expired.membership_tier).toBe('free');
    expect(Number(expired.reward_credit_vnd)).toBe(750_000);
    expect(active.membership_tier).toBe('premium');

    // Running it again finds nothing new to lower.
    const second = await downgradeExpiredMemberships();
    expect(second.members.some((m) => m.email === DEMO_MEMBER)).toBe(false);
  });
});
