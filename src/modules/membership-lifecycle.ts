import { dbQuery } from '@/lib/db';

/**
 * Membership expiry sweep (2026-12-06).
 *
 * Entitlement is decided at read time — `src/lib/membership.ts` turns a pass
 * whose twelve months have run out into `free` wherever it is read, so no guest
 * can keep earning reward credit or VAT-free invoices after expiry even if this
 * job never runs. What the job does is keep the *stored* row honest: an expired
 * pass left as `membership_tier = 'premium'` is a lie in every report that reads
 * the column directly (the CRM's member list, the admin guest view, anything
 * that counts members), and it is the lie that produced the bug in the first
 * place.
 *
 * What the sweep never touches: `reward_credit_vnd`. Credit already earned was
 * paid for with a completed stay, so it survives the membership — it simply
 * stops growing, because only an active pass earns it.
 */

export interface DowngradedMember {
  id: string;
  email: string;
  membershipExpiresAt: string;
  rewardCreditVnd: number;
}

export interface MembershipSweepResult {
  downgraded: number;
  members: DowngradedMember[];
}

export async function downgradeExpiredMemberships(): Promise<MembershipSweepResult> {
  const res = await dbQuery<{
    [key: string]: unknown;
    id: string;
    email: string;
    membership_expires_at: string | Date;
    reward_credit_vnd: string | number;
  }>(
    `UPDATE users
     SET membership_tier = 'free'
     WHERE membership_tier = 'premium'
       AND membership_expires_at IS NOT NULL
       AND membership_expires_at <= NOW()
     RETURNING id, email, membership_expires_at, reward_credit_vnd`
  );

  return {
    downgraded: res.rows.length,
    members: res.rows.map((row) => ({
      id: String(row.id),
      email: String(row.email),
      membershipExpiresAt:
        row.membership_expires_at instanceof Date
          ? row.membership_expires_at.toISOString()
          : String(row.membership_expires_at),
      rewardCreditVnd: Number(row.reward_credit_vnd ?? 0),
    })),
  };
}
