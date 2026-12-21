// The real app (js/db.js and the real Firebase SDK) against the Firebase emulators, with the security rules on.
// It seeds a centre the size of STC (15 courses, 420 weekly periods, 20 trainees per course, attendance since
// September 2025), signs in as each role, opens every page and counts the document reads each one costs.
//   npm run test:emulator           (starts the Auth + Firestore emulators, runs this, stops them)
// Writes the read counts to /tmp/stc-reads.json and prints a table. Fails on any page error or denied read.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, writeBatch, Timestamp, setLogLevel } from 'firebase/firestore';
import { createRequire } from 'node:module';

// Playwright for Node (npm install --no-save playwright && npx playwright install chromium, if it is missing).
const { chromium } = createRequire(import.meta.url)('playwright');

setLogLevel('silent');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROJECT = 'demo-stc';
const AUTH = 'http://127.0.0.1:9099';
const PORT = 8766;
const PASSWORD = 'secret123';

// ---------- seed ----------
const SECTIONS = ['electrical', 'mechanical-1', 'mechanical-2', 'civil', 'academic', 'paramedical', 'commercial'];
const PERIODS = [['07:40', '08:30'], ['08:30', '09:20'], ['09:20', '10:10'], ['10:10', '11:00'], ['11:20', '12:10'], ['12:10', '13:00'], ['13:00', '14:00']]
  .map(([start, end], i) => ({ period: i + 1, start, end }));
const COURSES = Array.from({ length: 15 }, (_, i) => ({ code: `C${String(i + 1).padStart(2, '0')}`, sectionId: SECTIONS[i % SECTIONS.length] }));
const INSTRUCTORS = Array.from({ length: 60 }, (_, i) => ({ id: `ins-${i + 1}`, name: `Instructor ${i + 1}`, sectionId: SECTIONS[i % SECTIONS.length] }));

function beirutDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function dayStartOf(date) { // Beirut midnight; Beirut is UTC+2 in winter and UTC+3 in summer
  const [y, m, d] = date.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const hours = Number(probe.toLocaleString('en-US', { timeZone: 'Asia/Beirut', timeZoneName: 'shortOffset' }).match(/GMT([+-]\d+)/)[1]);
  return Timestamp.fromMillis(Date.UTC(y, m - 1, d) - hours * 3600e3);
}
const weekday = (date) => { const w = new Date(`${date}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
function schoolDays(from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (weekday(d) <= 4) out.push(d);
  }
  return out;
}

async function seed(env, today) {
  const ops = [];
  const put = (path, data) => ops.push([path, data]);
  put('meta/settings', { periods: PERIODS, rooms: ['R1', 'R2', 'R3'], trackingFrom: '2025-09-01' });
  SECTIONS.forEach((id, i) => put(`sections/${id}`, { name: id, order: i }));
  INSTRUCTORS.forEach((x) => put(`instructors/${x.id}`, { name: x.name, sectionId: x.sectionId, timetableSection: '', phone: '', placeholder: false }));
  COURSES.forEach((c, ci) => {
    const slots = [];
    for (let day = 1; day <= 4; day++) for (let p = 1; p <= 7; p++) {
      const ins = INSTRUCTORS[(ci * 4 + day + p) % INSTRUCTORS.length];
      slots.push({ day, period: p, subject: `Subject ${p}`, instructorId: ins.id, instructor: ins.name, room: `R${(ci % 3) + 1}` });
    }
    c.slots = slots;
    put(`courses/${c.code}`, { code: c.code, name: `Course ${c.code}`, level: 'TS1', sectionId: c.sectionId, timetableSection: '', whatsappGroup: '', slots, instructorIds: [...new Set(slots.map((s) => s.instructorId))].sort() });
    for (let t = 1; t <= 20; t++) put(`trainees/${c.code}-t${t}`, { courseCode: c.code, name: `Trainee ${c.code}-${t}`, code: `${c.code}${100 + t}`, phone: '', status: 'active' });
  });
  // Attendance since September 2025 (last academic year and this one), check-ins and DSRs this month.
  const yesterday = schoolDays('2025-09-01', today).filter((d) => d < today);
  for (const date of yesterday) {
    for (const c of COURSES) {
      const daily = Object.fromEntries(Array.from({ length: 20 }, (_, t) => [`${c.code}-t${t + 1}`, t === 0 ? 'U' : 'P']));
      put(`attendance/${c.code}_${date}`, { courseCode: c.code, date, dayStart: dayStartOf(date), daily, periods: {} });
    }
    for (const s of SECTIONS) put(`dsr/${date}_${s}`, { date, sectionId: s, situation: 'Normal' });
  }
  for (const date of schoolDays(`${today.slice(0, 7)}-01`, today)) {
    for (const c of COURSES) for (const s of c.slots.filter((x) => x.day === weekday(date) && (date < today || x.period <= 2))) {
      put(`checkins/${date}_${c.code}_${s.period}`, { date, dayStart: dayStartOf(date), courseCode: c.code, period: s.period, instructorId: s.instructorId, uid: 'seed', status: 'P' });
    }
  }
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (let i = 0; i < ops.length; i += 450) {
      const b = writeBatch(db);
      for (const [p, d] of ops.slice(i, i + 450)) b.set(doc(db, p), d);
      await b.commit();
    }
  });
  return ops.length;
}

async function authUser(email) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  const { localId } = await r.json();
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId, emailVerified: true }),
  });
  return localId;
}

// ---------- static server; the Firebase SDK comes from node_modules instead of gstatic ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/json' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try { const body = await readFile(join(ROOT, p)); res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});

// ---------- run ----------
const today = beirutDate();
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
console.log(`seeding the emulator (today ${today}, Beirut)…`);
console.log(`  ${await seed(env, today)} documents`);

const people = {
  admin: { email: 'admin@stc.test', role: 'admin', sectionId: '', instructorId: '' },
  senior: { email: 'senior@stc.test', role: 'senior', sectionId: 'electrical', instructorId: 'ins-1' },
  instructor: { email: 'teacher@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ins-8' },
  principal: { email: 'principal@stc.test', role: 'staff', staffTitle: 'Principal', sectionId: '', instructorId: '' },
};
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const b = writeBatch(db);
  for (const [k, u] of Object.entries(people)) {
    u.uid = await authUser(u.email);
    b.set(doc(db, `users/${u.uid}`), { name: k, phone: '', staffTitle: '', ...u });
  }
  b.set(doc(db, 'meta/bootstrap'), { adminUid: people.admin.uid });
  b.set(doc(db, 'sections/electrical'), { name: 'electrical', order: 0, seniorEmail: people.senior.email, seniorName: 'senior' });
  await b.commit();
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const browser = await chromium.launch();
const results = [];
const problems = [];

// Pages to measure for each role: [label, hash, optional action that makes the page load its data]
const show = (tab) => async (pg) => { if (tab) await pg.click(`.tabs button:has-text("${tab}")`); await pg.click('button:has-text("Show")'); };
const PAGES = {
  admin: [
    ['Live board', '#/board'], ['Daily report', '#/daily'], ['Courses', '#/courses'], ['Course page', '#/course/C01'],
    ['Schedules', '#/schedules'], ['Reports: monthly', '#/reports', show('Monthly attendance')],
    ['Reports: annual', '#/reports', show('Annual attendance')], ['Reports: instructors', '#/reports', show('Instructor attendance')],
    ['Reports: section summary', '#/reports', show('Section summary')], ['People', '#/people'], ['Admin', '#/admin'], ['Profile', '#/profile'],
  ],
  senior: [
    ['Live board', '#/board'], ['Daily report', '#/daily'], ['Courses', '#/courses'], ['Attendance (today)', `#/attendance/C01/${today}`],
    ['Reports: monthly', '#/reports', show('Monthly attendance')], ['Reports: instructors', '#/reports', show('Instructor attendance')],
    ['Reports: section summary', '#/reports', show('Section summary')], ['People', '#/people'],
  ],
  instructor: [['My sessions', '#/today'], ['Courses', '#/courses'], ['Course page', '#/course/C01'], ['Profile', '#/profile']],
  principal: [['Live board', '#/board'], ['Daily report', '#/daily'], ['Reports: section summary', '#/reports', show('Section summary')]],
};

async function settle(pg) { // wait until no new reads arrive for 1.5 s
  let last = -1;
  for (let i = 0; i < 60; i++) {
    const n = await pg.evaluate(() => window.__reads?.total ?? 0);
    if (n === last) return;
    last = n;
    await pg.waitForTimeout(1500);
  }
}

for (const [who, u] of Object.entries(people)) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
  pg.on('console', (m) => { if (m.type() === 'error') problems.push(`${who}: ${m.text()}`); });
  // Firebase SDK: serve the npm copy (same version) instead of the CDN.
  await ctx.route('https://www.gstatic.com/firebasejs/11.10.0/*', (r) =>
    r.fulfill({ path: join(ROOT, 'node_modules/firebase', new URL(r.request().url()).pathname.split('/').pop()), contentType: 'text/javascript' }));
  await pg.goto(`http://127.0.0.1:${PORT}/public/index.html?emulator`);
  await pg.fill('input[type=email]', u.email);
  await pg.fill('input[type=password]', PASSWORD);
  await pg.click('button:has-text("Sign in")');
  await pg.waitForSelector('nav.nav');
  await settle(pg);
  results.push({ who, page: 'Sign in (loads the centre)', reads: await pg.evaluate(() => window.__reads.total), by: await pg.evaluate(() => ({ ...window.__reads.by })) });
  for (const [label, hash, act] of PAGES[who]) {
    await pg.evaluate(() => { window.__reads.total = 0; window.__reads.by = {}; });
    await pg.evaluate((x) => { location.hash = x; }, hash);
    await pg.waitForTimeout(300);
    if (act) await act(pg);
    await settle(pg);
    const r = await pg.evaluate(() => ({ total: window.__reads.total, by: { ...window.__reads.by } }));
    const err = await pg.locator('.card.err').count();
    if (err) problems.push(`${who} ${label}: ${await pg.locator('.card.err').first().innerText()}`);
    results.push({ who, page: label, reads: r.total, by: r.by });
  }
  await ctx.close();
}
await browser.close();
server.close();
await env.cleanup();

writeFileSync('/tmp/stc-reads.json', JSON.stringify(results, null, 1));
console.log('\nDocument reads per page (seeded centre: 15 courses, 300 trainees, attendance since Sept 2025)');
for (const r of results) {
  console.log(`${r.who.padEnd(10)} ${r.page.padEnd(28)} ${String(r.reads).padStart(6)}   ${Object.entries(r.by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
}
if (problems.length) { console.error('\nProblems:\n' + [...new Set(problems)].join('\n')); process.exit(1); }
console.log('\nNo page errors, no denied reads.');
