// Daily Situation Report (DSR) of a section: the instructors' periods (completed or not, replacement, remarks)
// and the trainees absent today and on the previous school day. Exported as one Excel file with the
// "Staff DSR" and "Trainees DSR" sheets, to download or send.
//
// Who edits what: a period is marked by the senior of the INSTRUCTOR's section (ownsPeriod). A section's
// report lists its own instructors' periods (in any course) and, read only, the periods that "common"
// instructors of other sections teach in its courses.
// Day situation: Normal, Riot (absences count as authorized) or OFF (day not counted).
import * as db from '../db.js';
import { h, mount, busy, toast, beirut, fmtDate, dayStart, addDays, weekdayOf, toMin, DAY_NAMES, byName, pct } from '../util.js';
import {
  S, isAdmin, isSenior, isStaff, sectionName, section, slotsOn, period, instructorName, canSee,
  instructorSection, ownsPeriod, traineesOf, SITUATIONS, situationOf, effective, forgetSituations,
} from '../state.js';
import { CENTRE_NAME } from '../config.js';
import { excel, toBlob, saveBlob, shareFile, put, border, sheetName, medium } from '../xls.js';

let secSel = '';
let tab = 'staff';

const ABS = { S: 'Authorized absence', U: 'Unauthorized absence' };
const SIT_HELP = { Normal: 'Normal day', Riot: 'Riot: the day counts, every absence is authorized', OFF: 'OFF: the day is not counted' };
const canEditSection = (sec) => isAdmin() || (isSenior() && S.me.sectionId === sec);
const coursesOf = (sec) => S.courses.filter((c) => (c.sectionId || '') === sec);

// The school day before `date` (skips days with no sessions in these courses, e.g. the weekend).
export function prevSchoolDay(courses, date) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, -i);
    if (courses.some((c) => slotsOn(c, weekdayOf(d)).length)) return d;
  }
  return addDays(date, -1);
}

// Has the period started yet (for today), or is the day already over?
function started(date, per, b = beirut()) {
  if (date < b.date) return true;
  if (date > b.date) return false;
  const p = period(per);
  return !!p && b.minutes >= toMin(p.start);
}

// Check-ins of a day, kept for 20 s so that switching sections or tabs is instant.
const ckCache = new Map();
async function checkinsOn(date, fresh = false) {
  const hit = ckCache.get(date);
  if (!fresh && hit && Date.now() - hit.at < 20e3) return hit.rows;
  const rows = await db.list('checkins', [['date', '==', date]]);
  ckCache.set(date, { at: Date.now(), rows });
  return rows;
}

// ---------- data ----------
// Fast part: the periods of the day (needs only the timetable and the check-ins).
function sessionsFor(sec, date, checkinRows) {
  const wd = weekdayOf(date);
  const ck = Object.fromEntries(checkinRows.map((r) => [r.id, r]));
  return S.courses.flatMap((c) => slotsOn(c, wd).map((s) => ({ c, s }))).filter(({ c, s }) =>
    (c.sectionId || '') === sec || instructorSection(s.instructorId, c) === sec).map(({ c, s }) => {
    const id = `${date}_${c.code}_${s.period}`;
    const k = ck[id];
    return {
      id, c, s, ck: k, status: k?.status || 'P', replacementId: k?.replacementId || '', remark: k?.remark || '',
      own: instructorSection(s.instructorId, c) === sec, // one of this section's instructors
      edit: ownsPeriod(s.instructorId, c) && instructorSection(s.instructorId, c) === sec,
    };
  }).sort((a, b) => (b.own - a.own) || a.c.code.localeCompare(b.c.code) || a.s.period - b.s.period);
}

// Slow part: trainee lists (cached) and the attendance of the day and of the previous school day.
async function traineeData(sec, date, prev) {
  return Promise.all(coursesOf(sec).map(async (c) => {
    const [trainees, att, attPrev] = await Promise.all([
      traineesOf(c.code),
      db.get(`attendance/${c.code}_${date}`),
      db.get(`attendance/${c.code}_${prev}`),
    ]);
    return { c, trainees: [...trainees].sort(byName), att, attPrev, slots: slotsOn(c, weekdayOf(date)) };
  }));
}

// Everything the report needs for one section and date (used for exports).
export async function loadSection(sec, date, checkinRows) {
  const prev = prevSchoolDay(coursesOf(sec), date);
  const [ckRows, dsr, dsrPrev, perCourse] = await Promise.all([
    checkinRows || checkinsOn(date), db.get(`dsr/${date}_${sec}`), db.get(`dsr/${prev}_${sec}`), traineeData(sec, date, prev),
  ]);
  return { sec, date, prev, perCourse, sessions: sessionsFor(sec, date, ckRows), dsr,
    situation: situationOf(dsr?.situation), prevSituation: situationOf(dsrPrev?.situation) };
}

// This section's instructors with at least one period not completed, periods grouped by replacement.
export function absentInstructors(sessions, situation = 'Normal') {
  if (situation === 'OFF') return [];
  const by = new Map();
  for (const x of sessions) {
    if (!x.own || x.status === 'P' || !x.s.instructorId) continue;
    const r = by.get(x.s.instructorId) || { id: x.s.instructorId, name: instructorName(x.s.instructorId, x.s.instructor), list: [] };
    r.list.push(x);
    by.set(r.id, r);
  }
  return [...by.values()].sort(byName).map((r) => {
    const groups = new Map();
    const many = new Set(r.list.map((y) => y.c.code)).size > 1;
    for (const x of r.list.sort((a, b) => a.s.period - b.s.period)) {
      const key = x.replacementId || '';
      const g = groups.get(key) || { replacement: key ? instructorName(key) : '—', periods: [] };
      g.periods.push(`P${x.s.period}${many ? ` ${x.c.code}` : ''}`);
      groups.set(key, g);
    }
    const codes = [...new Set(r.list.map((x) => effective(x.status, situation)))];
    const remarks = [...new Set(r.list.map((x) => x.remark).filter(Boolean))];
    return { ...r, groups: [...groups.values()], remark: [codes.map((c) => ABS[c]).join(' / '), ...remarks].join('. ') };
  });
}

// Trainee absences on a day (as counted that day): daily S/U, then those absent only in some periods.
function absences(t, att, sit) {
  if (sit === 'OFF') return null;
  const v = effective(att?.daily?.[t.id], sit);
  if (v === 'S' || v === 'U') return { state: v, daily: true };
  const per = Object.entries(att?.periods || {}).filter(([, m]) => m[t.id] === 'S' || m[t.id] === 'U')
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  if (!per.length) return null;
  return { state: per.map(([p, m]) => `${effective(m[t.id], sit)} (P${p})`).join(', '), daily: false };
}

export function traineeSummary(data) {
  const sit = data.situation;
  const pc = data.perCourse || [];
  const courses = pc.map(({ c, trainees, att, slots }) => {
    const active = trainees.filter((t) => t.status !== 'inactive');
    const absent = active.filter((t) => absences(t, att, sit)?.daily).length;
    return { c, total: active.length, absent, taken: !!att, hasSessions: slots.length > 0 };
  }).filter((x) => x.hasSessions || x.taken);
  const today = pc.flatMap(({ c, trainees, att }) => trainees.filter((t) => t.status !== 'inactive')
    .map((t) => ({ t, c, a: absences(t, att, sit) })).filter((x) => x.a))
    .sort((a, b) => (b.a.daily - a.a.daily) || a.c.code.localeCompare(b.c.code) || byName(a.t, b.t));
  const yesterday = data.prevSituation === 'OFF' ? [] : pc.flatMap(({ c, trainees, attPrev }) => trainees
    .map((t) => ({ t, c, raw: attPrev?.daily?.[t.id] })).filter((x) => x.raw === 'S' || x.raw === 'U')
    .map((x) => ({ ...x, v: effective(x.raw, data.prevSituation) })))
    .sort((a, b) => a.c.code.localeCompare(b.c.code) || byName(a.t, b.t));
  const taken = courses.filter((x) => x.taken);
  const total = taken.reduce((n, x) => n + x.total, 0);
  const absent = taken.reduce((n, x) => n + x.absent, 0);
  return { courses, today, yesterday, total, absent, rate: total && sit !== 'OFF' ? (total - absent) / total : null };
}

// ---------- screen ----------
export async function renderDaily(main, date) {
  const b = beirut();
  date = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : b.date;
  const secs = isSenior() ? S.sections.filter((s) => s.id === S.me.sectionId) : S.sections;
  if (!secs.length) { mount(main, h('div', { class: 'card' }, 'No section yet.')); return; }
  if (!secs.some((s) => s.id === secSel)) secSel = (secs.find((s) => s.id === S.me.sectionId) || secs.find((s) => coursesOf(s.id).length) || secs[0]).id;
  const sec = secSel;
  const editSec = canEditSection(sec);
  const prev = prevSchoolDay(coursesOf(sec), date);

  // 1) quick: periods, situation → draw right away
  const [checkinRows, dsrs, dsrPrev] = await Promise.all([checkinsOn(date), db.list('dsr', [['date', '==', date]]), db.get(`dsr/${prev}_${sec}`)]);
  const dsr = dsrs.find((d) => d.sectionId === sec) || null;
  const data = { sec, date, prev, dsr, sessions: sessionsFor(sec, date, checkinRows), perCourse: null,
    situation: situationOf(dsr?.situation), prevSituation: situationOf(dsrPrev?.situation) };
  // 2) slower: trainees and attendance, loaded meanwhile
  const ready = traineeData(sec, date, prev).then((pc) => { data.perCourse = pc; drawSummary(); if (tab === 'trainees') redraw(); return pc; });
  ready.catch((e) => { console.error(e); toast('Could not load the trainees: ' + (e.message || e), 'err'); });

  const sentSecs = new Set(dsrs.filter((d) => d.sentAt || d.downloadedAt).map((d) => d.sectionId));
  const dirty = new Set();

  const head = h('div', { class: 'page-head' },
    h('h2', null, 'Daily report'),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn ghost', href: `#/daily/${addDays(date, -1)}` }, '‹'),
      h('input', { type: 'date', value: date, onchange: (e) => { if (e.target.value) location.hash = `#/daily/${e.target.value}`; } }),
      h('a', { class: 'btn ghost', href: `#/daily/${addDays(date, 1)}` }, '›')));
  const secPick = secs.length > 1 ? h('div', { class: 'chips' }, secs.map((s) =>
    h('button', { class: `chip ${s.id === sec ? 'on' : ''}`, onclick: () => { secSel = s.id; window.dispatchEvent(new HashChangeEvent('hashchange')); } },
      s.name, sentSecs.has(s.id) ? ' ✓' : ''))) : null;

  // ---- day situation ----
  const sitWrap = h('div');
  const setSituation = async (v, all, btn) => busy(btn, async () => {
    const who = S.me.name || S.me.email;
    const targets = all ? S.sections.filter((s) => coursesOf(s.id).length).map((s) => s.id) : [sec];
    await db.batch(targets.map((id) => ({ op: 'set', path: `dsr/${date}_${id}`, merge: true,
      data: { date, sectionId: id, situation: v, updatedBy: S.user.uid, updatedByName: who, updatedAt: db.now() } })));
    data.situation = v;
    forgetSituations();
    toast(all ? `${v} set for all sections.` : `Day set to ${v}.`);
    drawSituation(); drawSummary(); redraw();
  });
  const drawSituation = () => {
    mount(sitWrap,
      h('div', { class: 'row wrap' }, h('b', { class: 'small' }, 'Day situation'),
        h('div', { class: 'seg sit' }, SITUATIONS.map((v) => {
          const btn = h('button', { class: `${v} ${data.situation === v ? 'on' : ''}`, disabled: !editSec || data.situation === v, title: SIT_HELP[v] }, v);
          btn.onclick = () => setSituation(v, false, btn);
          return btn;
        })),
        isAdmin() && data.situation !== 'Normal' ? (() => { const a = h('button', { class: 'small ghost' }, `Set ${data.situation} for all sections`); a.onclick = () => setSituation(data.situation, true, a); return a; })() : null),
      h('div', { class: 'small muted' }, SIT_HELP[data.situation]));
  };

  const body = h('div');
  const summaryBar = h('div', { class: 'summary' });
  const drawSummary = () => {
    if (data.situation === 'OFF') { mount(summaryBar, h('span', { class: 'badge idle' }, 'OFF day: not counted')); return; }
    const absI = absentInstructors(data.sessions, data.situation).length;
    const parts = [h('span', { class: `badge ${absI ? 'bad' : 'ok'}` }, `${absI} instructor(s) absent`)];
    if (!data.perCourse) parts.push(h('span', { class: 'badge idle' }, 'Loading trainees…'));
    else {
      const ts = traineeSummary(data);
      parts.push(h('span', { class: `badge ${ts.absent ? 'warn' : 'ok'}` }, `${ts.absent} trainee(s) absent`),
        ts.rate !== null ? h('span', { class: 'badge idle' }, `Trainee attendance ${pct(ts.total - ts.absent, ts.total)} %`) : null,
        ts.courses.some((x) => !x.taken && x.total) ? h('span', { class: 'badge bad' }, `Attendance not taken: ${ts.courses.filter((x) => !x.taken && x.total).map((x) => x.c.code).join(', ')}`) : null);
    }
    if (data.situation === 'Riot') parts.push(h('span', { class: 'badge warn' }, 'Riot: absences count as authorized'));
    if (data.dsr?.sentAt) parts.push(h('span', { class: 'badge ok' }, `Sent by ${data.dsr.sentByName || ''}`));
    mount(summaryBar, parts);
  };

  // Write my periods (changed ones, and unrecorded ones that have started, as "completed").
  const saveAll = async () => {
    if (!editSec || data.situation === 'OFF') return 0;
    const ops = [];
    const who = S.me.name || S.me.email;
    for (const x of data.sessions) {
      if (!x.edit) continue;
      const changed = dirty.has(x.id);
      if (!changed && (x.ck || !started(date, x.s.period))) continue;
      const fields = { status: x.status, replacementId: x.status === 'P' ? '' : x.replacementId, remark: x.remark, markedBy: who, markedAt: db.now() };
      if (x.ck) ops.push({ op: 'update', path: `checkins/${x.id}`, data: fields });
      else {
        ops.push({ op: 'set', path: `checkins/${x.id}`, data: {
          date, dayStart: db.ts(dayStart(date)), courseCode: x.c.code, sectionId: x.c.sectionId || '', period: x.s.period,
          instructorId: x.s.instructorId || '', uid: S.user.uid, at: db.now(), ...fields,
        } });
      }
    }
    if (ops.length) await db.batch(ops);
    for (const x of data.sessions) if (x.edit && (dirty.has(x.id) || (!x.ck && started(date, x.s.period)))) x.ck = { ...(x.ck || { id: x.id }), status: x.status, markedBy: who };
    if (ops.length) ckCache.delete(date);
    dirty.clear();
    return ops.length;
  };

  const tabs = h('div', { class: 'tabs' },
    h('button', { class: tab === 'staff' ? 'on' : '', onclick: () => { tab = 'staff'; redraw(); } }, 'Staff DSR'),
    h('button', { class: tab === 'trainees' ? 'on' : '', onclick: () => { tab = 'trainees'; redraw(); } }, 'Trainees DSR'));
  const redraw = () => {
    tabs.querySelectorAll('button').forEach((x, i) => x.classList.toggle('on', (i === 0) === (tab === 'staff')));
    if (tab === 'staff') staffTab(body, data, editSec, date, dirty, drawSummary, saveAll);
    else if (!data.perCourse) mount(body, h('div', { class: 'card muted' }, 'Loading trainees…'));
    else traineesTab(body, data, editSec, date);
  };

  // ---- export ----
  const fileName = `DSR ${sectionName(sec)} ${date}.xlsx`;
  const build = async () => {
    await saveAll();
    await ready;
    const X = await excel();
    const wb = new X.Workbook();
    wb.creator = 'STC Management';
    addSheets(wb, data, '');
    return toBlob(wb);
  };
  const markDone = async (fields) => {
    if (!editSec) return;
    await db.set(`dsr/${date}_${sec}`, { date, sectionId: sec, situation: data.situation, ...fields }, true);
  };
  const dl = h('button', { class: 'primary' }, 'Download Excel');
  dl.addEventListener('click', () => busy(dl, async () => {
    saveBlob(await build(), fileName);
    await markDone({ downloadedAt: db.now(), downloadedBy: S.user.uid });
    toast('Report downloaded.');
  }));
  const to = h('input', { type: 'email', multiple: true, value: S.settings.dsrTo || '', placeholder: 'principal@example.com' });
  const send = h('button', { class: 'btn wa' }, 'Send report');
  send.addEventListener('click', () => busy(send, async () => {
    const blob = await build();
    const text = summaryText(data);
    const subject = `Daily Situation Report – ${sectionName(sec)} – ${fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`;
    const r = await shareFile(blob, fileName, subject, text);
    if (r === 'cancelled') return;
    if (r !== 'shared') {
      saveBlob(blob, fileName);
      location.href = `mailto:${encodeURIComponent(to.value.trim()).replace(/%2C/gi, ',').replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text + '\n\n(The Excel report was downloaded on this device: attach it to this email.)')}`;
      toast('The Excel file was downloaded. Attach it to the email that opens.');
    }
    await markDone({ sentAt: db.now(), sentBy: S.user.uid, sentByName: S.me.name || S.me.email, sentTo: to.value.trim() });
    data.dsr = { ...(data.dsr || {}), sentAt: true, sentByName: S.me.name || S.me.email };
    drawSummary();
  }));
  const all = isAdmin() || isStaff() ? h('button', { class: 'ghost' }, 'Download all sections') : null;
  all?.addEventListener('click', () => busy(all, async () => {
    await saveAll();
    const X = await excel();
    const wb = new X.Workbook();
    const rows = await checkinsOn(date, true);
    for (const s of S.sections) {
      if (!coursesOf(s.id).length) continue;
      addSheets(wb, await loadSection(s.id, date, rows), s.name + ' ');
    }
    saveBlob(await toBlob(wb), `DSR all sections ${date}.xlsx`);
    toast('Report downloaded.');
  }));

  mount(main, head, secPick,
    h('div', { class: 'muted' }, `${sectionName(sec)} · ${fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`),
    sitWrap, summaryBar, tabs, body,
    h('h3', null, 'Report'),
    h('div', { class: 'card stack' },
      h('div', { class: 'small muted' }, 'One Excel file with the Staff DSR and Trainees DSR sheets. On a phone, "Send report" opens the share menu (Gmail, WhatsApp…) with the file attached. On a computer it downloads the file and opens an email to attach it to.'),
      h('label', null, 'Send to', to),
      h('div', { class: 'row wrap' }, dl, send, all)));
  drawSituation();
  drawSummary();
  redraw();
}

function staffTab(body, data, edit, date, dirty, drawSummary, saveAll) {
  if (data.situation === 'OFF') { mount(body, h('div', { class: 'card' }, 'OFF day: the periods are not counted.')); return; }
  if (!data.sessions.length) { mount(body, h('div', { class: 'card' }, `No periods on ${DAY_NAMES[weekdayOf(date)]} in this section.`)); return; }
  const mineEditable = data.sessions.some((x) => x.edit);
  const saveBtn = h('button', { class: 'primary', disabled: !edit || !mineEditable }, 'Save periods');
  saveBtn.addEventListener('click', () => busy(saveBtn, async () => { const n = await saveAll(); toast(n ? 'Saved.' : 'Nothing to save.'); staffTab(body, data, edit, date, dirty, drawSummary, saveAll); }));
  const insOptions = (val) => [h('option', { value: '' }, '— no replacement —'),
    ...S.instructors.filter((i) => !i.placeholder).map((i) => h('option', { value: i.id, selected: i.id === val }, i.name))];

  const row = (x) => {
    const p = period(x.s.period);
    const can = edit && x.edit;
    const wrap = h('div', { class: 'item sess' });
    const draw = () => {
      const seg = h('div', { class: 'seg' }, [['P', 'Completed'], ['S', 'S'], ['U', 'U']].map(([v, label]) =>
        h('button', { class: `${v} ${x.status === v ? 'on' : ''}`, disabled: !can, title: v === 'P' ? 'Period completed' : `Not completed: ${ABS[v]}`,
          onclick: () => { x.status = v; dirty.add(x.id); draw(); drawSummary(); } }, label)));
      wrap.className = `item sess ${x.status === 'P' ? 'ok' : 'bad'} ${x.own ? '' : 'common'}`;
      mount(wrap,
        h('div', { class: 'pbox' }, h('b', null, `P${x.s.period}`), h('div', { class: 'tiny muted' }, p ? p.start : '')),
        h('div', { class: 'grow' },
          h('b', null, x.c.code), h('span', { class: 'small', dir: 'auto' }, ` · ${x.s.subject}`),
          h('div', { class: 'small muted' }, `Room ${x.s.room || '—'}`),
          h('div', { class: 'tiny' },
            x.ck?.status === 'P' && x.ck.uid && !x.ck.markedBy ? h('span', { class: 'badge ok' }, 'Checked in') : null,
            !x.ck ? h('span', { class: 'badge idle' }, !started(date, x.s.period) ? 'Not started yet' : x.own ? 'No check-in · completed by default' : 'No check-in yet') : null,
            x.ck?.markedBy ? h('span', { class: 'muted' }, ` set by ${x.ck.markedBy}`) : null,
            !x.own && x.status !== 'P' && x.replacementId ? h('span', null, ` · replaced by ${instructorName(x.replacementId)}`) : null,
            !x.own ? h('div', { class: 'muted' }, 'Their own senior instructor records this period.') : null)),
        seg,
        x.status !== 'P' && x.own ? h('div', { class: 'extra' },
          h('select', { disabled: !can, onchange: (e) => { x.replacementId = e.target.value; dirty.add(x.id); } }, insOptions(x.replacementId)),
          h('input', { value: x.remark, disabled: !can, placeholder: 'Remark (e.g. sick leave)', oninput: (e) => { x.remark = e.target.value; dirty.add(x.id); } })) : null);
    };
    draw();
    return wrap;
  };

  // One block per instructor, their periods in time order.
  const byInstructor = (list) => {
    const m = new Map();
    for (const x of list) {
      const k = x.s.instructorId || `?${x.s.instructor}`;
      (m.get(k) || m.set(k, []).get(k)).push(x);
    }
    return [...m.values()].map((l) => l.sort((a, b) => a.s.period - b.s.period))
      .sort((a, b) => instructorName(a[0].s.instructorId, a[0].s.instructor).localeCompare(instructorName(b[0].s.instructorId, b[0].s.instructor)));
  };
  const block = (l) => {
    const x0 = l[0];
    const missed = l.filter((x) => x.status !== 'P').length;
    return h('div', { class: 'insblock' },
      h('div', { class: 'row wrap inshead' },
        h('b', null, instructorName(x0.s.instructorId, x0.s.instructor)),
        h('span', { class: 'small muted' }, `${l.length} period(s)`),
        !x0.own ? h('span', { class: 'badge idle small' }, `common · ${sectionName(instructorSection(x0.s.instructorId, x0.c))}`) : null,
        missed ? h('span', { class: 'badge bad small' }, `${missed} not completed`) : null),
      h('div', { class: 'list' }, l.map(row)));
  };
  const groups = [
    ['Our instructors', byInstructor(data.sessions.filter((x) => x.own))],
    ['Common instructors (from other sections) in our courses', byInstructor(data.sessions.filter((x) => !x.own))],
  ].filter(([, l]) => l.length);
  mount(body,
    h('p', { class: 'small muted' }, 'Every period counts as completed unless you mark it S (authorized absence) or U (unauthorized). Add the replacement instructor if someone covered it. Periods with no check-in are saved as completed when you save or send the report.'),
    groups.map(([title, list]) => [h('h3', null, title), list.map(block)]),
    h('div', { class: 'row sticky-actions' }, saveBtn));
}

function traineesTab(body, data, edit, date) {
  const ts = traineeSummary(data);
  const setPrev = async (x, v, btn) => busy(btn, async () => {
    const id = `${x.c.code}_${data.prev}`;
    await db.set(`attendance/${id}`, { courseCode: x.c.code, date: data.prev, dayStart: db.ts(dayStart(data.prev)), daily: { [x.t.id]: v },
      updatedBy: S.user.uid, updatedByName: S.me.name || S.me.email, updatedAt: db.now() }, true);
    await db.add(`attendance/${id}/log`, { courseCode: x.c.code, by: S.user.uid, byName: S.me.name || S.me.email, at: db.now(), detail: `Day ${x.t.name} → ${v} (daily report)` });
    const p = data.perCourse.find((y) => y.c.code === x.c.code);
    p.attPrev = { ...(p.attPrev || {}), daily: { ...(p.attPrev?.daily || {}), [x.t.id]: v } };
    toast(`${x.t.name}: ${ABS[v]}.`);
    traineesTab(body, data, edit, date);
  });
  mount(body,
    data.situation === 'OFF' ? h('div', { class: 'card' }, 'OFF day: trainee attendance is not counted.') : null,
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Course'), h('th', null, 'Absent'), h('th', null, 'Trainees'), h('th', null, ''))),
      h('tbody', null, ts.courses.map((x) => h('tr', null,
        h('td', null, h('b', null, x.c.code), ' ', h('span', { class: 'small muted' }, x.c.name)),
        h('td', null, x.taken ? x.absent : '—'), h('td', null, x.total),
        h('td', null, !x.total ? h('span', { class: 'small muted' }, 'No trainees') : !x.taken ? h('span', { class: 'badge bad' }, 'Not taken')
          : canSee(x.c.code) ? h('a', { href: `#/attendance/${x.c.code}/${date}` }, 'Open') : null))),
        h('tr', null, h('th', null, 'Total'), h('th', null, ts.absent), h('th', null, ts.total),
          h('th', null, ts.rate !== null ? `${pct(ts.total - ts.absent, ts.total)} % present` : ''))))),
    h('h3', null, `Absent today (${ts.today.length})`),
    ts.today.length ? h('div', { class: 'list' }, ts.today.map((x) => h('div', { class: 'item' },
      h('div', { class: 'grow', dir: 'auto' }, h('b', null, x.t.name), h('div', { class: 'small muted' }, x.c.code)),
      h('span', { class: `badge ${x.a.state === 'S' ? 'warn' : 'bad'}` }, x.a.daily ? ABS[x.a.state] : `Periods: ${x.a.state}`)))) : h('p', { class: 'muted' }, 'No absent trainees recorded.'),
    h('h3', null, `Absent on ${fmtDate(data.prev)} (${ts.yesterday.length})`),
    data.prevSituation !== 'Normal' ? h('p', { class: 'small' }, h('span', { class: 'badge warn' }, data.prevSituation), ' ', SIT_HELP[data.prevSituation]) : null,
    h('p', { class: 'small muted' }, 'How each absence of the previous school day is considered. Change it when a trainee brings an excuse.'),
    ts.yesterday.length ? h('div', { class: 'list' }, ts.yesterday.map((x) => {
      const bS = h('button', { class: `small ${x.raw === 'S' ? 'primary' : ''}`, disabled: !edit || x.raw === 'S' }, 'S');
      const bU = h('button', { class: `small ${x.raw === 'U' ? 'danger' : ''}`, disabled: !edit || x.raw === 'U' }, 'U');
      bS.onclick = () => setPrev(x, 'S', bS); bU.onclick = () => setPrev(x, 'U', bU);
      return h('div', { class: 'item' },
        h('div', { class: 'grow', dir: 'auto' }, h('b', null, x.t.name), h('div', { class: 'small muted' }, `${x.c.code} · ${ABS[x.v]}`)), bS, bU);
    })) : h('p', { class: 'muted' }, 'No absent trainees on that day.'));
}

function summaryText(data) {
  if (data.situation === 'OFF') return `Daily Situation Report – ${sectionName(data.sec)} – ${DAY_NAMES[weekdayOf(data.date)]} ${data.date}\nSituation: OFF (day not counted)`;
  const absI = absentInstructors(data.sessions, data.situation);
  const ts = traineeSummary(data);
  return [
    `Daily Situation Report – ${sectionName(data.sec)} – ${DAY_NAMES[weekdayOf(data.date)]} ${data.date}`,
    `Situation: ${data.situation}${data.situation === 'Riot' ? ' (absences authorized)' : ''}`,
    `Instructors absent: ${absI.length}${absI.length ? ' (' + absI.map((r) => `${r.name}: ${r.list.map((x) => 'P' + x.s.period).join(', ')}`).join('; ') + ')' : ''}`,
    `Trainees absent: ${ts.absent} of ${ts.total}${ts.rate !== null ? ` (attendance ${pct(ts.total - ts.absent, ts.total)} %)` : ''}`,
  ].join('\n');
}

const TNR = (size = 12, bold = false, extra = {}) => ({ name: 'Times New Roman', size, bold, ...extra });
const C = { horizontal: 'center', vertical: 'middle', wrapText: true };
const L = { horizontal: 'left', vertical: 'middle', wrapText: true };

function header(ws, data, situationRow) {
  put(ws, 'A1:I1', CENTRE_NAME, { font: TNR(14, true), alignment: C });
  put(ws, 'A2:I2', 'Daily  Situation  Report', { font: TNR(12, true, { underline: true }), alignment: C });
  put(ws, 'B4', 'Section :', { font: TNR(12, true) });
  put(ws, 'C4:E4', sectionName(data.sec), { font: TNR(14, true), alignment: L });
  put(ws, 'G4', 'Day:', { font: TNR(12, true) });
  put(ws, 'H4:I4', DAY_NAMES[weekdayOf(data.date)], { font: TNR(12), alignment: L });
  put(ws, 'G5', 'Date:', { font: TNR(12, true) });
  put(ws, 'H5:I5', new Date(data.date + 'T00:00:00Z'), { font: TNR(12), alignment: L, numFmt: 'dd/mm/yyyy' });
  if (situationRow) {
    put(ws, `A${situationRow}`, 'I -', { font: TNR(12, true), alignment: C });
    put(ws, `B${situationRow}`, 'Situation :', { font: TNR(12, true) });
  } else put(ws, 'B5', 'Situation :', { font: TNR(12, true) });
  put(ws, situationRow ? `C${situationRow}:F${situationRow}` : 'C5:E5', { Normal: 'Normal', Riot: 'Riot (absences authorized)', OFF: 'OFF (day not counted)' }[data.situation], { font: TNR(12), alignment: L });
}

function setup(ws) {
  ws.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } };
}

function signature(ws, r, data) {
  const sec = section(data.sec);
  put(ws, `A${r}:D${r}`, 'Senior Instructor Signature: ', { font: TNR(13, true), alignment: L });
  put(ws, `E${r}:I${r}`, sec?.seniorName || '', { font: TNR(13, true), alignment: L });
}

export function addSheets(wb, data, prefix) {
  staffSheet(wb.addWorksheet(sheetName(wb, `${prefix}Staff DSR`)), data);
  traineeSheet(wb.addWorksheet(sheetName(wb, `${prefix}Trainees DSR`)), data);
}

function staffSheet(ws, data) {
  setup(ws);
  ws.columns = [6, 12, 12, 12, 8, 14, 8, 11, 18].map((width) => ({ width }));
  header(ws, data, 6);
  const absent = absentInstructors(data.sessions, data.situation);
  put(ws, 'A7', 'II -', { font: TNR(12, true), alignment: C });
  put(ws, 'B7:D7', "Instructors' Attendance : ", { font: TNR(12, true) });
  put(ws, 'E7', absent.length, { font: TNR(12, true), alignment: C });
  put(ws, 'F7', absent.length === 1 ? 'absentee' : 'absentees', { font: TNR(12) });

  put(ws, 'A9:D10', 'Name of Absent Instructors', { font: TNR(12, true), alignment: C });
  put(ws, 'E9:H9', 'Replacement', { font: TNR(12, true), alignment: C });
  put(ws, 'E10:G10', 'Instructors', { font: TNR(11, true), alignment: C });
  put(ws, 'H10', 'Periods', { font: TNR(11, true), alignment: C });
  put(ws, 'I9:I10', 'Remarks', { font: TNR(12, true), alignment: C });
  let r = 11;
  const blocks = absent.length ? absent : [null];
  blocks.forEach((a, i) => {
    const n = a ? a.groups.length : 1;
    const end = r + n - 1;
    put(ws, n > 1 ? `A${r}:A${end}` : `A${r}`, i + 1, { font: TNR(12), alignment: C });
    put(ws, `B${r}:D${end}`, a ? a.name : 'None', { font: TNR(14, true), alignment: C });
    put(ws, n > 1 ? `I${r}:I${end}` : `I${r}`, a ? a.remark : '', { font: TNR(10), alignment: C });
    (a ? a.groups : [{ replacement: '', periods: [] }]).forEach((g, j) => {
      put(ws, `E${r + j}:G${r + j}`, g.replacement, { font: TNR(12), alignment: C });
      put(ws, `H${r + j}`, g.periods.join(', '), { font: TNR(11), alignment: C });
      ws.getRow(r + j).height = 22;
    });
    r = end + 1;
  });
  border(ws, `A9:I${r - 1}`, medium);

  r += 1;
  put(ws, `A${r}:I${r}`, "III - Trainees' Attendance", { font: TNR(12, true), alignment: L });
  r += 1;
  const top = r;
  put(ws, `A${r}:A${r + 1}`, 'No.', { font: TNR(12, true), alignment: C });
  put(ws, `B${r}:B${r + 1}`, 'Course', { font: TNR(12, true), alignment: C });
  put(ws, `C${r}:C${r + 1}`, 'Number of Absentees', { font: TNR(11, true), alignment: C });
  put(ws, `D${r}:D${r + 1}`, 'Total No. of Trainees', { font: TNR(11, true), alignment: C });
  r += 2;
  const ts = traineeSummary(data);
  const first = r;
  ts.courses.forEach((x, i) => {
    put(ws, `A${r}`, i + 1, { font: TNR(12), alignment: C });
    put(ws, `B${r}`, `${x.c.code}${x.c.level ? ' ' + x.c.level : ''}`, { font: TNR(11), alignment: C });
    put(ws, `C${r}`, x.taken ? x.absent : x.total ? 'not taken' : '—', { font: TNR(12), alignment: C });
    put(ws, `D${r}`, x.total, { font: TNR(12), alignment: C });
    r++;
  });
  put(ws, `A${r}:B${r}`, 'Total', { font: TNR(11, true), alignment: C });
  put(ws, `C${r}`, { formula: `SUM(C${first}:C${Math.max(first, r - 1)})`, result: ts.absent }, { font: TNR(12, true), alignment: C });
  put(ws, `D${r}`, ts.total, { font: TNR(12, true), alignment: C });
  const tot = r;
  r++;
  put(ws, `A${r}:D${r}`, 'Attendance percentage', { font: TNR(12, true), alignment: { horizontal: 'right', vertical: 'middle' } });
  put(ws, `E${r}`, data.situation === 'OFF' ? 'OFF' : ts.rate !== null ? { formula: `(D${tot}-C${tot})/D${tot}`, result: ts.rate } : '', { font: TNR(12, true), alignment: C, numFmt: '0.0%' });
  border(ws, `A${top}:D${r}`, medium);
  ws.getCell(`E${r}`).border = { top: medium, left: medium, bottom: medium, right: medium };
  signature(ws, r + 2, data);
}

function traineeSheet(ws, data) {
  setup(ws);
  ws.columns = [6, 10, 10, 10, 10, 9, 9, 9, 9].map((width) => ({ width }));
  header(ws, data, 0);
  const ts = traineeSummary(data);
  const table = (r, title, state, rows) => {
    put(ws, `A${r}`, 'No', { font: TNR(12, true), alignment: C });
    put(ws, `B${r}:E${r}`, title, { font: TNR(12, true), alignment: C });
    put(ws, `F${r}:G${r}`, state, { font: TNR(11, true), alignment: C });
    put(ws, `H${r}:I${r}`, 'Course', { font: TNR(12, true), alignment: C });
    const start = r;
    const n = Math.max(rows.length, 3);
    for (let i = 0; i < n; i++) {
      const x = rows[i];
      r++;
      put(ws, `A${r}`, i + 1, { font: TNR(12), alignment: C });
      put(ws, `B${r}:E${r}`, x ? x.name : '', { font: TNR(12), alignment: L });
      put(ws, `F${r}:G${r}`, x ? x.state : '', { font: TNR(12, x?.state === 'U'), alignment: C });
      put(ws, `H${r}:I${r}`, x ? x.course : '', { font: TNR(12), alignment: C });
    }
    border(ws, `A${start}:I${r}`, medium);
    return r;
  };
  let r = table(7, 'Trainees Name', 'Absence State',
    ts.today.map((x) => ({ name: x.t.name, state: x.a.state, course: x.c.code })));
  r = table(r + 2, 'Absent Trainees Name', `Yesterday State (${fmtDate(data.prev, { day: 'numeric', month: 'short' })})`,
    ts.yesterday.map((x) => ({ name: x.t.name, state: x.v, course: x.c.code })));
  put(ws, `A${r + 2}:I${r + 2}`, 'S = authorized absence · U = unauthorized absence · S (P3) = absent in period 3 only', { font: TNR(9, false, { italic: true }), alignment: L });
  signature(ws, r + 4, data);
}

