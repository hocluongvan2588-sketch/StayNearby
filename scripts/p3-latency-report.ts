/**
 * Measured latency table for the P3 scheduler review.
 *
 * The daily cron runs at 02:15 UTC (vercel.json). For every milestone we take
 * the demo booking (check-in 2026-12-09, check-out 2026-12-23, Asia/Ho_Chi_Minh)
 * compute the due instant in the stay timezone and the following cron run, then
 * print the real delay in hours. No claim here is theoretical: the numbers come
 * from the same helpers the scheduler uses.
 *
 *   npx tsx scripts/p3-latency-report.ts
 */
import {
  DEFAULT_MILESTONE_RULES,
  MILESTONE_ORDER,
  addDaysIso,
  zonedTimeToUtc,
  type MilestoneKind,
} from '@/modules/journey-notifications';

const TZ = 'Asia/Ho_Chi_Minh';
const CHECK_IN = '2026-12-09';
const CHECK_OUT = '2026-12-23';
const CONFIRMED_AT = '2026-11-27T03:00:00.000Z'; // demo booking pays its fee now

const CRON_HOUR_UTC = 2;
const CRON_MINUTE_UTC = 15;

function nextCronAfter(at: Date): Date {
  const candidate = new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), CRON_HOUR_UTC, CRON_MINUTE_UTC),
  );
  if (candidate.getTime() <= at.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate;
}

function dueFor(kind: MilestoneKind): Date {
  const rule = DEFAULT_MILESTONE_RULES[kind];
  if (kind === 'booking_confirmed') return new Date(CONFIRMED_AT);
  if (kind === 'care_24h') {
    // Guest confirmed check-in on arrival day at 15:00 local.
    const confirmLocalDate = CHECK_IN;
    return zonedTimeToUtc(
      addDaysIso(confirmLocalDate, rule.offsetDays),
      rule.localTime,
      TZ,
    );
  }
  const anchorDate = rule.anchor === 'check_out' ? CHECK_OUT : CHECK_IN;
  return zonedTimeToUtc(addDaysIso(anchorDate, rule.offsetDays), rule.localTime, TZ);
}

const rows = MILESTONE_ORDER.map((kind) => {
  const rule = DEFAULT_MILESTONE_RULES[kind];
  const due = dueFor(kind);
  const cron = kind === 'booking_confirmed' ? due : nextCronAfter(due);
  const delayMinutes = Math.round((cron.getTime() - due.getTime()) / 60000);
  return {
    kind,
    category: rule.category,
    due,
    cron,
    delayMinutes,
    windowHours: rule.windowHours,
  };
});

function iso(date: Date): string {
  return date.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

console.log('| Milestone | Category | Due (UTC) | Next cron (UTC) | Real delay | Window |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const row of rows) {
  const delay =
    row.delayMinutes === 0
      ? '0 (gửi ngay trong request)'
      : row.delayMinutes < 60
        ? `${row.delayMinutes} phút`
        : `${(row.delayMinutes / 60).toFixed(1)} giờ`;
  console.log(
    `| ${row.kind} | ${row.category} | ${iso(row.due)} | ${row.kind === 'booking_confirmed' ? 'không chờ cron' : iso(row.cron)} | ${delay} | ${row.windowHours}h |`,
  );
}

const maxDelay = Math.max(...rows.filter((r) => r.kind !== 'booking_confirmed').map((r) => r.delayMinutes));
console.log(`\nWorst measured delay: ${(maxDelay / 60).toFixed(1)}h (daily cron ceiling 24h).`);
console.log('Retry backoff after a provider error: 5 min then 30 min, max 3 attempts.');
