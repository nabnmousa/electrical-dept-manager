// AI assistant: answers questions about the centre's data with Gemini (Firebase AI Logic, free tier).
//
// Privacy: the data sent to Gemini never holds a person's name. Instructors become I1, I2… and trainees
// T1, T2…; the names typed in a question are swapped for their codes before sending, and the codes in
// the answer are swapped back to names on this device only.
// Scope: a senior's data is limited to their section; admin and staff get the whole centre.
import * as db from '../db.js';
import { h, mount, busy, beirut, weekdayOf, monthDays, DAY_NAMES, byName } from '../util.js';
import {
  S, isAdmin, sectionName, slotsOn, instructorSection, mySectionOnly,
  traineesOf, situationsOf, countedAttendance, aiModel, aiModels, appCheckSetting,
} from '../state.js';
import { download } from '../xl.js';

const chat = { history: [], items: [], owner: '', range: 'month' }; // kept while the app is open
let ctxCache = null; // { key, at, text, names: {code: name}, codes: [[name, code]] }

const RANGES = { month: 'This month', three: 'Last 3 months', year: 'Academic year' };
const QUICK = [
  'Summarize trainee attendance this month, course by course.',
  'Which trainees have the most unauthorized absences? Show a table.',
  'An instructor is absent now. Who is free to replace them? Prefer the same section and subject.',
  'Which rooms are free now and for the rest of today?',
  'Instructor attendance this month: who missed the most periods?',
  'Write a short report of today’s situation for the principal.',
];

// ---------- the data, as compact text with codes instead of names ----------
function rangeStart(range, today) {
  const [y, m] = today.split('-').map(Number);
  if (range === 'year') return `${m >= 9 ? y : y - 1}-09-01`;
  if (range === 'three') { const d = new Date(Date.UTC(y, m - 3, 1)); return d.toISOString().slice(0, 10); }
  return `${today.slice(0, 7)}-01`;
}

async function buildContext(range) {
  const b = beirut();
  const only = mySectionOnly();
  const key = `${S.user.uid}|${only}|${range}|${b.date}`;
  if (ctxCache && ctxCache.key === key && Date.now() - ctxCache.at < 10 * 60e3) return ctxCache;

  const courses = S.courses.filter((c) => !only || c.sectionId === only);
  const names = {}; const codes = [];
  const insCode = new Map();
  S.instructors.forEach((i, n) => { const c = `I${n + 1}`; insCode.set(i.id, c); names[c] = i.name; codes.push([i.name, c]); });
  const I = (id, fallback) => insCode.get(id) || (fallback ? '(vacant)' : '-');

  const from = rangeStart(range, b.date);
  const month = b.date.slice(0, 7);
  const [perCourse, checkins] = await Promise.all([
    Promise.all(courses.map(async (c) => {
      const [trainees, att, sits] = await Promise.all([
        traineesOf(c.code), db.list('attendance', [['courseCode', '==', c.code]]), situationsOf(c.sectionId || ''),
      ]);
      return { c, trainees: [...trainees].sort(byName), att: countedAttendance(att, sits).filter((a) => a.date >= from && a.date <= b.date) };
    })),
    db.list('checkins', [['date', '>=', `${month}-01`], ['date', '<=', `${month}-31`]]),
  ]);
  const ck = Object.fromEntries(checkins.map((x) => [x.id, x]));
  const tCode = new Map();
  for (const p of perCourse) for (const t of p.trainees) { const c = `T${tCode.size + 1}`; tCode.set(t.id, c); names[c] = t.name; codes.push([t.name, c]); }

  const L = [];
  const periods = S.settings.periods || [];
  L.push(`NOW: ${DAY_NAMES[b.weekday]} ${b.date} ${b.hhmm} (Asia/Beirut). Working days Monday to Thursday.`);
  L.push(`PERIODS: ${periods.map((p) => `P${p.period} ${p.start}-${p.end}`).join(', ')}`);
  L.push(`SCOPE: ${only ? `section ${sectionName(only)} only` : 'whole centre'}. Data range for trainee attendance: ${from} to ${b.date} (${RANGES[range]}). Instructor attendance: ${month}.`);
  L.push('CODES: I<n> = instructor, T<n> = trainee. Always write people as their codes.');
  L.push(`SECTIONS: ${S.sections.map((s) => `${s.id}=${s.name}`).join('; ')}`);
  L.push('INSTRUCTORS (code | section | vacant? | periods per week | subjects):');
  for (const i of S.instructors) {
    const mine = S.courses.flatMap((c) => (c.slots || []).filter((s) => s.instructorId === i.id));
    L.push(`${I(i.id)} | ${instructorSection(i.id) || '-'} | ${i.placeholder ? 'vacant' : ''} | ${mine.length} | ${[...new Set(mine.map((s) => s.subject))].join(', ')}`);
  }
  L.push('COURSES (code | name | level | section | active trainees):');
  for (const p of perCourse) L.push(`${p.c.code} | ${p.c.name} | ${p.c.level || ''} | ${p.c.sectionId || '-'} | ${p.trainees.filter((t) => t.status !== 'inactive').length}`);
  L.push('WEEKLY TIMETABLE of the whole centre (day | period | course | subject | instructor | room):');
  for (const c of S.courses) for (const s of [...(c.slots || [])].sort((x, y) => x.day - y.day || x.period - y.period)) {
    L.push(`${DAY_NAMES[s.day].slice(0, 3)} | P${s.period} | ${c.code} | ${s.subject} | ${I(s.instructorId, true)} | ${s.room || '-'}`);
  }

  // Today: what happened in every period, and who / which room is free (for replacements).
  const today = S.courses.flatMap((c) => slotsOn(c, b.weekday).map((s) => ({ c, s })));
  if (today.length) {
    L.push(`TODAY'S PERIODS (period | course | instructor | status: P=checked in/completed, S/U=absent, none=no check-in yet | replacement):`);
    for (const { c, s } of today.sort((x, y) => x.s.period - y.s.period)) {
      if (only && c.sectionId !== only && instructorSection(s.instructorId, c) !== only) continue;
      const k = ck[`${b.date}_${c.code}_${s.period}`];
      L.push(`P${s.period} | ${c.code} | ${I(s.instructorId, true)} | ${k?.status || 'none'} | ${k?.replacementId ? I(k.replacementId) : ''}`);
    }
    const rooms = [...new Set(S.courses.flatMap((c) => (c.slots || []).map((s) => s.room)).filter(Boolean))].sort();
    L.push('FREE TODAY (period | free instructors with their section | free rooms):');
    for (const p of periods) {
      const busyI = new Set(today.filter((x) => x.s.period === p.period).map((x) => x.s.instructorId));
      const busyR = new Set(today.filter((x) => x.s.period === p.period).map((x) => x.s.room));
      const freeI = S.instructors.filter((i) => !i.placeholder && !busyI.has(i.id)).map((i) => `${I(i.id)}(${instructorSection(i.id) || '-'})`);
      L.push(`P${p.period} ${p.start} | ${freeI.join(' ')} | ${rooms.filter((r) => !busyR.has(r)).join(' ')}`);
    }
  } else L.push('TODAY: no classes.');

  // Trainee attendance per trainee over the range.
  L.push('TRAINEE ATTENDANCE (course | trainee | days P | days S | days U | period-only S | period-only U | last absence | status):');
  for (const p of perCourse) for (const t of p.trainees) {
    const n = { P: 0, S: 0, U: 0, pS: 0, pU: 0 }; let last = '';
    for (const d of p.att) {
      const v = d.daily?.[t.id]; if (v) n[v]++;
      if (v === 'S' || v === 'U') last = d.date;
      for (const m of Object.values(d.periods || {})) { if (m[t.id] === 'S') n.pS++; if (m[t.id] === 'U') n.pU++; }
    }
    L.push(`${p.c.code} | ${tCode.get(t.id)} | ${n.P} | ${n.S} | ${n.U} | ${n.pS} | ${n.pU} | ${last} | ${t.status || 'active'}`);
  }
  L.push('ATTENDANCE DAYS RECORDED PER COURSE (course | days | dates with absences):');
  for (const p of perCourse) L.push(`${p.c.code} | ${p.att.length} | ${p.att.filter((d) => Object.values(d.daily || {}).some((v) => v !== 'P')).map((d) => d.date.slice(5)).join(' ')}`);

  // Instructor attendance this month (up to today) for the courses in scope.
  const sits = Object.fromEntries(await Promise.all([...new Set(courses.map((c) => c.sectionId || ''))].map(async (id) => [id, await situationsOf(id)])));
  const per = {};
  for (const d of monthDays(month).filter((x) => x <= b.date && x >= (S.settings.trackingFrom || ''))) {
    for (const c of courses) for (const s of slotsOn(c, weekdayOf(d))) {
      if (!s.instructorId) continue;
      const sit = sits[c.sectionId || '']?.[d];
      if (sit === 'OFF') continue;
      let st = ck[`${d}_${c.code}_${s.period}`]?.status || '';
      if (sit === 'Riot' && st !== 'P') st = 'S';
      const r = (per[s.instructorId] ||= { n: 0, P: 0, S: 0, U: 0, none: 0 });
      r.n++; if (st) r[st]++; else if (d < b.date) r.none++;
    }
  }
  L.push(`INSTRUCTOR ATTENDANCE ${month} (instructor | scheduled | P | S | U | not recorded):`);
  for (const [id, r] of Object.entries(per)) L.push(`${I(id)} | ${r.n} | ${r.P} | ${r.S} | ${r.U} | ${r.none}`);
  L.push('MARKS / RESULTS: not recorded in the app yet (grading is a later phase).');

  codes.sort((a, b2) => b2[0].length - a[0].length); // longest names first when replacing
  ctxCache = { key, at: Date.now(), text: L.join('\n'), names, codes };
  return ctxCache;
}

const SYSTEM = (data) => `You are the assistant of STC, a vocational training centre in Lebanon (TVET). You help the administrator, senior instructors and administrative staff with statistics, reports and suggestions, using ONLY the data below.
Rules:
- Answer in clear, short English for busy teachers. Use Markdown: short paragraphs, bullet lists, and tables (with a header row) for any list of numbers, so they can be downloaded to Excel.
- People are given as codes (I<number> = an instructor, T<number> = a trainee). Always refer to people by these codes, exactly; never invent names.
- Attendance codes: P present, S authorized absence, U unauthorized absence. Present % = P / days recorded. Highlight U ≥ 10 %.
- Day situations are already applied: OFF days are left out, on Riot days absences count as S.
- To suggest a replacement instructor, use FREE TODAY (or the weekly timetable for another day): prefer an instructor of the same section, then one who teaches the same subject, then the lightest weekly load; never someone already teaching in that period. To suggest a room, pick one free in that period.
- If the data cannot answer, say what is missing. Do not guess numbers.

DATA
${data}`;

// ---------- names <-> codes ----------
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function encode(text, ctx) {
  let out = text;
  for (const [name, code] of ctx.codes) if (name && name.length > 2) out = out.replace(new RegExp(`(^|[^\\p{L}])${escRe(name)}(?![\\p{L}])`, 'giu'), `$1${code}`);
  return out;
}
const decode = (text, names) => String(text).replace(/\b([IT]\d+)\b/g, (m) => names[m] || m);

// ---------- a tiny Markdown renderer (headings, bold, lists, tables) ----------
function inline(s) {
  const parts = String(s).split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? h('b', null, p.slice(2, -2)) : p));
}
function renderMarkdown(md, title) {
  const lines = String(md).split('\n');
  const out = [];
  let list = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const rows = [];
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim().replace(/\*\*/g, ''));
      rows.push(cells(line));
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      list = null;
      const num = (v) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
      out.push(h('div', { class: 'aitable' },
        h('div', { class: 'scroll' }, h('table', { class: 'plain report' },
          h('thead', null, h('tr', null, rows[0].map((x) => h('th', null, x)))),
          h('tbody', null, rows.slice(1).map((r) => h('tr', null, r.map((x) => h('td', { dir: 'auto' }, x))))))),
        h('button', { class: 'small', onclick: () => download(`${title}.xlsx`, [{ name: 'Report', rows: [[title], [], rows[0], ...rows.slice(1).map((r) => r.map(num))], cols: rows[0].map(() => 18) }]) }, 'Download Excel')));
      continue;
    }
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (li) { if (!list) { list = h('ul'); out.push(list); } list.appendChild(h('li', null, inline(li[1]))); continue; }
    list = null;
    const hd = line.match(/^#{1,4}\s+(.*)$/);
    if (hd) out.push(h('h4', null, inline(hd[1])));
    else if (line.trim()) out.push(h('p', null, inline(line)));
  }
  return out;
}

// ---------- screen ----------
export async function renderAssistant(main) {
  if (chat.owner !== S.user.uid) { chat.history = []; chat.items = []; chat.owner = S.user.uid; ctxCache = null; }
  const log = h('div', { class: 'ailog' });
  const box = h('textarea', { rows: 2, placeholder: 'Ask about attendance, absences, replacements, free rooms… (names are fine)' });
  const send = h('button', { class: 'primary' }, 'Ask');
  const range = h('select', { onchange: () => { chat.range = range.value; } },
    Object.entries(RANGES).map(([k, v]) => h('option', { value: k, selected: k === chat.range }, v)));
  const status = h('div', { class: 'small muted' });

  const drawItem = (it) => {
    const title = `STC report ${beirut().date}`;
    return h('div', { class: `aimsg ${it.role}` },
      it.role === 'user' ? h('div', { dir: 'auto' }, it.text)
        : it.error ? h('div', { class: 'err' }, it.text)
          : renderMarkdown(it.text, title));
  };
  const drawLog = () => {
    mount(log, chat.items.length ? chat.items.map(drawItem) : h('div', { class: 'card muted small' },
      'Ask a question in plain words, or tap a suggestion. Answers use the app’s data: timetable, today’s periods, trainee and instructor attendance. Tables can be downloaded to Excel.'));
    log.scrollTop = log.scrollHeight;
  };

  const ask = async (q) => {
    q = q.trim();
    if (!q) return;
    box.value = '';
    chat.items.push({ role: 'user', text: q });
    const answer = { role: 'model', text: '…' };
    chat.items.push(answer);
    drawLog();
    const live = log.lastChild;
    try {
      status.textContent = 'Reading the data…';
      const ctx = await buildContext(chat.range);
      status.textContent = 'Thinking…';
      const slow = [
        setTimeout(() => { if (answer.text === '…') status.textContent = 'Still thinking… Gemini reads all the data first, this can take up to a minute.'; }, 12000),
        setTimeout(() => { if (answer.text === '…') status.textContent = 'Almost there… big reports take longest.'; }, 40000),
      ];
      const prompt = encode(q, ctx);
      // Try the chosen model, then the fallbacks when one is busy, out of free quota or retired.
      let text, lastErr;
      try {
        for (const model of aiModels()) {
          try {
            text = await db.askAI({
              model, system: SYSTEM(ctx.text), history: chat.history, prompt, appCheck: appCheckSetting(),
              onChunk: (t) => { answer.text = decode(t, ctx.names); mount(live, renderMarkdown(answer.text, 'STC report')); },
            });
            answer.model = model;
            break;
          } catch (e) {
            lastErr = e;
            if (!canFallBack(e)) throw e;
            console.warn(`Gemini model ${model} unavailable, trying the next one.`, e);
            status.textContent = 'That model is busy, trying another…';
          }
        }
        if (text === undefined) throw lastErr;
      } finally { slow.forEach(clearTimeout); }
      answer.text = decode(text, ctx.names);
      chat.history.push({ role: 'user', parts: [{ text: prompt }] }, { role: 'model', parts: [{ text }] });
      if (chat.history.length > 16) chat.history.splice(0, chat.history.length - 16);
    } catch (e) {
      console.error(e);
      answer.error = true;
      // Show Google's own error text too (small), so a setup problem can be diagnosed from a screenshot.
      const raw = String(e?.code ? `${e.code}: ${e.message}` : e?.message || e).replace(/\s+/g, ' ').slice(0, 300);
      answer.text = `${aiError(e)}\n\nDetails: \`${raw.replace(/`/g, "'")}\``;
    }
    status.textContent = '';
    drawLog();
  };
  send.addEventListener('click', () => busy(send, () => ask(box.value)));
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); } });

  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Assistant'),
      h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Data:'), range,
        h('button', { class: 'small ghost', onclick: () => { chat.history = []; chat.items = []; ctxCache = null; drawLog(); } }, 'New chat'))),
    h('div', { class: 'chips' }, QUICK.map((q) => h('button', { class: 'chip', onclick: () => ask(q) }, q))),
    log,
    h('div', { class: 'aiinput' }, box, send),
    status,
    h('p', { class: 'tiny muted' }, `Powered by Google Gemini (free tier). Names are replaced by codes before anything is sent, and put back only on your device. ${mySectionOnly() ? `Data of ${sectionName(mySectionOnly())} only.` : ''} Check important numbers in Reports.`));
  drawLog();
}

// Errors where another model may still work: quota, overload, or a model that no longer exists.
function canFallBack(e) {
  const m = String(e?.message || e);
  return /429|quota|resource.?exhausted|rate.?limit|503|overloaded|unavailable|high demand|404|not.?found|not supported/i.test(m) && !/app.?check|api-not-enabled|not been used|SERVICE_DISABLED/i.test(m);
}

function aiError(e) {
  const m = String(e?.message || e);
  const fix = isAdmin() ? '' : ' Ask the administrator.';
  if (/api-not-enabled|not been used|disabled|SERVICE_DISABLED|AI Logic/i.test(m)) return `The assistant is not switched on yet. In the Firebase console open AI Logic, press Get started and choose the Gemini Developer API.${fix}`;
  if (/app.?check|recaptcha/i.test(m)) return `Firebase App Check could not verify this device.${isAdmin() ? ' Use Admin → AI assistant → Test App Check, and check the reCAPTCHA Enterprise key (same Google Cloud project as Firebase, this domain allowed, reCAPTCHA Enterprise API enabled).' : fix}`;
  if (/not.?found|404|model/i.test(m) && /model/i.test(m)) return `The Gemini model "${aiModel()}" is not available. Choose another model on the Admin page.${fix}`;
  if (/429|quota|resource.?exhausted|rate/i.test(m)) return 'The free Gemini quota is used up for now. Try again in a minute (or tomorrow if the daily quota is reached).';
  if (/network|fetch|offline/i.test(m)) return 'No internet connection.';
  return `The assistant could not answer: ${m}`;
}

export { buildContext as _buildContext, encode as _encode, decode as _decode };
