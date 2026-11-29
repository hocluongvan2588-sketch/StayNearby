/**
 * Render the nine journey emails for the demo booking into artifacts/emails.
 * Used for the P3 review screenshots; no email is sent and no row is written.
 *
 *   npx tsx scripts/render-journey-emails.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dbQuery } from '@/lib/db';
import {
  MILESTONE_ORDER,
  buildMilestoneEmail,
  type MilestoneKind,
} from '@/modules/journey-notifications';

async function main() {
  const outDir = join(process.cwd(), 'artifacts', 'emails');
  mkdirSync(outDir, { recursive: true });

  const res = await dbQuery<Record<string, unknown>>(
    `SELECT b.id, b.booking_code, b.check_in, b.check_out, b.nights, b.status,
            b.booking_status, b.stay_status, b.guest_id,
            b.guest_checkin_confirmed_at, b.checkout_confirmed_at, b.no_show_reported_at,
            s.id AS stay_id, s.slug AS stay_slug, s.title_en, s.title_vi, s.timezone,
            s.exact_address, s.checkin_instructions_en, s.checkin_instructions_vi,
            s.destination_id, d.slug AS destination_slug,
            d.name_en AS destination_name_en, d.name_vi AS destination_name_vi,
            g.full_name AS guest_name, g.email AS guest_email, g.preferred_locale AS guest_locale,
            hu.full_name AS host_name, s.host_whatsapp,
            b.pay_at_checkin_vnd, b.guest_total_vnd
     FROM bookings b
     JOIN stays s ON s.id = b.stay_id
     LEFT JOIN destinations d ON d.id = s.destination_id
     JOIN users g ON g.id = b.guest_id
     JOIN users hu ON hu.id = s.host_id
     WHERE b.booking_code = 'VN-940218'
     LIMIT 1`,
  );
  const row = res.rows[0];
  if (!row) throw new Error('Demo booking VN-940218 not found. Run npm run db:seed first.');

  for (const locale of ['vi', 'en'] as const) {
    for (const kind of MILESTONE_ORDER) {
      const email = await buildMilestoneEmail(kind as MilestoneKind, {
        ...(row as Record<string, unknown>),
        guest_locale: locale,
      } as never);
      const file = join(outDir, `${kind}-${locale}.html`);
      writeFileSync(file, email.html, 'utf8');
      console.log(`${file} · ${email.subject}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
