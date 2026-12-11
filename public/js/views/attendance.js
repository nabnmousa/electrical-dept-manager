import * as db from '../db.js';
import { h, mount, beirut, busy, toast, fmtDate, dayStart, addDays, weekdayOf, modal } from '../util.js';
import { S, course, manages, teaches, myInstructorId, slotsOn, period, slotOpen, instructorName } from '../state.js';

const NEXT_DAILY = { P: 'S', S: 'U', U: 'P' };
const NEXT_PERIOD = { '': 'P', P: 'S', S: 'U', U: '' };

export async function renderAttendance(main, code, date, focus) {
  const c = course(code);
  if (!c) { mount(main, h('div', { class: 'card err' }, `Unknown course ${code}.`)); return; }
  const isMgr = manages(code);
  if (!isMgr && !teaches(code)) { mount(main, h('div', { class: 'card err' }, 'You do not teach this course.')); return; }
  const b = beirut();
  date = date || b.date;
  if (!isMgr && date !== b.date) { location.hash = `#/attendance/${code}/${b.date}`; return; }

  const attId = `${code}_${date}`;
  const [trainees, record] = await Promise.all([
    db.list('trainees', [['courseCode', '==', code]]),
    db.get(`attendance/${attId}`),
  ]);
  const people = trainees.filter((t) => t.status !== 'inactive').sort((a, b2) => (a.name || '').localeCompare(b2.name || ''));
  const slots = slotsOn(c, weekdayOf(date));
  const me = myInstructorId();
  const isToday = date === b.date;

  // What can this person edit?
  const mySlots = slots.filter((s) => s.instructorId === me);
  const canDaily = isMgr || (isToday && mySlots.some((s) => slotOpen(s, b)));
  const canPeriod = (s) => isMgr || (isToday && s.instructorId === me && slotOpen(s, b));

  const daily = { ...(record?.daily || {}) };
  const periods = {};
  for (const s of slots) periods[s.period] = { ...(record?.periods?.[s.period] || {}) };
  for (const t of people) if (!daily[t.id]) daily[t.id] = 'P';
  const dirty = { daily: {}, periods: {} };

  const counts = h('div', { class: 'summary' });
  const tableWrap = h('div', { class: 'scroll' });
  const saveBtn = h('button', { class: 'primary' }, record ? 'Save changes' : 'Save attendance');

  const updateCounts = () => {
    const n = { P: 0, S: 0, U: 0 };
    for (const t of people) n[daily[t.id]]++;
    mount(counts,
      h('span', { class: 'badge ok' }, `P ${n.P}`), h('span', { class: 'badge warn' }, `S ${n.S}`), h('span', { class: 'badge bad' }, `U ${n.U}`),
      h('span', { class: `badge ${record ? 'idle' : 'warn'}` }, record ? `Saved by ${record.updatedByName || '—'}` : 'Not saved yet'),
      Object.keys(dirty.daily).length || Object.keys(dirty.periods).length ? h('span', { class: 'badge bad' }, 'Unsaved changes') : null);
  };

  const cell = (t, s) => {
    if (!s) {
      const v = daily[t.id];
      return h('button', {
        class: `code ${v}`, disabled: !canDaily, title: 'Day status',
        onclick: (e) => {
          daily[t.id] = NEXT_DAILY[v]; dirty.daily[t.id] = daily[t.id];
          updateCounts(); redrawRow(t);
        },
      }, v);
    }
    const v = periods[s.period][t.id] || '';
    return h('button', {
      class: `code ${v || 'inherit'} ${v ? '' : daily[t.id]}`, disabled: !canPeriod(s),
      title: v ? `Changed for period ${s.period}` : 'Same as the day status',
      onclick: (e) => {
        periods[s.period][t.id] = NEXT_PERIOD[v];
        (dirty.periods[s.period] ||= {})[t.id] = periods[s.period][t.id];
        e.currentTarget.replaceWith(cell(t, s)); updateCounts();
      },
    }, v || daily[t.id]);
  };

  const rowEls = {};
  const row = (t, i) => h('tr', null,
    h('td', { class: 'num' }, i + 1),
    h('td', { class: 'name', dir: 'auto' }, t.name, t.code ? h('div', { class: 'tiny muted' }, t.code) : null),
    h('td', null, cell(t)),
    slots.map((s) => h('td', { class: String(s.period) === String(focus) ? 'focus' : '' }, cell(t, s))));
  const redrawRow = (t) => {
    const i = people.indexOf(t);
    const nr = row(t, i);
    rowEls[t.id].replaceWith(nr);
    rowEls[t.id] = nr;
  };

  const drawTable = () => {
    const tbody = h('tbody');
    people.forEach((t, i) => { rowEls[t.id] = row(t, i); tbody.appendChild(rowEls[t.id]); });
    mount(tableWrap, h('table', { class: 'att' },
      h('thead', null, h('tr', null,
        h('th', null, '#'), h('th', null, 'Trainee'), h('th', null, 'Day'),
        slots.map((s) => h('th', { class: String(s.period) === String(focus) ? 'focus' : '', title: s.subject },
          `P${s.period}`, h('div', { class: 'tiny muted', dir: 'auto' }, short(s.subject)),
          h('div', { class: 'tiny muted' }, instructorName(s.instructorId, s.instructor).split(' ')[0]))))),
      tbody));
  };

  saveBtn.addEventListener('click', () => busy(saveBtn, async () => {
    const data = {
      courseCode: code, date, dayStart: db.ts(dayStart(date)),
      updatedBy: S.user.uid, updatedByName: S.me.name || S.me.email, updatedAt: db.now(),
    };
    const nDaily = Object.keys(dirty.daily).length;
    const nPer = Object.values(dirty.periods).reduce((a, m) => a + Object.keys(m).length, 0);
    if (!record) data.daily = { ...daily };
    else if (nDaily) data.daily = { ...dirty.daily };
    if (nPer) data.periods = dirty.periods;
    if (!record) { data.takenBy = S.user.uid; data.takenByName = data.updatedByName; data.takenAt = db.now(); }
    if (record && !nDaily && !nPer) { toast('Nothing changed.'); return; }
    const nameOf = (id) => people.find((p) => p.id === id)?.name || id;
    const detail = [
      ...Object.entries(dirty.daily).map(([id, v]) => `Day ${nameOf(id)} → ${v}`),
      ...Object.entries(dirty.periods).flatMap(([p, m]) => Object.entries(m).map(([id, v]) => `P${p} ${nameOf(id)} → ${v || 'same as day'}`)),
    ].join('; ').slice(0, 1500);
    await db.set(`attendance/${attId}`, data, true);
    await db.add(`attendance/${attId}/log`, {
      courseCode: code, by: S.user.uid, byName: data.updatedByName, at: db.now(),
      detail: record ? detail : `Attendance taken (${people.length} trainees)${detail ? '; ' + detail : ''}`,
    });
    toast('Attendance saved.');
    window.dispatchEvent(new HashChangeEvent('hashchange')); // reload this screen
  }));

  const allP = h('button', {
    disabled: !canDaily,
    onclick: () => { for (const t of people) { if (daily[t.id] !== 'P') { daily[t.id] = 'P'; dirty.daily[t.id] = 'P'; } } drawTable(); updateCounts(); },
  }, 'All present');

  const nav = isMgr ? h('div', { class: 'row' },
    h('a', { class: 'btn ghost', href: `#/attendance/${code}/${addDays(date, -1)}` }, '‹ Previous day'),
    h('input', { type: 'date', value: date, onchange: (e) => { if (e.target.value) location.hash = `#/attendance/${code}/${e.target.value}`; } }),
    h('a', { class: 'btn ghost', href: `#/attendance/${code}/${addDays(date, 1)}` }, 'Next day ›')) : null;

  const history = isMgr && record ? h('button', { class: 'ghost', onclick: () => showLog(attId, code) }, 'Edit history') : null;

  mount(main,
    h('div', { class: 'page-head' },
      h('h2', null, `Attendance · ${c.code}`),
      h('span', { class: 'clock' }, fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))),
    h('div', { class: 'muted' }, c.name),
    nav,
    !people.length ? h('div', { class: 'card warn' }, 'No trainees in this course yet. ', isMgr ? h('a', { href: `#/course/${code}` }, 'Import the trainee list') : 'Ask your senior instructor to import them.') : null,
    !slots.length ? h('div', { class: 'card' }, 'No timetable sessions on this day. You can still record the day status.') : null,
    !canDaily && !isMgr ? h('div', { class: 'card warn' }, 'You can edit from 10 minutes before your session until the end of today.') : null,
    counts,
    h('p', { class: 'small muted' }, 'Tap a code to change it. ', h('b', null, 'Day'), ' is the trainee’s status for the whole day (P present · S authorized absence · U unauthorized). ',
      'A period column shows the day status in grey until you change it for that period.'),
    tableWrap,
    h('div', { class: 'row sticky-actions' }, allP, saveBtn, history));
  drawTable();
  updateCounts();
}

function short(s) { s = String(s || ''); return s.length > 18 ? s.slice(0, 17) + '…' : s; }

async function showLog(attId, code) {
  const rows = (await db.list(`attendance/${attId}/log`, [['courseCode', '==', code]])).sort((a, b) => (db.toDate(b.at) || 0) - (db.toDate(a.at) || 0));
  modal('Edit history', h('div', { class: 'list' }, rows.map((r) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('b', null, r.byName || r.by), ' · ', h('span', { class: 'small muted' }, db.toDate(r.at)?.toLocaleString('en-GB', { timeZone: 'Asia/Beirut' }) || ''),
      h('div', { class: 'small', dir: 'auto' }, r.detail))))));
}
