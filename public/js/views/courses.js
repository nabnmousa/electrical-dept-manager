import * as db from '../db.js';
import { h, mount, busy, toast, modal, beirut, waLink, isGroupLink, DAY_NAMES, byName } from '../util.js';
import { S, course, manages, canSee, isAdmin, isSenior, seesAll, sectionName, instructor, instructorName, instructorIdsOf, loadCore, forgetTrainees, mySection, visibleCourses, mayOpen, isInstructorOnly, myInstructorId } from '../state.js';
import { weekGrid } from './today.js';
import { exportSchedules } from './schedules.js';
import { readWorkbook, sheetRows } from '../xl.js';

export async function renderCourses(main) {
  // Admin and staff see every section. A senior sees their section's courses, then the common courses
  // (other sections' courses where their own instructors teach) read only. An instructor sees only the
  // courses they teach: those of their own section, then the common ones.
  const limited = !seesAll();
  const mySec = mySection();
  const mine = visibleCourses();
  const groups = limited
    ? [
      { title: mySec ? sectionName(mySec) : 'My courses', list: mySec ? mine.filter((c) => (c.sectionId || '') === mySec) : mine },
      { title: 'Common courses', note: isSenior() ? 'Courses of other sections where your instructors teach. View only.' : 'Courses of other sections that you teach.',
        list: mySec ? mine.filter((c) => (c.sectionId || '') !== mySec) : [] },
    ].filter((g) => g.list.length)
    : [...S.sections, { id: '', name: 'Unassigned' }]
      .map((s) => ({ title: s.name, list: S.courses.filter((c) => (c.sectionId || '') === s.id) }))
      .filter((g) => g.list.length);
  const canCreate = isAdmin() || (isSenior() && S.me.sectionId);
  const empty = !S.courses.length ? ['No courses yet.', isAdmin() ? ' Import the timetable from the Admin page.' : '']
    : !mine.length ? [isInstructorOnly() ? 'You have no courses yet. Your senior instructor gives you periods in the timetable.' : 'No courses in your section yet.'] : null;
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, isInstructorOnly() ? 'My courses' : 'Courses'),
      canCreate ? h('button', { class: 'primary', onclick: () => editCourse(null) }, '+ New course') : null),
    empty ? h('div', { class: 'card' }, ...empty) : null,
    groups.map((g) => h('section', null,
      h('h3', null, g.title),
      g.note ? h('p', { class: 'small muted' }, g.note) : null,
      h('div', { class: 'grid' }, g.list.map((c) => h('a', { class: `card course link ${canSee(c.code) ? 'mine' : ''}`, href: `#/course/${c.code}` },
        h('div', { class: 'row between' }, h('b', { class: 'code' }, c.code), h('span', { class: 'muted small' }, c.level)),
        h('div', { class: 'cname' }, c.name),
        h('div', { class: 'small muted' }, limited && (c.sectionId || '') !== mySec ? `${sectionName(c.sectionId)} · ` : '',
          isInstructorOnly() ? `${myPeriods(c)} of your periods / week` : `${(c.slots || []).length} sessions / week · ${(c.instructorIds || []).length} instructors`),
        canSee(c.code) ? h('span', { class: 'badge ok' }, manages(c.code) ? 'You manage' : 'You teach')
          : limited ? h('span', { class: 'badge idle' }, 'View only') : null))))));
}

const myPeriods = (c) => (c.slots || []).filter((s) => s.instructorId === myInstructorId()).length;

export async function renderCourse(main, code) {
  const c = course(code);
  if (!c) { mount(main, h('div', { class: 'card err' }, `Unknown course ${code}.`)); return; }
  if (!mayOpen(code)) {
    mount(main, h('div', { class: 'card' }, isInstructorOnly() ? `You do not teach ${c.code}.` : `${c.code} belongs to ${sectionName(c.sectionId)}, which is not your section.`));
    return;
  }
  const mgr = manages(code);
  const see = canSee(code);
  const today = beirut().date;
  const trWrap = h('div');

  const ids = c.instructorIds || [];
  const teachers = ids.map((id) => instructor(id) || { id, name: id }).sort(byName);

  mount(main,
    h('div', { class: 'page-head' },
      h('h2', null, `${c.code} · ${c.name}`),
      h('div', { class: 'row wrap' },
        see ? h('a', { class: 'btn primary', href: `#/attendance/${c.code}/${today}` }, 'Attendance today') : null,
        isGroupLink(c.whatsappGroup) ? h('a', { class: 'btn wa', href: c.whatsappGroup, target: '_blank', rel: 'noopener' }, 'WhatsApp group') : null,
        mgr ? h('button', { onclick: () => editCourse(c) }, 'Edit course') : null)),
    h('div', { class: 'muted' }, `${c.level || ''} · ${sectionName(c.sectionId)}`,
      !mgr && !seesAll() && (c.sectionId || '') !== mySection() ? h('span', { class: 'badge idle small' }, see ? 'common course' : 'common course · view only') : null),
    h('div', { class: 'row between' }, h('h3', null, 'Weekly timetable'),
      h('div', { class: 'row' },
        mgr ? h('a', { class: 'btn small', href: `#/schedules/courses/${encodeURIComponent(c.code)}` }, 'Edit in Schedules') : null,
        h('button', { class: 'small', onclick: (e) => busy(e.currentTarget, () => exportSchedules('courses', [c.code], `Timetable ${c.code}.xlsx`)) }, 'Download'))),
    weekGrid(null, c.code), // read only here: timetables are edited on the Schedules page
    h('h3', null, 'Instructors'),
    h('div', { class: 'list' }, teachers.map((t) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, t.name),
        h('div', { class: 'small muted', dir: 'auto' }, [...new Set((c.slots || []).filter((s) => s.instructorId === t.id).map((s) => s.subject))].join(' · '))),
      waLink(t.phone) ? h('a', { class: 'btn wa', href: waLink(t.phone, `Hello ${t.name}, about ${c.code}:`), target: '_blank', rel: 'noopener' }, 'WhatsApp') : h('span', { class: 'small muted' }, 'no phone')))),
    see ? [h('h3', null, 'Trainees'), trWrap] : null);

  if (see) await drawTrainees(trWrap, c, mgr);
}

// ---------- course create / edit ----------
function editCourse(c) {
  const isNew = !c;
  const code = h('input', { value: c?.code || '', placeholder: 'e.g. EE', disabled: !isNew });
  const name = h('input', { value: c?.name || '', placeholder: 'Course name' });
  const level = h('input', { value: c?.level || '', placeholder: 'e.g. BT, TS, CBT - 1Y' });
  const group = h('input', { value: c?.whatsappGroup || '', placeholder: 'https://chat.whatsapp.com/…' });
  const sec = h('select', { disabled: !isAdmin() },
    h('option', { value: '' }, 'Unassigned'),
    S.sections.map((s) => h('option', { value: s.id, selected: (c ? c.sectionId : S.me.sectionId) === s.id }, s.name)));
  modal(isNew ? 'New course' : `Edit ${c.code}`, h('div', { class: 'stack' },
    h('label', null, 'Code', code), h('label', null, 'Name', name), h('label', null, 'Level', level),
    h('label', null, 'Section', sec),
    h('label', null, 'WhatsApp group invite link', group,
      h('span', { class: 'small muted' }, 'In WhatsApp: open the group → group info → Invite via link → Copy link.'))),
  [
    !isNew && isAdmin() ? { label: 'Delete course', class: 'danger', onClick: async () => {
      if (!confirm(`Delete ${c.code}? Its trainees and attendance stay in the database but the course disappears.`)) return false;
      await db.remove(`courses/${c.code}`); await loadCore(); location.hash = '#/courses';
    } } : null,
    { label: 'Save', class: 'primary', onClick: async () => {
      const g = group.value.trim();
      if (g && !isGroupLink(g)) { toast('The group link must start with https://chat.whatsapp.com/', 'err'); return false; }
      const cc = (code.value || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
      if (!cc || !name.value.trim()) { toast('Code and name are required.', 'err'); return false; }
      if (isNew && course(cc)) { toast('That code already exists.', 'err'); return false; }
      const data = { code: cc, name: name.value.trim(), level: level.value.trim(), whatsappGroup: g, sectionId: sec.value };
      if (isNew) Object.assign(data, { slots: [], instructorIds: [], createdAt: db.now() });
      await db.set(`courses/${cc}`, data, true);
      await loadCore();
      toast('Course saved.');
      if (isNew) location.hash = `#/course/${cc}`; else window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
  ].filter(Boolean));
}

// ---------- timetable editing (used by the Schedules page) ----------
// Edit one cell of a course's weekly timetable. `preset` pre-selects an instructor (from Schedules).
export function editSlot(c, day, per, preset = '') {
  const slots = [...(c.slots || [])];
  const idx = slots.findIndex((s) => s.day === day && s.period === per);
  const s = idx >= 0 ? slots[idx] : null;
  const subject = h('input', { value: s?.subject || '', dir: 'auto', list: 'subjects' });
  const subjects = h('datalist', { id: 'subjects' }, [...new Set(slots.map((x) => x.subject))].map((x) => h('option', { value: x })));
  const ins = h('select', null, h('option', { value: '' }, '— none —'),
    S.instructors.map((i) => h('option', { value: i.id, selected: (s?.instructorId || preset) === i.id }, i.name)));
  const room = h('input', { value: s?.room || '' });
  const save = async (remove) => {
    if (remove) slots.splice(idx, 1);
    else {
      if (!subject.value.trim()) { toast('Subject is required.', 'err'); return false; }
      const ns = { day, period: per, subject: subject.value.trim(), instructorId: ins.value, instructor: instructorName(ins.value, ''), room: room.value.trim() };
      if (idx >= 0) slots[idx] = ns; else slots.push(ns);
    }
    await db.update(`courses/${c.code}`, { slots, instructorIds: instructorIdsOf(slots) });
    await loadCore();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  modal(`${c.code} · ${DAY_NAMES[day]} · period ${per}`, h('div', { class: 'stack' },
    h('label', null, 'Subject', subject, subjects), h('label', null, 'Instructor', ins), h('label', null, 'Room', room),
    h('p', { class: 'small muted' }, 'This changes the permanent weekly timetable.')),
  [s ? { label: 'Clear this period', class: 'danger', onClick: () => save(true) } : null,
    { label: 'Save', class: 'primary', onClick: () => save(false) }].filter(Boolean));
}

// ---------- trainees ----------
async function drawTrainees(wrap, c, mgr) {
  forgetTrainees(c.code); // the daily report's cached list is refreshed after any change here
  const rows = (await db.list('trainees', [['courseCode', '==', c.code]])).sort(byName);
  const active = rows.filter((t) => t.status !== 'inactive');
  mount(wrap,
    mgr ? h('div', { class: 'row wrap' },
      h('button', { class: 'primary', onclick: () => importTrainees(c, rows, () => drawTrainees(wrap, c, mgr)) }, 'Import from Excel'),
      h('button', { onclick: () => editTrainee(c, null, () => drawTrainees(wrap, c, mgr)) }, '+ Add trainee')) : null,
    h('p', { class: 'small muted' }, `${active.length} active trainee(s)${rows.length > active.length ? `, ${rows.length - active.length} inactive` : ''}.`),
    rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Name'), h('th', null, 'Code'), h('th', null, 'Phone'), h('th', null, 'Status'), mgr ? h('th') : null)),
      h('tbody', null, rows.map((t, i) => h('tr', { class: t.status === 'inactive' ? 'dim' : '' },
        h('td', null, i + 1), h('td', { dir: 'auto' }, t.name), h('td', null, t.code || ''),
        h('td', null, t.phone ? h('a', { href: waLink(t.phone), target: '_blank', rel: 'noopener' }, t.phone) : ''),
        h('td', null, t.status === 'inactive' ? 'Inactive' : 'Active'),
        mgr ? h('td', null, h('button', { class: 'small', onclick: () => editTrainee(c, t, () => drawTrainees(wrap, c, mgr)) }, 'Edit')) : null))))) : null);
}

function editTrainee(c, t, done) {
  const name = h('input', { value: t?.name || '', dir: 'auto' });
  const code = h('input', { value: t?.code || '' });
  const phone = h('input', { value: t?.phone || '', type: 'tel' });
  const status = h('select', null, h('option', { value: 'active', selected: t?.status !== 'inactive' }, 'Active'),
    h('option', { value: 'inactive', selected: t?.status === 'inactive' }, 'Inactive (dropped / left)'));
  modal(t ? 'Edit trainee' : 'Add trainee', h('div', { class: 'stack' },
    h('label', null, 'Full name', name), h('label', null, 'Trainee code / ID', code), h('label', null, 'Phone', phone), h('label', null, 'Status', status)),
  [
    t ? { label: 'Delete', class: 'danger', onClick: async () => {
      if (!confirm(`Delete ${t.name}? Their past attendance stays recorded. Prefer "Inactive" if they left.`)) return false;
      await db.remove(`trainees/${t.id}`); done();
    } } : null,
    { label: 'Save', class: 'primary', onClick: async () => {
      if (!name.value.trim()) { toast('Name is required.', 'err'); return false; }
      const data = { courseCode: c.code, name: name.value.trim(), code: code.value.trim(), phone: phone.value.trim(), status: status.value };
      if (t) await db.set(`trainees/${t.id}`, data, true);
      else await db.add('trainees', { ...data, createdAt: db.now() });
      done();
    } },
  ].filter(Boolean));
}

const GUESS = {
  name: /name|اسم|nom|full/i,
  last: /last|family|surname|شهرة|عائلة/i,
  code: /\bid\b|code|matric|reg|رقم/i,
  code2: /number|^no\.?$/i,
  phone: /phone|mobile|tel|whats|هاتف|جوال|خلوي/i,
};

function importTrainees(c, existing, done) {
  const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv' });
  const area = h('div');
  let wb = null;
  let rows = [];
  let pick = {};

  const draw = async (sheetName) => {
    rows = await sheetRows(wb, sheetName);
    let hi = rows.findIndex((r) => r.filter((v) => String(v).trim()).length >= 2);
    if (hi < 0) hi = 0;
    const headers = (rows[hi] || []).map((v, i) => String(v).trim() || `Column ${i + 1}`);
    const guess = (re, not) => headers.findIndex((x, i) => re.test(x) && !not?.includes(i));
    pick = { header: hi, name: Math.max(guess(GUESS.name), 0), last: -1, code: -1, phone: -1 };
    pick.last = guess(GUESS.last, [pick.name]);
    pick.code = guess(GUESS.code, [pick.name, pick.last]);
    if (pick.code < 0) pick.code = guess(GUESS.code2, [pick.name, pick.last]);
    pick.phone = guess(GUESS.phone, [pick.name, pick.last, pick.code]);

    const sel = (key, optional) => h('select', { onchange: (e) => { pick[key] = Number(e.target.value); preview(); } },
      optional ? h('option', { value: -1 }, '— none —') : null,
      headers.map((x, i) => h('option', { value: i, selected: pick[key] === i }, x)));
    const headerSel = h('input', { type: 'number', min: 1, value: hi + 1, style: { width: '5em' }, onchange: (e) => { pick.header = Math.max(0, Number(e.target.value) - 1); preview(); } });
    const prev = h('div');
    const preview = () => {
      const data = parsed();
      mount(prev, h('p', { class: 'small' }, `${data.length} trainee(s) found. First rows:`),
        h('table', { class: 'plain' }, h('tbody', null, data.slice(0, 6).map((t) => h('tr', null, h('td', { dir: 'auto' }, t.name), h('td', null, t.code), h('td', null, t.phone))))));
    };
    mount(area,
      wb.SheetNames.length > 1 ? h('label', null, 'Sheet', h('select', { onchange: (e) => draw(e.target.value) }, wb.SheetNames.map((n) => h('option', { selected: n === sheetName }, n)))) : null,
      h('label', null, 'Header row number ', headerSel),
      h('label', null, 'Name column', sel('name')),
      h('label', null, 'Last name column (if the name is split)', sel('last', true)),
      h('label', null, 'Code / ID column', sel('code', true)),
      h('label', null, 'Phone column', sel('phone', true)),
      prev);
    preview();
  };

  const parsed = () => rows.slice(pick.header + 1).map((r) => {
    const v = (i) => (i >= 0 ? String(r[i] ?? '').replace(/\s+/g, ' ').trim() : '');
    return { name: [v(pick.name), v(pick.last)].filter(Boolean).join(' '), code: v(pick.code), phone: v(pick.phone) };
  }).filter((t) => t.name && !/^(total|المجموع)/i.test(t.name));

  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { wb = await readWorkbook(file.files[0]); await draw(wb.SheetNames[0]); }
    catch (e) { toast('Could not read this file: ' + e.message, 'err'); }
  });

  modal(`Import trainees into ${c.code}`, h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Choose the Excel file of this course’s trainees. Check the columns, then import. Trainees already in the course (same code, or same name) are skipped.'),
    file, area),
  [{ label: 'Import', class: 'primary', onClick: async () => {
    if (!wb) { toast('Choose a file first.', 'err'); return false; }
    const known = new Set(existing.flatMap((t) => [t.code && `c:${t.code}`, `n:${t.name.toLowerCase()}`].filter(Boolean)));
    const fresh = [];
    for (const t of parsed()) {
      const keys = [t.code && `c:${t.code}`, `n:${t.name.toLowerCase()}`].filter(Boolean);
      if (keys.some((k) => known.has(k))) continue;
      keys.forEach((k) => known.add(k));
      fresh.push(t);
    }
    if (!fresh.length) { toast('No new trainees to import.'); return; }
    await db.batch(fresh.map((t) => ({ op: 'set', path: `trainees/${db.newId('trainees')}`, data: { ...t, courseCode: c.code, status: 'active', createdAt: db.now() } })));
    toast(`${fresh.length} trainee(s) imported.`);
    done();
  } }]);
}
