// Weekly schedules by instructor, course and room, on screen and as Excel (one file or all at once).
import { h, mount, busy, toast, modal, DAY_NAMES, byName } from '../util.js';
import { S, myInstructorId, instructorName, sectionName, instructor, course, manages, isAdmin, instructorSection, mySectionOnly, commonCourses } from '../state.js';
import { editSlot } from './courses.js';
import { CENTRE_NAME } from '../config.js';
import { excel, toBlob, saveBlob, put, border, sheetName, FILL } from '../xls.js';

let tab = 'instructors';
let filter = 'all';
const pick = { instructors: '', courses: '', rooms: '' };

// ---------- data ----------
// Every weekly session as a flat list.
export function allSessions() {
  return S.courses.flatMap((c) => (c.slots || []).map((s) => ({ ...s, code: c.code, c })));
}

const KINDS = {
  instructors: {
    label: 'Instructor', all: 'All instructors',
    match: (s, id) => s.instructorId === id,
    name: (id) => instructorName(id),
    line1: (s) => s.subject, line2: (s) => `${s.code} · ${s.room || ''}`,
  },
  courses: {
    label: 'Course', all: 'All courses',
    match: (s, id) => s.code === id,
    name: (id) => { const c = course(id); return c ? `${c.code} – ${c.name}${c.level ? ` (${c.level})` : ''}` : id; },
    line1: (s) => s.subject, line2: (s) => `${instructorName(s.instructorId, s.instructor)} · ${s.room || ''}`,
  },
  rooms: {
    label: 'Room', all: 'All rooms',
    match: (s, id) => (s.room || '') === id,
    name: (id) => `Room ${id}`,
    line1: (s) => `${s.code} · ${s.subject}`, line2: (s) => instructorName(s.instructorId, s.instructor),
  },
};

// Entities of a kind, limited to the section filter.
function entities(kind, sec = filter) {
  const inSec = (c) => sec === 'all' || (c.sectionId || '') === sec;
  if (kind === 'courses') {
    // A senior also sees the common courses (other sections' courses where their instructors teach), view only.
    const common = sec !== 'all' && sec === mySectionOnly() ? commonCourses(sec) : [];
    return [...S.courses.filter(inSec).map((c) => ({ id: c.code, name: `${c.code} – ${c.name}` })),
      ...common.map((c) => ({ id: c.code, name: `${c.code} – ${c.name} (common · view only)` }))];
  }
  const sess = allSessions().filter((s) => inSec(s.c));
  if (kind === 'rooms') return [...new Set(sess.map((s) => s.room).filter(Boolean))].sort().map((r) => ({ id: r, name: r }));
  const ids = new Set(sess.map((s) => s.instructorId).filter(Boolean));
  if (sec !== 'all') S.instructors.filter((i) => i.sectionId === sec).forEach((i) => ids.add(i.id));
  return [...ids].map((id) => ({ id, name: instructorName(id) })).sort(byName);
}

// { days: [1..], periods: [...], cells: { 'day_period': [session…] }, count }
export function schedule(kind, id) {
  const periods = S.settings.periods || [];
  const cells = {};
  const days = new Set([1, 2, 3, 4]);
  let count = 0;
  for (const s of allSessions()) {
    if (!KINDS[kind].match(s, id)) continue;
    days.add(s.day);
    (cells[`${s.day}_${s.period}`] ||= []).push(s);
    count++;
  }
  return { days: [...days].sort(), periods, cells, count };
}

// ---------- screen ----------
// #/schedules[/instructors|courses|rooms[/ID]] opens a given timetable.
export async function renderSchedules(main, kind, id) {
  if (KINDS[kind]) { tab = kind; if (id) pick[kind] = id; history.replaceState(null, '', '#/schedules'); }
  const only = mySectionOnly(); // seniors work on their own section only
  if (only) filter = only;
  else if (filter !== 'all' && !S.sections.some((x) => x.id === filter)) filter = 'all';
  const body = h('div');
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Schedules')),
    h('div', { class: 'tabs' }, [['instructors', 'Instructors'], ['courses', 'Courses'], ['rooms', 'Rooms']].map(([id, label]) =>
      h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; renderSchedules(main); } }, label))),
    only ? h('div', { class: 'muted small' }, `${sectionName(only)}. You edit your section's courses; common courses and other sections' periods are view only.`) : h('div', { class: 'chips noprint' }, [{ id: 'all', name: 'All sections' }, ...S.sections].map((s) =>
      h('button', { class: `chip ${filter === s.id ? 'on' : ''}`, onclick: () => { filter = s.id; renderSchedules(main); } }, s.name))),
    body);

  if (!S.courses.length) { mount(body, h('div', { class: 'card' }, 'No timetable yet.')); return; }
  const list = entities(tab);
  if (!list.length) { mount(body, h('div', { class: 'card' }, 'Nothing in this section.')); return; }
  if (!list.some((e) => e.id === pick[tab])) {
    pick[tab] = tab === 'instructors' && list.some((e) => e.id === myInstructorId()) ? myInstructorId() : list[0].id;
  }
  const k = KINDS[tab];
  const sel = h('select', { onchange: (e) => { pick[tab] = e.target.value; renderSchedules(main); } },
    list.map((e) => h('option', { value: e.id, selected: e.id === pick[tab] }, e.name)));
  const sch = schedule(tab, pick[tab]);

  const one = h('button', { class: 'primary' }, 'Download Excel');
  one.addEventListener('click', () => busy(one, () => exportSchedules(tab, [pick[tab]], `Timetable ${fileSafe(k.name(pick[tab]))}.xlsx`)));
  const all = h('button', null, `Download ${k.all.toLowerCase()} (${list.length})`);
  all.addEventListener('click', () => busy(all, () => exportSchedules(tab, list.map((e) => e.id),
    `Timetables – ${k.all}${filter === 'all' ? '' : ' – ' + sectionName(filter)}.xlsx`, true)));

  mount(body,
    h('div', { class: 'row wrap noprint' }, h('label', { class: 'grow' }, k.label, sel)),
    h('div', { class: 'row wrap noprint' }, one, all, h('button', { class: 'ghost', onclick: () => window.print() }, 'Print')),
    h('h3', null, k.name(pick[tab]), h('span', { class: 'small muted' }, `  ${sch.count} period(s) a week`)),
    tab === 'instructors' && instructor(pick[tab]) ? h('div', { class: 'small muted' }, sectionName(instructor(pick[tab]).sectionId)) : null,
    editHint(tab, pick[tab]),
    grid(tab, sch, pick[tab]),
    tab === 'instructors' ? loadTable(list) : null);
}

// Which cells may I edit? Courses: those I manage. Instructors: their periods in courses I manage, and
// empty cells of instructors of my section (to give them a new period).
const canAssign = (id) => isAdmin() || (!!mySectionOnly() && instructorSection(id) === mySectionOnly());
function editHint(kind, id) {
  const ok = (kind === 'courses' && manages(id)) || (kind === 'instructors' && (canAssign(id) || S.courses.some((c) => manages(c.code))));
  return ok ? h('div', { class: 'small muted noprint' }, kind === 'courses' ? 'Tap a cell to change it.' : 'Tap a period to change it, or an empty cell to give this instructor a period in one of your courses.') : null;
}

function onCell(kind, id, d, per, list) {
  if (kind === 'courses') { if (manages(id)) return () => editSlot(course(id), d, per); return null; }
  if (kind !== 'instructors') return null;
  const mine = list.find((s) => manages(s.code));
  if (mine) return () => editSlot(mine.c, d, per);
  if (list.length || !canAssign(id)) return null;
  const free = S.courses.filter((c) => manages(c.code) && !(c.slots || []).some((s) => s.day === d && s.period === per));
  if (!free.length) return null;
  return () => {
    const sel = h('select', null, free.map((c) => h('option', { value: c.code }, `${c.code} – ${c.name}`)));
    modal(`${instructorName(id)} · ${DAY_NAMES[d]} · P${per}`, h('div', { class: 'stack' },
      h('label', null, 'Course (free at this time)', sel)),
    [{ label: 'Next', class: 'primary', onClick: () => { setTimeout(() => editSlot(course(sel.value), d, per, id), 0); } }]);
  };
}

function grid(kind, sch, id) {
  const k = KINDS[kind];
  return h('div', { class: 'scroll' }, h('table', { class: 'tt' },
    h('thead', null, h('tr', null, h('th', null, ''), sch.periods.map((p) => h('th', null, `P${p.period}`, h('div', { class: 'small muted' }, `${p.start}–${p.end}`))))),
    h('tbody', null, sch.days.map((d) => h('tr', null,
      h('th', null, DAY_NAMES[d].slice(0, 3)),
      sch.periods.map((p) => {
        const list = sch.cells[`${d}_${p.period}`] || [];
        const click = id ? onCell(kind, id, d, p.period, list) : null;
        return h('td', { class: `${list.length ? (list.length > 1 ? 'filled clash' : 'filled') : ''} ${click ? 'clickable' : ''}`, onclick: click }, list.map((s) => h('div', null,
          h('div', { class: 'small', dir: 'auto' }, k.line1(s)),
          h('div', { class: 'tiny muted', dir: 'auto' }, k.line2(s)))));
      }))))));
}

// Teaching load: periods a week and subjects. With a section on, the section's own instructors count all
// their periods; "common" instructors of other sections count only their periods in this section.
function loadTable(list) {
  const sess = allSessions();
  const rows = list.map((e) => {
    const common = filter !== 'all' && instructorSection(e.id) !== filter;
    const mine = sess.filter((s) => s.instructorId === e.id && (!common || (s.c.sectionId || '') === filter));
    return { e, common, mine };
  }).sort((a, b) => (a.common - b.common) || byName(a.e, b.e));
  return [h('h3', null, 'Teaching load'),
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Instructor'), h('th', null, 'Periods / week'), h('th', null, 'Subjects'), h('th', null, 'Courses'))),
      h('tbody', null, rows.map(({ e, common, mine }) => {
        const subjects = [...new Set(mine.map((s) => s.subject))];
        return h('tr', { class: 'clickable', onclick: () => { pick.instructors = e.id; window.dispatchEvent(new HashChangeEvent('hashchange')); } },
          h('td', null, e.name, common ? h('div', { class: 'tiny muted' }, `common · ${sectionName(instructorSection(e.id))}`) : h('div', { class: 'tiny muted' }, sectionName(instructorSection(e.id)))),
          h('td', null, mine.length, common ? h('span', { class: 'tiny muted' }, ' here') : null),
          h('td', { class: 'small', dir: 'auto' }, `${subjects.length}: ${subjects.join(', ')}`),
          h('td', { class: 'small' }, [...new Set(mine.map((s) => s.code))].join(', ')));
      }))))];
}

const fileSafe = (s) => String(s).replace(/[\\/?*[\]:"<>|]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- Excel ----------
// kind: instructors | courses | rooms; ids: which ones; withSummary adds a first sheet listing them all.
export async function exportSchedules(kind, ids, filename, withSummary = false) {
  const X = await excel();
  const wb = new X.Workbook();
  wb.creator = 'STC Management';
  const k = KINDS[kind];
  if (withSummary && ids.length > 1) {
    const ws = wb.addWorksheet('Summary');
    ws.columns = [{ width: 6 }, { width: 34 }, { width: 18 }, { width: 10 }, { width: 30 }];
    put(ws, 'A1:E1', CENTRE_NAME, { font: { bold: true, size: 14 }, alignment: { horizontal: 'center' } });
    put(ws, 'A2:E2', `Weekly timetables – ${k.all}${filter === 'all' ? '' : ' – ' + sectionName(filter)}`, { font: { bold: true, size: 12 }, alignment: { horizontal: 'center' } });
    const head = ws.getRow(4);
    head.values = ['No.', k.label, kind === 'courses' ? 'Section' : kind === 'instructors' ? 'Section' : '', 'Periods', kind === 'courses' ? 'Instructors' : 'Courses'];
    head.font = { bold: true };
    head.eachCell((c) => { c.fill = FILL('FFE8F0F8'); });
    ids.forEach((id, i) => {
      const sess = allSessions().filter((s) => k.match(s, id));
      const sec = kind === 'courses' ? sectionName(course(id)?.sectionId) : kind === 'instructors' ? sectionName(instructor(id)?.sectionId) : '';
      const other = kind === 'courses' ? [...new Set(sess.map((s) => instructorName(s.instructorId, s.instructor)))].join(', ') : [...new Set(sess.map((s) => s.code))].join(', ');
      ws.getRow(5 + i).values = [i + 1, k.name(id), sec, sess.length, other];
    });
    border(ws, `A4:E${4 + ids.length}`);
  }
  for (const id of ids) sheet(wb, kind, id);
  saveBlob(await toBlob(wb), filename);
  toast('Excel file downloaded.');
}

function sheet(wb, kind, id) {
  const k = KINDS[kind];
  const sch = schedule(kind, id);
  const ws = wb.addWorksheet(sheetName(wb, kind === 'courses' ? id : k.name(id)), {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  });
  const n = sch.periods.length + 1;
  const last = ws.getColumn(n).letter;
  ws.columns = [{ width: 12 }, ...sch.periods.map(() => ({ width: 20 }))];
  put(ws, `A1:${last}1`, CENTRE_NAME, { font: { name: 'Times New Roman', bold: true, size: 14 }, alignment: { horizontal: 'center' } });
  put(ws, `A2:${last}2`, `Weekly timetable – ${k.label}: ${k.name(id)}`, { font: { name: 'Times New Roman', bold: true, size: 12 }, alignment: { horizontal: 'center' } });
  const sub = kind === 'instructors' ? sectionName(instructor(id)?.sectionId) : kind === 'courses' ? sectionName(course(id)?.sectionId) : '';
  put(ws, `A3:${last}3`, `${sub ? sub + ' · ' : ''}${sch.count} period(s) a week`, { font: { italic: true, size: 10 }, alignment: { horizontal: 'center' } });
  const head = ws.getRow(5);
  head.values = ['Day', ...sch.periods.map((p) => `P${p.period}\n${p.start} – ${p.end}`)];
  head.height = 30;
  head.eachCell((c) => { c.font = { bold: true }; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.fill = FILL('FFE8F0F8'); });
  sch.days.forEach((d, i) => {
    const row = ws.getRow(6 + i);
    row.height = 48;
    row.getCell(1).value = DAY_NAMES[d];
    row.getCell(1).font = { bold: true };
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    sch.periods.forEach((p, j) => {
      const list = sch.cells[`${d}_${p.period}`] || [];
      const c = row.getCell(j + 2);
      c.value = list.map((s) => `${k.line1(s)}\n${k.line2(s)}`).join('\n') || '';
      c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      c.font = { size: 9 };
      if (list.length) c.fill = FILL(list.length > 1 ? 'FFFDE8E7' : 'FFF3F7FC');
    });
  });
  border(ws, `A5:${last}${5 + sch.days.length}`);
  return ws;
}
