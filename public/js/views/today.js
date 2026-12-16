import * as db from '../db.js';
import { h, mount, beirut, busy, toast, fmtDate, dayStart, toMin, DAY_NAMES } from '../util.js';
import { S, myInstructorId, period, slotOpen, slotsOn, instructorName } from '../state.js';
import { exportSchedules } from './schedules.js';

export async function renderToday(main) {
  const me = myInstructorId();
  const b = beirut();
  const body = h('div');
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'My sessions'), h('span', { class: 'clock' }, `${fmtDate(b.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${b.hhmm}`)),
    body);

  let checkins = {};
  const draw = () => {
    const now = beirut();
    const mine = S.courses.flatMap((c) => slotsOn(c, now.weekday).filter((s) => s.instructorId === me).map((s) => ({ ...s, c })))
      .sort((x, y) => x.period - y.period);

    const todayCards = mine.length ? h('div', { class: 'list' }, mine.map((s) => {
      const p = period(s.period);
      const id = `${now.date}_${s.c.code}_${s.period}`;
      const ck = checkins[id];
      const open = slotOpen(s, now);
      const over = p && now.minutes >= toMin(p.end);
      const start = h('button', { class: 'primary', disabled: !!ck || !open }, ck ? (ck.status === 'P' ? 'Checked in ✓' : `Marked ${ck.status}`) : 'Start session');
      start.addEventListener('click', () => busy(start, async () => {
        await db.set(`checkins/${id}`, {
          date: now.date, dayStart: db.ts(dayStart(now.date)), courseCode: s.c.code, sectionId: s.c.sectionId || '',
          period: s.period, instructorId: me, uid: S.user.uid, status: 'P', at: db.now(),
        });
        toast(`Session started: ${s.c.code} period ${s.period}`);
      }));
      return h('div', { class: `item ${ck?.status === 'P' ? 'ok' : (open && !over ? 'warn' : 'idle')}` },
        h('div', { class: 'pbox' }, h('b', null, `P${s.period}`), h('div', { class: 'small' }, p ? `${p.start}–${p.end}` : '')),
        h('div', { class: 'grow' },
          h('b', null, `${s.c.code} · ${s.room || ''}`),
          h('div', { class: 'small', dir: 'auto' }, s.subject)),
        h('div', { class: 'row wrap' },
          start,
          h('a', { class: `btn ${open ? '' : 'disabled'}`, href: open ? `#/attendance/${s.c.code}/${now.date}/${s.period}` : null }, 'Attendance')));
    })) : h('div', { class: 'card' }, me ? 'You have no sessions today.' : 'Your account is not linked to a timetable name yet. Ask your senior instructor.');

    mount(body, todayCards,
      h('p', { class: 'muted small' }, 'Press "Start session" when you begin teaching (from 10 minutes before the period). Taking attendance is available from the same time.'),
      h('div', { class: 'row between' }, h('h3', null, 'My week'),
        h('button', { class: 'small', onclick: (e) => busy(e.currentTarget, () => exportSchedules('instructors', [me], `My timetable.xlsx`)) }, 'Download')),
      weekGrid(me));
  };

  const unsub = db.watch('checkins', [['date', '==', b.date], ['instructorId', '==', me]], (rows) => {
    checkins = Object.fromEntries(rows.map((r) => [r.id, r]));
    draw();
  }, (e) => { console.error(e); draw(); });
  draw();
  const t = setInterval(draw, 30000);
  return () => { unsub(); clearInterval(t); };
}

export function weekGrid(instructorId, courseCode) {
  const periods = S.settings.periods || [];
  const cells = {};
  const days = new Set([1, 2, 3, 4]);
  for (const c of S.courses) {
    if (courseCode && c.code !== courseCode) continue;
    for (const s of c.slots || []) {
      if (instructorId && s.instructorId !== instructorId) continue;
      days.add(s.day);
      cells[`${s.day}_${s.period}`] = { ...s, code: c.code };
    }
  }
  const dayList = [...days].sort();
  return h('div', { class: 'scroll' }, h('table', { class: 'tt' },
    h('thead', null, h('tr', null, h('th', null, ''), periods.map((p) => h('th', null, `P${p.period}`, h('div', { class: 'small muted' }, `${p.start}`))))),
    h('tbody', null, dayList.map((d) => h('tr', null,
      h('th', null, DAY_NAMES[d].slice(0, 3)),
      periods.map((p) => {
        const s = cells[`${d}_${p.period}`];
        return h('td', { class: s ? 'filled' : '' }, s ? [
          h('div', { class: 'small', dir: 'auto' }, s.subject),
          h('div', { class: 'tiny muted' }, courseCode ? instructorName(s.instructorId, s.instructor) : s.code, ' · ', s.room || ''),
        ] : '');
      }))))));
}
