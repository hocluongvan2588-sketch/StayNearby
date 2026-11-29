/**
 * P7 — Browser evidence for the "Những điều cần biết" rework.
 *
 * Verifies, against a live dev server + demo fixtures:
 *   · the three groups render, in the old section's place, with row icons
 *   · long content opens a modal (role=dialog) and closes with Escape
 *   · fields the host never set are simply absent (no invented defaults)
 *   · room configuration moved to Property Overview and is no longer a column
 *   · checkout shows the same policy the booking will snapshot
 *   · My Trips opens the frozen snapshot; Booking 360 shows it for ops
 *   · desktop/mobile layouts hold, in both locales
 *
 *   npm run db:reset
 *   npx tsx scripts/seed-p4-demo.ts && npx tsx scripts/seed-p5-demo.ts \
 *     && npx tsx scripts/seed-p5b-demo.ts && npx tsx scripts/seed-p7-demo.ts
 *   npm run dev            # separate terminal, then:
 *   PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
 *     node scripts/screenshot-p7-policy.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const ART = path.join(process.cwd(), 'artifacts');
const RICH = '/stays/my-khe-coastal-atelier-da-nang';
const SPARSE = '/stays/tay-ho-jade-residence-hanoi';
const GUEST = { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' };
const ADMIN = { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' };

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, email, password) {
  return page.evaluate(
    async (creds) => {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      return r.status;
    },
    { email, password },
  );
}

async function hideDevOverlay(page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });
}

async function shot(page, name) {
  await hideDevOverlay(page);
  await page.screenshot({ path: path.join(ART, name) });
  return name;
}

const overflow = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

const bodyText = (page) => page.evaluate(() => document.body.innerText);

/** Screenshot just the policy section so the evidence is not a hero shot. */
async function shotPolicies(page, name) {
  const handle = await page.evaluateHandle(() => {
    const h2 = [...document.querySelectorAll('h2')].find((el) =>
      /Things to know|Những điều cần biết/i.test(el.textContent || ''),
    );
    return h2 ? h2.closest('section') : null;
  });
  const element = handle.asElement();
  if (!element) {
    await shot(page, name);
    return name;
  }
  await page.evaluate(
    (el) => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 120 }),
    element,
  );
  await sleep(350);
  await hideDevOverlay(page);
  await page.screenshot({ path: path.join(ART, name) });
  return name;
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  const pageErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
      console.log('PAGE ERROR', String(err.message).slice(0, 200));
    });

    // ---------------- Rich policy stay (English) ----------------
    await page.goto(`${BASE}${RICH}?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(800);
    const richText = await bodyText(page);

    const hasGroups = (text) =>
      ['house rules', 'rental conditions', 'cancellation & payment'].every((h) =>
        text.toLowerCase().includes(h),
      );
    check('three policy groups render', hasGroups(richText));
    check('house rules include visitor + overnight rows', /visitors allowed/i.test(richText) && /overnight guests/i.test(richText));
    check('rental conditions show utilities', /Electricity & water billed separately/i.test(richText), 'utilities');
    check('rental conditions show the deposit in VND', /3\.000\.000 ₫|3,000,000 ₫/.test(richText));
    check('rental conditions show the cleaning schedule', /Weekly|Weekly cleaning|Regular cleaning/i.test(richText));
    check('quiet hours come from the host, not a default', /22:00 - 07:00/.test(richText));

    // The old section's third column is gone; rooms now live in Property Overview.
    const policySectionColumns = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll('h2')].find((el) =>
        /Things to know/i.test(el.textContent || ''),
      );
      const section = h2?.closest('section');
      return section
        ? {
            hasRoomOptions: /Room options|Cấu hình phòng/.test(section.innerText),
            groups: [...section.querySelectorAll('h3')].map((h) => h.textContent.trim()),
          }
        : null;
    });
    check('policy section has exactly three groups', policySectionColumns?.groups.length === 3, (policySectionColumns?.groups || []).join(' | '));
    check('room configuration is not a policy column', policySectionColumns?.hasRoomOptions === false);
    check('room configuration sits in property overview', /Room configuration/i.test(richText) && /Studio|Apartment|Loft|Villa/i.test(richText));

    // Icons: outline lucide rows, no emoji anywhere in the section.
    const iconInfo = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll('h2')].find((el) =>
        /Things to know/i.test(el.textContent || ''),
      );
      const section = h2?.closest('section');
      const svgs = section ? [...section.querySelectorAll('svg')] : [];
      const sizes = svgs.map((s) => Math.round(s.getBoundingClientRect().width));
      const strokeWidths = svgs.map((s) => getComputedStyle(s).strokeWidth);
      const text = section?.innerText || '';
      const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text);
      return { count: svgs.length, sizes, strokeWidths, emoji, text };
    });
    check('policy rows carry outline icons', iconInfo.count >= 6, `${iconInfo.count} icons`);
    check('icons are 18–20px', iconInfo.sizes.every((s) => s >= 18 && s <= 20), iconInfo.sizes.join(','));
    check('icons use 1.5px strokes', iconInfo.strokeWidths.every((w) => w === '1.5px'), iconInfo.strokeWidths.slice(0, 4).join(','));
    check('no emoji in the policy section', iconInfo.emoji === false);
    check('payment copy stays plain text (no icons in that column)', (() => {
      const parts = iconInfo.text.split(/Cancellation & payment/i);
      return parts.length > 1 && !/[\u{1F300}-\u{1FAFF}]/u.test(parts[1] || '');
    })());
    await shotPolicies(page, 'p7-01-policy-groups-desktop-en.png');

    // ---------------- Modal with the long rules ----------------
    const openButton = await page.evaluateHandle(() => {
      const h2 = [...document.querySelectorAll('h2')].find((el) =>
        /Things to know/i.test(el.textContent || ''),
      );
      const section = h2?.closest('section');
      return [...(section?.querySelectorAll('button') || [])].find((b) =>
        /Show all details/i.test(b.textContent || ''),
      );
    });
    const clicked = await page.evaluate((el) => {
      if (!el) return false;
      el.click();
      return true;
    }, openButton);
    check('long group exposes a “show all” action', clicked === true);
    await sleep(500);
    const dialog = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]');
      return el ? { text: el.innerText, label: el.getAttribute('aria-label') } : null;
    });
    check('modal opens as role=dialog', Boolean(dialog), dialog?.label || '');
    check('modal shows the full additional rules', /shoes off|balcony|Cởi giày|ban công/i.test(dialog?.text || ''));
    await shot(page, 'p7-02-policy-modal-desktop-en.png');
    await page.keyboard.press('Escape');
    await sleep(300);
    check('Escape closes the modal', (await page.$('[role="dialog"]')) === null);

    // ---------------- Mobile ----------------
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(`${BASE}${RICH}?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(800);
    check('mobile policy section has no horizontal overflow', (await overflow(page)) <= 1, `${await overflow(page)}px`);
    await shotPolicies(page, 'p7-03-policy-groups-mobile-en.png');
    await page.setViewport({ width: 1440, height: 1000 });

    // ---------------- Vietnamese copy ----------------
    // Locale is a server preference, not a query param — switch it properly.
    await page.evaluate(() =>
      fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: 'vi' }),
      }),
    );
    await page.goto(`${BASE}${RICH}`, { waitUntil: 'networkidle0' });
    await sleep(800);
    const viText = await bodyText(page);
    check('vi shows Nội quy chỗ ở', /Nội quy chỗ ở/.test(viText));
    check('vi shows Điều kiện thuê dài ngày', /Điều kiện thuê dài ngày/.test(viText));
    check('vi shows Chính sách hủy & Thanh toán', /Chính sách hủy & Thanh toán/.test(viText));
    check('vi shows the deposit with Vietnamese grouping', /3\.000\.000\s?₫/.test(viText));
    await shotPolicies(page, 'p7-04-policy-groups-desktop-vi.png');

    // ---------------- Sparse stay: nothing invented ----------------
    await page.evaluate(() =>
      fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: 'en' }),
      }),
    );
    await page.goto(`${BASE}${SPARSE}`, { waitUntil: 'networkidle0' });
    await sleep(800);
    const sparseText = await bodyText(page);
    const sparseSection = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll('h2')].find((el) =>
        /Things to know/i.test(el.textContent || ''),
      );
      return h2?.closest('section')?.innerText || '';
    });
    check('sparse stay hides utilities (host never set them)', !/Electricity & water/i.test(sparseSection));
    check('sparse stay hides the deposit', !/Refundable deposit/i.test(sparseSection));
    check('sparse stay hides visitors / overnight rows', !/Day visitors|Overnight guests/i.test(sparseSection));
    check('sparse stay still shows its real quiet hours', /23:00 - 06:00/.test(sparseSection));
    check('sparse stay has no default 22:00 quiet hours', !/22:00 - 07:00/.test(sparseText));
    await shotPolicies(page, 'p7-05-policy-sparse-desktop-en.png');

    // ---------------- Checkout shows the same policy ----------------
    await page.goto(`${BASE}${RICH}?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(900);
    const checkoutBlock = await page.evaluate(() => {
      const aside = document.querySelector('aside');
      return aside?.innerText || '';
    });
    check('checkout states the guest agrees to the rules', /agree to this stay.s house rules/i.test(checkoutBlock));
    check('checkout previews real rule lines', /Check-in after|No smoking|Pets/i.test(checkoutBlock));
    await page.evaluate(() => {
      const aside = document.querySelector('aside');
      const btn = [...(aside?.querySelectorAll('button') || [])].find((b) =>
        /Read the full house rules/i.test(b.textContent || ''),
      );
      btn?.click();
    });
    await sleep(400);
    const checkoutDialog = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]');
      return el?.innerText || '';
    });
    check('checkout policy dialog lists all three groups', hasGroups(checkoutDialog));
    await shot(page, 'p7-06-checkout-policy-dialog.png');

    // ---------------- My Trips: frozen snapshot ----------------
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    check('guest login', (await login(page, GUEST.email, GUEST.password)) === 200);
    await page.goto(`${BASE}/dashboard?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(1200);
    const tripsText = await bodyText(page);
    check('my trips shows the agreed-rules entry', /Agreed house rules/i.test(tripsText));
    const opened = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        /Agreed house rules/i.test(b.textContent || ''),
      );
      btn?.click();
      return Boolean(btn);
    });
    check('my trips snapshot opens', opened === true);
    await sleep(500);
    const tripsDialog = await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]');
      return el?.innerText || '';
    });
    check('snapshot dialog shows the frozen rules', /22:00 - 07:00/.test(tripsDialog) && /Cởi giày|shoes off/i.test(tripsDialog));
    await shot(page, 'p7-07-mytrips-policy-snapshot.png');
    await page.keyboard.press('Escape');

    // ---------------- Admin Booking 360 ----------------
    const adminPage = await browser.newPage();
    adminPage.on('pageerror', (err) => pageErrors.push(err.message));
    await adminPage.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    check('admin login', (await login(adminPage, ADMIN.email, ADMIN.password)) === 200);
    await adminPage.goto(`${BASE}/admin/operations/bookings&lang=en`, { waitUntil: 'networkidle0' });
    await sleep(1500);
    // Deep link straight to the P7 booking so the drawer content is deterministic.
    const snapshotBooking = await adminPage.evaluate(async () => {
      const r = await fetch('/api/admin/operations/bookings');
      if (!r.ok) return null;
      const list = await r.json();
      const rows = Array.isArray(list) ? list : (list.bookings ?? []);
      // Real guest bookings carry a VN- code; P4/P5 fixtures use P*- codes.
      const hit =
        rows.find((b) => /^VN-/i.test(String(b.bookingCode ?? ''))) ??
        rows.find((b) => /My Khe|An Thuong/i.test(String(b.stayTitle ?? '')));
      return hit ? String(hit.id) : rows[0] ? String(rows[0].id) : null;
    });
    check('operations list exposes a booking to inspect', Boolean(snapshotBooking), String(snapshotBooking));
    await adminPage.goto(
      `${BASE}/admin/operations/bookings?booking=${snapshotBooking}`,
      { waitUntil: 'networkidle0' },
    );
    await sleep(1600);
    const drawerText = await bodyText(adminPage);
    check('booking 360 drawer opened', /Booking\s+(VN-\d+|P\d)/i.test(drawerText));
    check('booking 360 exposes the agreed conditions', /Guest-agreed conditions/i.test(drawerText));
    check('booking 360 says whether the policy is frozen', /frozen at booking|live listing/i.test(drawerText));
    await shot(adminPage, 'p7-08-booking360-agreed-policy.png');

    check('no client-side page errors', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  } catch (err) {
    check('script completed without throwing', false, String(err.message).slice(0, 300));
    console.error(err);
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(
    path.join(ART, 'p7-policy-report.json'),
    JSON.stringify({ passed, total: results.length, results }, null, 2),
  );
  console.log(`\n${passed}/${results.length} checks passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
