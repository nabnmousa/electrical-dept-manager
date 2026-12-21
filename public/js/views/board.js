import * as db from '../db.js';
import { h, mount, beirut, waLink, fmtDate, toMin, isGroupLink } from '../util.js';
import { S, liveStatus, instructorName, instructor, sectionName, canSee, slotsOn, period, instructorSection, mySectionOnly, commonCourses } from '../state.js';

const LABEL = {
  in: ['In session', 'ok'],
  late: ['Not started', 'bad'],
  starting: ['Starting', 'warn'],
  absent: ['Instructor absent', 'bad'],
  break: ['Break / free period', 'idle'],
  before: ['Not started yet today', 'idle'],
  after: ['Finished for today', 'idle'],
  off: ['No classes today', 'idle'],
};

let filter = null; // section chip; starts on my own section
let filterOwner = '';
let tab = 'courses';

export async function renderBoard(main) {
  if (filter === null || filterOwner !== S.user.uid) {
    filterOwner = S.user.uid;
    filter = S.sections.some((x) => x.id === S.me.sectionId) ? S.me.sectionId : 'all';
  }
  let checkins = {};
  const body = h('div');
  const clock = h('span', { class: 'clock' });

  const draw = () => {
    const b = beirut();
    clock.textContent = `${fmtDate(b.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${b.hhmm}`;
    // A senior sees only their section and its common courses (other sections' courses where their
    // instructors teach); the Instructors tab shows their own instructors and the common ones.
    const only = mySectionOnly();
    if (only) filter = only;
    const common = only ? commonCourses(only) : [];
    const courses = [...S.courses.filter((c) => filter === 'all' || c.sectionId === filter), ...common];
    const chips = only ? h('div', { class: 'muted small' }, `${sectionName(only)}${common.length ? ' and its common courses' : ''}`)
      : h('div', { class: 'chips' },
        [{ id: 'all', name: 'All' }, ...S.sections].map((s) =>
          h('button', { class: `chip ${filter === s.id ? 'on' : ''}`, onclick: () => { filter = s.id; draw(); } }, s.name)));
    const tabs = h('div', { class: 'tabs' },
      h('button', { class: tab === 'courses' ? 'on' : '', onclick: () => { tab = 'courses'; draw(); } }, 'Courses'),
      h('button', { class: tab === 'instructors' ? 'on' : '', onclick: () => { tab = 'instructors'; draw(); } }, 'Instructors'));

    if (!S.courses.length) {
      mount(body, h('div', { class: 'card' }, 'No timetable yet. The administrator imports it from the Admin page.'));
      return;
    }
    const content = tab === 'courses' ? courseGrid(courses, checkins, b) : instructorList(filter, checkins, b);
    const counts = courses.reduce((acc, c) => { const st = liveStatus(c, checkins, b).state; acc[st] = (acc[st] || 0) + 1; return acc; }, {});
    mount(body, tabs, chips,
      h('div', { class: 'summary' },
        h('span', { class: 'badge ok' }, `${counts.in || 0} in session`),
        h('span', { class: 'badge warn' }, `${counts.starting || 0} starting`),
        h('span', { class: 'badge bad' }, `${(counts.late || 0) + (counts.absent || 0)} not started / absent`)),
      content);
  };

  mount(main, h('div', { class: 'page-head' }, h('h2', null, 'Live board'), clock), body);
  const unsub = db.watch('checkins', [['date', '==', beirut().date]], (rows) => {
    checkins = Object.fromEntries(rows.map((r) => [r.id, r]));
    draw();
  }, (e) => { console.error(e); draw(); });
  draw();
  const timer = setInterval(draw, 30000);
  return () => { unsub(); clearInterval(timer); };
}

function waBtn(phone, text, label = 'WhatsApp') {
  const link = waLink(phone, text);
  return link ? h('a', { class: 'btn wa', href: link, target: '_blank', rel: 'noopener' }, label) : null;
}

function courseGrid(courses, checkins, b) {
  return h('div', { class: 'grid' }, courses.map((c) => {
    const st = liveStatus(c, checkins, b);
    const [label, kind] = LABEL[st.state];
    const slot = st.slot;
    const ins = slot ? instructor(slot.instructorId) : null;
    const nx = st.next;
    const np = nx ? period(nx.period) : null;
    return h('div', { class: `card course ${kind}` },
      h('div', { class: 'row between' },
        h('div', null, h('b', { class: 'code' }, c.code), ' ', h('span', { class: 'muted small' }, c.level)),
        h('span', { class: `badge ${kind}` }, label)),
      h('div', { class: 'cname' }, c.name),
      h('div', { class: 'muted small' }, sectionName(c.sectionId)),
      slot ? h('div', { class: 'now' },
        h('div', { class: 'subject', dir: 'auto' }, slot.subject),
        h('div', null, `Period ${slot.period} · ${st.period.start}–${st.period.end} · `, h('b', null, slot.room || '—')),
        h('div', { class: 'row' },
          h('span', null, instructorName(slot.instructorId, slot.instructor)),
          st.checkin?.status === 'P' && st.checkin?.at ? h('span', { class: 'muted small' }, ` checked in ${timeOf(st.checkin.at)}`) : null,
          st.checkin?.replacementId ? h('span', { class: 'small' }, ` · replaced by ${instructorName(st.checkin.replacementId)}`) : null)) : null,
      nx ? h('div', { class: 'next muted small', dir: 'auto' }, `Next: P${nx.period} ${np?.start || ''} · ${nx.subject} · ${instructorName(nx.instructorId, nx.instructor)}`) : null,
      h('div', { class: 'row wrap actions' },
        ins ? waBtn(ins.phone, `Hello ${ins.name}, about ${c.code} period ${slot.period}:`, `Message ${ins.name.split(' ')[0]}`) : null,
        isGroupLink(c.whatsappGroup) ? h('a', { class: 'btn wa', href: c.whatsappGroup, target: '_blank', rel: 'noopener' }, 'Course group') : null,
        canSee(c.code) ? h('a', { class: 'btn', href: `#/attendance/${c.code}/${b.date}` }, 'Attendance') : null,
        h('a', { class: 'btn ghost', href: `#/course/${c.code}` }, 'Details')));
  }));
}

// With a section chip on: the section's own instructors with ALL their periods today (in any section),
// then "common" instructors of other sections with their periods in this section's courses only.
function instructorList(sec, checkins, b) {
  const today = S.courses.flatMap((c) => slotsOn(c, b.weekday).map((s) => ({ ...s, c })));
  const rows = S.instructors.map((ins) => {
    const all = today.filter((s) => s.instructorId === ins.id);
    if (!all.length) return null;
    const own = sec === 'all' || instructorSection(ins.id) === sec;
    const mine = (own ? all : all.filter((s) => (s.c.sectionId || '') === sec)).sort((x, y) => x.period - y.period);
    if (!mine.length) return null;
    const cur = mine.find((s) => { const p = period(s.period); return p && b.minutes >= toMin(p.start) && b.minutes < toMin(p.end); });
    const next = mine.find((s) => { const p = period(s.period); return p && toMin(p.start) > b.minutes; });
    let state = 'idle';
    let text = next ? `Free · next P${next.period} ${next.c.code} (${next.room})` : 'Done for today';
    if (cur) {
      const ck = checkins[`${b.date}_${cur.c.code}_${cur.period}`];
      const p = period(cur.period);
      if (ck?.status === 'P') { state = 'ok'; text = `Teaching ${cur.c.code} in ${cur.room} · checked in ${timeOf(ck.at)}`; }
      else if (ck) { state = 'bad'; text = `Marked ${ck.status === 'S' ? 'authorized absence' : 'unauthorized absence'} for ${cur.c.code}${ck.replacementId ? ` · replaced by ${instructorName(ck.replacementId)}` : ''}`; }
      else if (b.minutes >= toMin(p.start) + 10) { state = 'bad'; text = `Should be in ${cur.c.code} (${cur.room}) — not checked in`; }
      else { state = 'warn'; text = `Starting ${cur.c.code} in ${cur.room}`; }
    }
    return { ins, state, text, mine, common: !own };
  }).filter(Boolean);
  if (!rows.length) return h('div', { class: 'card' }, 'No instructor has sessions today.');
  const order = { bad: 0, warn: 1, ok: 2, idle: 3 };
  rows.sort((a, b2) => (a.common - b2.common) || order[a.state] - order[b2.state] || a.ins.name.localeCompare(b2.ins.name));
  return h('div', { class: 'list' }, rows.map((r) =>
    h('div', { class: `item ${r.state}` },
      h('span', { class: `dot ${r.state}` }),
      h('div', { class: 'grow' }, h('b', null, r.ins.name),
        r.common ? h('span', { class: 'badge idle small' }, `common · ${sectionName(instructorSection(r.ins.id))}`) : null,
        h('div', { class: 'small muted' }, r.text, ` · ${r.mine.length} period(s) ${r.common ? 'here ' : ''}today`),
        h('div', { class: 'pstrip' }, r.mine.map((s) => periodChip(s, checkins, b)))),
      waBtn(r.ins.phone, `Hello ${r.ins.name},`))));
}

// One of today's periods for an instructor: P3 · EE · room, coloured by what happened.
function periodChip(s, checkins, b) {
  const p = period(s.period);
  const ck = checkins[`${b.date}_${s.c.code}_${s.period}`];
  const started = p && b.minutes >= toMin(p.start);
  const over = p && b.minutes >= toMin(p.end);
  let kind = 'idle'; let mark = '';
  if (ck?.status === 'P') { kind = 'ok'; mark = '✓'; }
  else if (ck) { kind = 'bad'; mark = ck.status + (ck.replacementId ? ` → ${instructorName(ck.replacementId).split(' ')[0]}` : ''); }
  else if (started && !over) { kind = b.minutes >= toMin(p.start) + 10 ? 'bad' : 'warn'; mark = 'now'; }
  else if (over) { kind = 'miss'; mark = 'no check-in'; }
  return h('span', { class: `pchip ${kind}`, title: `${p ? `${p.start}–${p.end} · ` : ''}${s.subject}`, dir: 'auto' },
    h('b', null, `P${s.period}`), ` ${s.c.code}${s.room ? ' · ' + s.room : ''}`, mark ? h('span', { class: 'pmark' }, ` ${mark}`) : null);
}

function timeOf(v) {
  const d = db.toDate(v);
  return d ? beirut(d).hhmm : '';
}
