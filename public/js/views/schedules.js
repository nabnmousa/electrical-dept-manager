// Weekly schedules by instructor, course and room, on screen and as Excel (one file or all at once).
import { h, mount, busy, toast, DAY_NAMES, byName } from '../util.js';
import { S, myInstructorId, instructorName, sectionName, instructor, course } from '../state.js';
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
  if (kind === 'courses') return S.courses.filter(inSec).map((c) => ({ id: c.code, name: `${c.code} – ${c.name}` }));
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
export async function renderSchedules(main) {
  const body = h('div');
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Schedules')),
    h('div', { class: 'tabs' }, [['instructors', 'Instructors'], ['courses', 'Courses'], ['rooms', 'Rooms']].map(([id, label]) =>
      h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; renderSchedules(main); } }, label))),
    h('div', { class: 'chips noprint' }, [{ id: 'all', name: 'All sections' }, ...S.sections].map((s) =>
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
    grid(tab, sch),
    tab === 'instructors' ? loadTable(list) : null);
}

function grid(kind, sch) {
  const k = KINDS[kind];
  return h('div', { class: 'scroll' }, h('table', { class: 'tt' },
    h('thead', null, h('tr', null, h('th', null, ''), sch.periods.map((p) => h('th', null, `P${p.period}`, h('div', { class: 'small muted' }, `${p.start}–${p.end}`))))),
    h('tbody', null, sch.days.map((d) => h('tr', null,
      h('th', null, DAY_NAMES[d].slice(0, 3)),
      sch.periods.map((p) => {
        const list = sch.cells[`${d}_${p.period}`] || [];
        return h('td', { class: list.length ? (list.length > 1 ? 'filled clash' : 'filled') : '' }, list.map((s) => h('div', null,
          h('div', { class: 'small', dir: 'auto' }, k.line1(s)),
          h('div', { class: 'tiny muted', dir: 'auto' }, k.line2(s)))));
      }))))));
}

// Teaching load of every instructor in the list.
function loadTable(list) {
  const sess = allSessions();
  return [h('h3', null, 'Periods per week'),
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Instructor'), h('th', null, 'Section'), h('th', null, 'Periods'), h('th', null, 'Courses'))),
      h('tbody', null, list.map((e) => {
        const mine = sess.filter((s) => s.instructorId === e.id);
        return h('tr', { class: 'clickable', onclick: () => { pick.instructors = e.id; window.dispatchEvent(new HashChangeEvent('hashchange')); } },
          h('td', null, e.name), h('td', null, sectionName(instructor(e.id)?.sectionId)), h('td', null, mine.length),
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
