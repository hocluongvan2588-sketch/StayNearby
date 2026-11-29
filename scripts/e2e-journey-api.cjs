/* E2E permission + lifecycle checks for P1 journey endpoints (dev tooling).
   Run with the dev server on :3000: node scripts/e2e-journey-api.cjs */
const BASE = process.env.BASE || 'http://localhost:3000';
const BOOKING_ID = process.env.BOOKING_ID || '70000000-0000-4000-8000-000000000001';

const USERS = {
  guest: { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' },
  otherGuest: { email: 'premium@vietnomad.demo', password: 'NomadVip!2026' },
  host: { email: 'host@vietnomad.demo', password: 'HostFlow!2026' },
  admin: { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' },
};

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function login(who) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(USERS[who]),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`login failed for ${who}: ${JSON.stringify(json)}`);
  const cookie = res.headers.getSetCookie?.()?.[0] ?? res.headers.get('set-cookie');
  return String(cookie).split(';')[0];
}

async function call(cookie, path, body) {
  const res = await fetch(`${BASE}/api/bookings/${BOOKING_ID}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookie || '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, json };
}

async function main() {
  const cookies = {};
  for (const who of Object.keys(USERS)) cookies[who] = await login(who);

  let r = await call('', 'checkin', {});
  check('anonymous cannot check in', r.status === 401 || r.status === 403, `status=${r.status}`);

  r = await call(cookies.otherGuest, 'checkin', {});
  check('unrelated guest cannot check in', r.status === 403, `status=${r.status} ${r.json?.error?.message ?? ''}`);

  r = await call(cookies.guest, 'checkin', { side: 'host' });
  check('guest cannot confirm host side', r.status === 403, `status=${r.status}`);

  r = await call(cookies.host, 'checkout');
  check('cannot check out before check-in', r.status === 409, `status=${r.status} ${r.json?.error?.message ?? ''}`);

  r = await call(cookies.host, 'no-show', { note: 'x' });
  check('no-show requires a real note', r.status === 400, `status=${r.status}`);

  r = await call(cookies.otherGuest, 'arrival', { arrivalNote: 'hijack' });
  check('unrelated guest cannot edit arrival', r.status === 403, `status=${r.status}`);

  r = await call(cookies.guest, 'arrival', { expectedArrivalTime: '14:30', flightInfo: 'VN123' });
  check('guest can save arrival details', r.status === 200 && r.json?.ok === true, `status=${r.status}`);

  r = await call(cookies.guest, 'arrival', { expectedArrivalTime: '99:99' });
  check('invalid arrival time rejected', r.status === 400, `status=${r.status}`);

  r = await call(cookies.guest, 'checkin', { side: 'guest' });
  check('guest check-in confirmation', r.json?.journey?.stayStatus === 'checked_in', `st=${r.json?.journey?.stayStatus}`);

  r = await call(cookies.guest, 'checkin', { side: 'guest' });
  check('repeat guest confirmation is idempotent', r.status === 200 && r.json?.journey?.stayStatus === 'checked_in', `st=${r.json?.journey?.stayStatus}`);

  r = await call(cookies.guest, 'checkout');
  check('guest cannot check out (host action)', r.status === 403, `status=${r.status}`);

  r = await call(cookies.host, 'checkin', { side: 'host' });
  check('host handover completes check-in', r.json?.journey?.stayStatus === 'in_house', `st=${r.json?.journey?.stayStatus}`);

  r = await call(cookies.host, 'checkout');
  check('host confirms check-out', r.json?.journey?.stayStatus === 'checked_out', `st=${r.json?.journey?.stayStatus}`);

  r = await call(cookies.host, 'checkout');
  check('repeat check-out is idempotent', r.status === 200 && r.json?.journey?.stayStatus === 'checked_out', `status=${r.status}`);

  r = await call(cookies.host, 'checkin', { side: 'host' });
  check('cannot re-open a finished stay', r.status === 409, `status=${r.status}`);

  r = await call(cookies.admin, 'no-show', { note: 'Admin verified, keys unused.' });
  check('no-show blocked on finished stay', r.status === 409, `status=${r.status}`);

  const failed = results.filter((x) => !x.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
