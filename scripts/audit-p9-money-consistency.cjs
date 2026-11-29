/**
 * P9 read-only money-consistency probe.
 *
 * Takes one real booking and checks that the same three figures (online fee,
 * payable at check-in, guest total) appear identically on every surface the
 * guest / host / admin sees. Read-only: it logs in and reads pages.
 *
 * BASE=http://localhost:3000 BOOKING_CODE=VN-940218 node scripts/audit-p9-money-consistency.cjs
 */
const BASE = process.env.BASE || 'http://localhost:3000';
const CODE = process.env.BOOKING_CODE || 'VN-940218';

const ACCOUNTS = {
  guest: { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' },
  host: { email: 'host@vietnomad.demo', password: 'HostFlow!2026' },
  admin: { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' },
};

const SURFACES = [
  ['guest', '/dashboard'],
  ['host', '/host/reservations'],
  ['host', '/host/earnings'],
  ['admin', '/admin/operations/bookings'],
  ['admin', '/admin/finance'],
];

async function signIn(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  const raw = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  return raw
    .map((c) => c.split(';')[0])
    .join('; ')
    .split('; ')
    .map((pair) => {
      const [name, ...rest] = pair.split('=');
      return { name, value: rest.join('='), domain: new URL(BASE).hostname, path: '/' };
    });
}

async function main() {
  const { default: puppeteer } = await import('puppeteer-core');
  const chromium = (await import('@sparticuz/chromium')).default;

  const cookies = {};
  for (const [role, acc] of Object.entries(ACCOUNTS)) {
    cookies[role] = await signIn(acc.email, acc.password);
  }

  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    executablePath: await chromium.executablePath(),
    headless: true,
  });

  const rows = [];
  try {
    for (const [role, route] of SURFACES) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 1000 });
      await page.setCookie(...cookies[role]);
      await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle0', timeout: 60000 });
      await new Promise((r) => setTimeout(r, 1200));
      const text = await page.evaluate(() => document.body.innerText);
      const normalized = text.replace(/\./g, '').replace(/,/g, '');
      rows.push({
        role,
        route,
        hasBooking: normalized.includes(CODE),
        amounts: ['1224000', '10200000', '11424000'].map((a) => ({
          amount: a,
          present: normalized.includes(a),
        })),
        around: (() => {
          const idx = text.indexOf(CODE);
          if (idx < 0) return [];
          return text
            .slice(Math.max(0, idx - 400), idx + 700)
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 24);
        })(),
        snippet: text
          .split('\n')
          .filter((l) => l.trim())
          .slice(0, 3)
          .join(' | ')
          .slice(0, 120),
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }

  console.log(`booking ${CODE}`);
  for (const r of rows) {
    console.log(
      `${r.role.padEnd(5)} ${r.route.padEnd(30)} booking=${r.hasBooking ? 'yes' : 'NO '} ` +
        r.amounts.map((a) => `${a.amount}:${a.present ? 'y' : 'n'}`).join(' '),
    );
    if (process.env.VERBOSE) console.log('   ' + r.around.join(' ⏎ '));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
