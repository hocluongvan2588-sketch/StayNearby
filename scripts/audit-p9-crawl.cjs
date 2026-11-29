/**
 * P9 read-only audit crawl.
 *
 * Signs in as guest / host / admin against the local dev server, walks every
 * primary surface in EN and VI, and records objective signals:
 *   - HTTP status (guards: a signed-in user must not see a login wall)
 *   - page errors and console errors
 *   - <html lang>
 *   - images missing alt, buttons/links without an accessible name
 *   - horizontal overflow at 390px
 *   - English leaking onto a VI page (a small allow-list of strings that are
 *     UI chrome, never content)
 *
 * Usage: BASE=http://localhost:3000 LD_LIBRARY_PATH=... node scripts/audit-p9-crawl.js
 * Writes artifacts/p9-crawl.json. No writes to the database.
 */
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT_DIR = path.join(process.cwd(), 'artifacts');
const OUT_FILE = path.join(OUT_DIR, 'p9-crawl.json');

const ACCOUNTS = {
  guest: { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' },
  host: { email: 'host@vietnomad.demo', password: 'HostFlow!2026' },
  admin: { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' },
};

// route, role required (null = anonymous)
const PAGES = [
  ['/', null],
  ['/stays', null],
  ['/stays?destination=hanoi', null],
  ['/stays/cam-chau-lantern-garden-villa-hoi-an', null],
  ['/deals', null],
  ['/community', null],
  ['/guides', null],
  ['/guides/visa', null],
  ['/membership', null],
  ['/list-your-stay', null],
  ['/login', null],
  ['/register', null],
  ['/destinations/hanoi', null],
  ['/robots.txt', null],
  ['/sitemap.xml', null],
  ['/dashboard', 'guest'],
  ['/care/00000000-0000-4000-8000-000000000000', 'guest'],
  ['/host', 'host'],
  ['/host/listings', 'host'],
  ['/host/listings/create', 'host'],
  ['/host/reservations', 'host'],
  ['/host/calendar', 'host'],
  ['/host/earnings', 'host'],
  ['/host/insights', 'host'],
  ['/host/messages', 'host'],
  ['/host/reviews', 'host'],
  ['/host/settings', 'host'],
  ['/host/help', 'host'],
  ['/admin', 'admin'],
  ['/admin/operations/listings', 'admin'],
  ['/admin/operations/bookings', 'admin'],
  ['/admin/operations/reviews', 'admin'],
  ['/admin/operations/support', 'admin'],
  ['/admin/operations/trust-safety', 'admin'],
  ['/admin/finance', 'admin'],
  ['/admin/finance/refunds', 'admin'],
  ['/admin/crm/hosts', 'admin'],
  ['/admin/crm/guests', 'admin'],
  ['/admin/system/audit-logs', 'admin'],
  ['/admin/system/settings', 'admin'],
  ['/admin/workspace/tasks', 'admin'],
];

const DEV_NOISE = /cannot have a negative time stamp/;
// next dev serves React's development build, which needs eval(); the
// production CSP has no 'unsafe-eval' and production React never calls it.
const DEV_CONSOLE_NOISE = /eval\(\) is not supported in this environment/;

async function signIn(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login failed for ${email}: ${res.status}`);
  const raw = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  const cookie = raw.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`no session cookie for ${email}`);
  return cookie;
}

async function main() {
  const { default: puppeteer } = await import('puppeteer-core');
  const chromium = (await import('@sparticuz/chromium')).default;

  const cookies = {};
  for (const [role, acc] of Object.entries(ACCOUNTS)) {
    const c = await signIn(acc.email, acc.password);
    cookies[role] = c.split('; ').map((pair) => {
      const [name, ...rest] = pair.split('=');
      return { name, value: rest.join('='), domain: new URL(BASE).hostname, path: '/' };
    });
  }

  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    executablePath: await chromium.executablePath(),
    headless: true,
  });

  const results = [];
  try {
    for (const [route, role] of PAGES) {
      for (const locale of ['en', 'vi']) {
        const page = await browser.newPage();
        await page.setViewport({ width: 390, height: 844 });
        const pageErrors = [];
        const consoleErrors = [];
        page.on('pageerror', (err) => {
          if (DEV_NOISE.test(err.message)) return;
          pageErrors.push(String(err.message).slice(0, 300));
        });
        page.on('console', (msg) => {
          if (msg.type() !== 'error') return;
          const t = String(msg.text());
          if (DEV_CONSOLE_NOISE.test(t)) return;
          if (t.startsWith('Failed to load resource')) return; // recorded via status
          consoleErrors.push(t.slice(0, 300));
        });
        if (role) await page.setCookie(...cookies[role]);
        await page.setCookie({
          name: 'vn_locale',
          value: locale,
          domain: new URL(BASE).hostname,
          path: '/',
        });

        let status = 0;
        try {
          const resp = await page.goto(`${BASE}${route}`, {
            waitUntil: 'domcontentloaded',
            timeout: 45000,
          });
          status = resp ? resp.status() : 0;
          await new Promise((r) => setTimeout(r, 700));
        } catch (err) {
          results.push({ route, locale, role, status: -1, fatal: String(err).slice(0, 200) });
          await page.close();
          continue;
        }

        const probe = await page.evaluate(() => {
          const htmlLang = document.documentElement.getAttribute('lang');
          const imgs = [...document.querySelectorAll('img')];
          const noAlt = imgs.filter((i) => !i.hasAttribute('alt')).map((i) => i.src.slice(-60));
          const clickables = [
            ...document.querySelectorAll('button, a[href], [role="button"]'),
          ];
          const unnamedEls = clickables.filter((el) => {
            const text = (el.textContent || '').trim();
            const label =
              el.getAttribute('aria-label') || el.getAttribute('title') || '';
            const hasImgAlt = [...el.querySelectorAll('img')].some((i) =>
              (i.getAttribute('alt') || '').trim()
            );
            return !text && !label && !hasImgAlt;
          });
          const unnamed = unnamedEls.length;
          const overflow =
            document.documentElement.scrollWidth - document.documentElement.clientWidth;
          const bodyLen = document.body.innerText.trim().length;
          return {
            htmlLang,
            imgs: imgs.length,
            noAlt: noAlt.length,
            noAltSample: noAlt.slice(0, 3),
            unnamed,
            unnamedSample: unnamedEls.slice(0, 2).map((el) => el.outerHTML.slice(0, 120)),
            overflow,
            bodyLen,
            title: document.title.slice(0, 120),
          };
        });

        // English chrome that should never appear on a VI page.
        const text = await page.evaluate(() => document.body.innerText);
        const leaks = [];
        if (locale === 'vi') {
          const probes = [
            'per night',
            'Check availability',
            'Book now',
            'House rules',
            'Things to know',
            'Cancellation policy',
            'Show all photos',
            'Nightly rate',
          ];
          for (const p of probes) if (text.includes(p)) leaks.push(p);
        }

        results.push({ route, locale, role, status, ...probe, leaks, pageErrors, consoleErrors });
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));

  const problems = results.filter(
    (r) =>
      r.status >= 400 ||
      r.status === -1 ||
      r.pageErrors?.length ||
      r.consoleErrors?.length ||
      r.bodyLen < 40 ||
      r.overflow > 2 ||
      r.unnamed > 0 ||
      r.noAlt > 0 ||
      (r.locale === 'vi' && r.leaks?.length)
  );
  console.log(`crawled ${results.length} page/role/locale combinations`);
  console.log(`${problems.length} with at least one signal`);
  for (const p of problems) {
    console.log(
      JSON.stringify({
        route: p.route,
        locale: p.locale,
        role: p.role,
        status: p.status,
        bodyLen: p.bodyLen,
        overflow: p.overflow,
        unnamed: p.unnamed,
        unnamedSample: p.unnamedSample,
        noAlt: p.noAlt,
        leaks: p.leaks,
        pageErrors: p.pageErrors?.slice(0, 2),
        consoleErrors: p.consoleErrors?.slice(0, 2),
      })
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
