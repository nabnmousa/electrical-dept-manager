import * as db from '../db.js';
import { h, mount, busy, toast, beirut, monthDays, weekdayOf, fmtDate, pct, byName, dayStart, DAY_NAMES } from '../util.js';
import { S, manages, isAdmin, isStaff, sectionName, instructorName, slotsOn, course, situationsOf, countedAttendance, mySectionOnly } from '../state.js';
import { download } from '../xl.js';

let tab = 'monthly';
const thisMonth = () => beirut().date.slice(0, 7);
function academicYearOf(dateStr) { const [y, m] = dateStr.split('-').map(Number); return m >= 9 ? y : y - 1; }

export async function renderReports(main) {
  const out = h('div');
  const tabs = [['monthly', 'Monthly attendance'], ['annual', 'Annual attendance'], ['instructors', 'Instructor attendance'], ['summary', 'Section summary']];
  const only = mySectionOnly();
  const managed = S.courses.filter((c) => (only ? c.sectionId === only : manages(c.code) || isStaff()));
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Reports')),
    h('div', { class: 'tabs' }, tabs.map(([id, label]) => h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; renderReports(main); } }, label))),
    out);
  if (!managed.length) { mount(out, h('div', { class: 'card' }, 'No courses in your section yet.')); return; }
  if (tab === 'monthly') monthly(out, managed);
  else if (tab === 'annual') annual(out, managed);
  else if (tab === 'instructors') instructors(out, managed);
  else summary(out, managed);
}

const courseSelect = (list, value) => h('select', null, list.map((c) => h('option', { value: c.code, selected: c.code === value }, `${c.code} – ${c.name}`)));

// Attendance as counted: days set OFF on the Daily report are left out, and on Riot days U counts as S.
async function loadCourse(code) {
  const [trainees, att, sits] = await Promise.all([
    db.list('trainees', [['courseCode', '==', code]]),
    db.list('attendance', [['courseCode', '==', code]]),
    situationsOf(course(code)?.sectionId || ''),
  ]);
  return { trainees: trainees.sort(byName), att: countedAttendance(att, sits).sort((a, b) => a.date.localeCompare(b.date)) };
}

// Counts for one trainee over a set of attendance days.
function tally(tid, days) {
  const n = { P: 0, S: 0, U: 0, pS: 0, pU: 0 };
  for (const d of days) {
    const v = d.daily?.[tid];
    if (v) n[v]++;
    for (const m of Object.values(d.periods || {})) { if (m[tid] === 'S') n.pS++; if (m[tid] === 'U') n.pU++; }
  }
  n.days = n.P + n.S + n.U;
  return n;
}

// ---------- monthly ----------
function monthly(out, list) {
  const cs = courseSelect(list, list[0].code);
  const month = h('input', { type: 'month', value: thisMonth() });
  const res = h('div');
  const run = h('button', { class: 'primary' }, 'Show');
  run.addEventListener('click', () => busy(run, async () => {
    const c = course(cs.value);
    const { trainees, att } = await loadCourse(c.code);
    const days = att.filter((a) => a.date.startsWith(month.value));
    const people = trainees.filter((t) => t.status !== 'inactive' || days.some((d) => d.daily?.[t.id]));
    const head = ['#', 'Trainee', 'Code', ...days.map((d) => d.date.slice(8)), 'P', 'S', 'U', 'Period S', 'Period U', 'Present %', 'U %'];
    const body = people.map((t, i) => {
      const n = tally(t.id, days);
      return [i + 1, t.name, t.code || '', ...days.map((d) => {
        const v = d.daily?.[t.id] || '';
        const per = Object.values(d.periods || {}).some((m) => m[t.id] === 'S' || m[t.id] === 'U');
        return v + (per ? '*' : '');
      }), n.P, n.S, n.U, n.pS, n.pU, pct(n.P, n.days), pct(n.U, n.days)];
    });
    const title = `${c.code} – ${c.name} – attendance ${month.value}`;
    mount(res,
      h('div', { class: 'row between' }, h('h3', null, title),
        h('button', { onclick: () => download(`${c.code} attendance ${month.value}.xlsx`, [{ name: `${c.code} ${month.value}`, rows: [[title], [], head, ...body], cols: [4, 28, 10, ...days.map(() => 4), 4, 4, 4, 8, 8, 10, 6] }]) }, 'Download Excel')),
      !days.length ? h('p', { class: 'muted' }, 'No attendance recorded in this month.') : null,
      h('p', { class: 'small muted' }, '* = absent (S or U) in at least one period that day. Percentages are of days recorded.'),
      table(head, body, (row) => { const u = row[row.length - 1]; return u >= 10 ? 'warnrow' : ''; }));
  }));
  mount(out, h('div', { class: 'row wrap' }, cs, month, run), res);
}

// ---------- annual ----------
function annual(out, list) {
  const cs = courseSelect(list, list[0].code);
  const y0 = academicYearOf(beirut().date);
  const year = h('select', null, [y0 - 1, y0, y0 + 1].map((y) => h('option', { value: y, selected: y === y0 }, `${y}–${y + 1}`)));
  const res = h('div');
  const run = h('button', { class: 'primary' }, 'Show');
  run.addEventListener('click', () => busy(run, async () => {
    const c = course(cs.value);
    const y = Number(year.value);
    const months = Array.from({ length: 12 }, (_, i) => { const m = ((8 + i) % 12) + 1; return `${m >= 9 ? y : y + 1}-${String(m).padStart(2, '0')}`; });
    const { trainees, att } = await loadCourse(c.code);
    const inYear = att.filter((a) => a.date >= `${y}-09-01` && a.date <= `${y + 1}-08-31`);
    const used = months.filter((m) => inYear.some((a) => a.date.startsWith(m)));
    const head = ['#', 'Trainee', 'Code', ...used.map((m) => `${fmtDate(m + '-01', { month: 'short' })} P/S/U`), 'P', 'S', 'U', 'Present %', 'U %'];
    const body = trainees.map((t, i) => {
      const n = tally(t.id, inYear);
      return [i + 1, t.name, t.code || '', ...used.map((m) => { const k = tally(t.id, inYear.filter((a) => a.date.startsWith(m))); return `${k.P}/${k.S}/${k.U}`; }),
        n.P, n.S, n.U, pct(n.P, n.days), pct(n.U, n.days)];
    });
    const title = `${c.code} – ${c.name} – annual attendance ${y}–${y + 1}`;
    mount(res,
      h('div', { class: 'row between' }, h('h3', null, title),
        h('button', { onclick: () => download(`${c.code} attendance ${y}-${y + 1}.xlsx`, [{ name: `${c.code} ${y}-${y + 1}`, rows: [[title], [], head, ...body], cols: [4, 28, 10, ...used.map(() => 12), 5, 5, 5, 10, 6] }]) }, 'Download Excel')),
      h('p', { class: 'small muted' }, `${inYear.length} day(s) recorded in this academic year (September to August).`),
      table(head, body, (row) => (row[row.length - 1] >= 10 ? 'warnrow' : '')));
  }));
  mount(out, h('div', { class: 'row wrap' }, cs, year, run), res);
}

// ---------- instructor attendance ----------
function instructors(out, list) {
  const month = h('input', { type: 'month', value: thisMonth() });
  const res = h('div');
  const run = h('button', { class: 'primary' }, 'Show');
  const go = () => busy(run, async () => {
    const today = beirut().date;
    const from = S.settings.trackingFrom || '';
    const dates = monthDays(month.value).filter((d) => d <= today && d >= from);
    const checkins = await db.list('checkins', [['date', '>=', `${month.value}-01`], ['date', '<=', `${month.value}-31`]]);
    const ck = Object.fromEntries(checkins.map((c) => [c.id, c]));
    const sits = Object.fromEntries(await Promise.all([...new Set(list.map((c) => c.sectionId || ''))].map(async (id) => [id, await situationsOf(id)])));
    // Every scheduled session this month (up to today) in the courses this person manages.
    const sessions = [];
    for (const d of dates) {
      const wd = weekdayOf(d);
      for (const c of list) for (const s of slotsOn(c, wd)) {
        if (!s.instructorId) continue;
        const sit = sits[c.sectionId || '']?.[d];
        if (sit === 'OFF') continue; // day not counted
        const id = `${d}_${c.code}_${s.period}`;
        let status = ck[id]?.status || '';
        if (sit === 'Riot' && status !== 'P') status = 'S'; // Riot: absences are authorized
        sessions.push({ id, date: d, c, s, status });
      }
    }
    const per = {};
    for (const x of sessions) {
      const r = (per[x.s.instructorId] ||= { name: instructorName(x.s.instructorId, x.s.instructor), n: 0, P: 0, S: 0, U: 0, none: 0 });
      r.n++;
      if (x.status) r[x.status]++; else if (x.date < today) r.none++;
    }
    const head = ['Instructor', 'Scheduled', 'P (checked in)', 'S', 'U', 'Not recorded', 'Present %'];
    const body = Object.values(per).sort(byName).map((r) => [r.name, r.n, r.P, r.S, r.U, r.none, pct(r.P, r.n)]);
    const missed = sessions.filter((x) => !x.status && x.date < today).sort((a, b) => b.date.localeCompare(a.date) || a.s.period - b.s.period);

    const mark = async (x, code, btn) => busy(btn, async () => {
      await db.set(`checkins/${x.id}`, {
        date: x.date, dayStart: db.ts(dayStart(x.date)), courseCode: x.c.code, sectionId: x.c.sectionId || '', period: x.s.period,
        instructorId: x.s.instructorId, uid: S.user.uid, status: code, at: db.now(), markedBy: S.me.name || S.me.email,
      });
      toast(`Marked ${code}.`);
      go();
    });

    const title = `Instructor attendance ${month.value}`;
    mount(res,
      h('div', { class: 'row between' }, h('h3', null, title),
        h('button', { onclick: () => download(`Instructor attendance ${month.value}.xlsx`, [
          { name: 'Summary', rows: [[title], [], head, ...body], cols: [24, 10, 14, 6, 6, 12, 10] },
          { name: 'Sessions', rows: [['Date', 'Day', 'Period', 'Course', 'Subject', 'Instructor', 'Room', 'Status'],
            ...sessions.map((x) => [x.date, DAY_NAMES[weekdayOf(x.date)], x.s.period, x.c.code, x.s.subject, instructorName(x.s.instructorId, x.s.instructor), x.s.room, x.status || (x.date < today ? 'not recorded' : '')])],
          cols: [11, 10, 7, 8, 30, 22, 9, 12] },
        ]) }, 'Download Excel')),
      h('p', { class: 'small muted' }, 'P is recorded when the instructor presses "Start session". Mark missed sessions below as S (authorized) or U (unauthorized).'),
      table(head, body),
      from ? h('p', { class: 'small muted' }, `Counting from ${fmtDate(from, { day: 'numeric', month: 'long', year: 'numeric' })} (set on the Admin page).`) : null,
      missed.length && !isStaff() ? h('details', null, h('summary', null, h('b', null, `Sessions with no check-in (${missed.length}) – tap to mark them`)), h('div', { class: 'list' }, missed.slice(0, 300).map((x) => {
        const bS = h('button', { class: 'small' }, 'S');
        const bU = h('button', { class: 'small danger' }, 'U');
        const bP = h('button', { class: 'small' }, 'P');
        bS.onclick = () => mark(x, 'S', bS); bU.onclick = () => mark(x, 'U', bU); bP.onclick = () => mark(x, 'P', bP);
        return h('div', { class: 'item' },
          h('div', { class: 'grow' }, h('b', null, instructorName(x.s.instructorId, x.s.instructor)),
            h('div', { class: 'small', dir: 'auto' }, `${fmtDate(x.date)} · P${x.s.period} · ${x.c.code} · ${x.s.subject}`)),
          bP, bS, bU);
      }))) : !missed.length ? h('p', { class: 'muted' }, 'No missed sessions.') : null);
  });
  run.addEventListener('click', go);
  mount(out, h('div', { class: 'row wrap' }, month, run), res);
}

// ---------- section summary ----------
function summary(out, list) {
  const month = h('input', { type: 'month', value: thisMonth() });
  const res = h('div');
  const run = h('button', { class: 'primary' }, 'Show');
  run.addEventListener('click', () => busy(run, async () => {
    const head = ['Section', 'Course', 'Trainees', 'Days recorded', 'P', 'S', 'U', 'Present %', 'U %'];
    const body = [];
    for (const c of list) {
      const { trainees, att } = await loadCourse(c.code);
      const days = att.filter((a) => a.date.startsWith(month.value));
      const n = { P: 0, S: 0, U: 0 };
      for (const d of days) for (const v of Object.values(d.daily || {})) if (n[v] !== undefined) n[v]++;
      const tot = n.P + n.S + n.U;
      body.push([sectionName(c.sectionId), c.code, trainees.filter((t) => t.status !== 'inactive').length, days.length, n.P, n.S, n.U, pct(n.P, tot), pct(n.U, tot)]);
    }
    const title = `Attendance summary ${month.value}${isAdmin() || isStaff() ? '' : ' – ' + sectionName(S.me.sectionId)}`;
    mount(res,
      h('div', { class: 'row between' }, h('h3', null, title),
        h('button', { onclick: () => download(`Attendance summary ${month.value}.xlsx`, [{ name: 'Summary', rows: [[title], [], head, ...body], cols: [16, 8, 9, 13, 6, 6, 6, 10, 6] }]) }, 'Download Excel')),
      table(head, body));
  }));
  mount(out, h('div', { class: 'row wrap' }, month, run), res);
}

function table(head, body, rowClass) {
  return h('div', { class: 'scroll' }, h('table', { class: 'plain report' },
    h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))),
    h('tbody', null, body.map((r) => h('tr', { class: rowClass ? rowClass(r) : '' }, r.map((v) => h('td', { class: /^[PSU]\*?$/.test(String(v)) ? `c${String(v)[0]}` : '', dir: 'auto' }, v)))))));
}
