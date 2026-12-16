import * as db from '../db.js';
import { h, mount, busy, toast, modal, slug, beirut } from '../util.js';
import { S, loadCore, instructorIdsOf, course, instructor, aiModel, appCheckSetting } from '../state.js';
import { DEFAULT_SECTIONS, COURSE_SECTION_OVERRIDES, AI_DEFAULT_MODEL, AI_MODELS } from '../config.js';
import { parseTimetable, SECTION_HINTS } from '../timetable.js';
import { xlsx, readWorkbook } from '../xl.js';
import { inviteForm } from './people.js';

export async function renderAdmin(main) {
  const missing = DEFAULT_SECTIONS.filter((d) => !S.sections.some((s) => s.id === d.id));
  const createBtn = h('button', { class: 'primary' }, `Create the ${missing.length === DEFAULT_SECTIONS.length ? 7 : missing.length} standard section(s)`);
  createBtn.addEventListener('click', () => busy(createBtn, async () => {
    await db.batch(missing.map((d) => ({ op: 'set', path: `sections/${d.id}`, data: { name: d.name, order: DEFAULT_SECTIONS.indexOf(d), seniorEmail: '', seniorName: '' } })));
    await loadCore();
    toast('Sections created.');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }));

  const tt = S.settings;
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Administration')),

    h('h3', null, '1. Sections'),
    missing.length ? h('div', { class: 'card' }, h('p', null, 'Missing: ', missing.map((m) => m.name).join(', ')), createBtn) : null,
    h('div', { class: 'list' }, S.sections.map((s) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, s.name),
        h('div', { class: 'small' }, s.seniorEmail ? `Senior: ${s.seniorName || ''} ${s.seniorEmail}` : h('span', { class: 'muted' }, 'No senior instructor yet'),
          ` · ${S.courses.filter((c) => c.sectionId === s.id).length} course(s)`)),
      h('button', { class: 'small', onclick: () => inviteForm({ role: 'senior', sectionId: s.id }) }, s.seniorEmail ? 'Change senior' : 'Assign senior'),
      h('button', { class: 'small ghost', onclick: () => renameSection(s) }, 'Rename')))),
    h('button', { class: 'ghost', onclick: () => renameSection(null) }, '+ Add another section'),

    h('h3', null, '2. Timetable'),
    h('div', { class: 'card' },
      tt.importedAt ? h('p', { class: 'small' }, `Last import: ${tt.fileName || 'timetable'} · ${db.toDate(tt.importedAt)?.toLocaleString('en-GB', { timeZone: 'Asia/Beirut' }) || ''} · ${S.courses.length} courses · ${(tt.periods || []).length} periods`) : h('p', null, 'No timetable imported yet.'),
      tt.importedAt ? trackingFrom() : null,
      h('p', { class: 'small muted' }, 'Import the STC weekly timetable workbook (it needs the "Courses" and "Index" sheets). Re-importing replaces each course’s weekly sessions but keeps trainees, attendance, WhatsApp links and phone numbers.'),
      timetableImporter()),

    h('h3', null, '3. Daily report'),
    h('div', { class: 'card' }, dsrRecipients()),

    h('h3', null, '4. AI assistant'),
    h('div', { class: 'card' }, aiSettings()),

    h('h3', null, '5. Next steps'),
    h('ol', { class: 'small' },
      h('li', null, 'Assign a senior instructor to each section (they receive an invitation).'),
      h('li', null, 'Seniors invite their instructors from the People page and add phone numbers.'),
      h('li', null, 'Seniors import each course’s trainee list from the course page, and paste the course’s WhatsApp group link.')));
}

function trackingFrom() {
  const inp = h('input', { type: 'date', value: S.settings.trackingFrom || '' });
  const b = h('button', { class: 'small' }, 'Save');
  b.addEventListener('click', () => busy(b, async () => {
    await db.set('meta/settings', { trackingFrom: inp.value }, true);
    await loadCore(); toast('Saved.');
  }));
  return h('div', { class: 'row wrap small' }, 'Count instructor attendance from', inp, b);
}

function dsrRecipients() {
  const inp = h('input', { type: 'email', multiple: true, value: S.settings.dsrTo || '', placeholder: 'principal@example.com, officer@example.com' });
  const b = h('button', { class: 'small' }, 'Save');
  b.addEventListener('click', () => busy(b, async () => {
    await db.set('meta/settings', { dsrTo: inp.value.trim() }, true);
    await loadCore(); toast('Saved.');
  }));
  return h('div', { class: 'stack' },
    h('label', null, 'Send the daily situation report to', inp,
      h('span', { class: 'small muted' }, 'Email address(es), separated by commas. Senior instructors see this when they send their section’s report, and can change it there.')),
    h('div', null, b));
}

function aiSettings() {
  const cur = aiModel();
  const known = AI_MODELS.some((m) => m.id === cur);
  const model = h('select', null, AI_MODELS.map((m) => h('option', { value: m.id, selected: m.id === cur }, m.label)),
    h('option', { value: '', selected: !known }, 'Other…'));
  const other = h('input', { value: known ? '' : cur, placeholder: 'e.g. gemini-3.8-flash' });
  const otherLabel = h('label', { hidden: known }, 'Model id', other);
  model.addEventListener('change', () => { otherLabel.hidden = !!model.value; });
  const ac = appCheckSetting();
  const prov = h('select', null,
    [['enterprise', 'reCAPTCHA Enterprise (Fraud Defense)'], ['v3', 'reCAPTCHA v3'], ['off', 'None (AI Logic set to Unenforced)']]
      .map(([v, t]) => h('option', { value: v, selected: v === ac.provider }, t)));
  const key = h('input', { value: ac.key, placeholder: 'Site key registered in App Check' });
  const keyLabel = h('label', { hidden: ac.provider === 'off' }, 'Site key', key);
  prov.addEventListener('change', () => { keyLabel.hidden = prov.value === 'off'; });
  const result = h('p', { class: 'small' });
  const test = h('button', { class: 'small' }, 'Test App Check');
  test.addEventListener('click', () => busy(test, async () => {
    result.textContent = 'Testing…'; result.className = 'small muted';
    const err = await db.testAppCheck({ provider: prov.value, key: key.value.trim() });
    result.className = err ? 'small bad' : 'small good';
    result.textContent = err ? `✗ ${err}` : '✓ App Check works: this device got a token.';
  }));
  const b = h('button', { class: 'small' }, 'Save');
  b.addEventListener('click', () => busy(b, async () => {
    await db.set('meta/settings', {
      aiModel: model.value || other.value.trim() || AI_DEFAULT_MODEL, aiModelChosen: true,
      appCheckProvider: prov.value, appCheckKey: key.value.trim(),
    }, true);
    await loadCore(); toast('Saved. Reload the app if you changed the App Check key.');
  }));
  return h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'The Assistant tab uses Google Gemini for free. To switch it on once: Firebase console → AI Services → AI Logic → Get started → choose the ', h('b', null, 'Gemini Developer API'), ' (no billing).'),
    h('label', null, 'Gemini model', model,
      h('span', { class: 'small muted' }, 'If this model is busy or its free quota is used up, the assistant switches to the next one by itself.')),
    otherLabel,
    h('label', null, 'App Check', prov,
      h('span', { class: 'small muted' }, 'Must match Firebase console → App Check → this web app. The key\'s allowed domains must include nabnmousa.github.io.')),
    keyLabel,
    h('div', { class: 'row' }, b, test), result);
}

function renameSection(s) {
  const name = h('input', { value: s?.name || '' });
  modal(s ? `Rename ${s.name}` : 'New section', h('div', { class: 'stack' }, h('label', null, 'Name', name)),
    [{ label: 'Save', class: 'primary', onClick: async () => {
      const n = name.value.trim();
      if (!n) return false;
      if (s) await db.update(`sections/${s.id}`, { name: n });
      else await db.set(`sections/${slug(n)}`, { name: n, order: S.sections.length, seniorEmail: '', seniorName: '' });
      await loadCore();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } }]);
}

function timetableImporter() {
  const file = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls' });
  const out = h('div');
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    mount(out, h('p', null, 'Reading…'));
    try {
      const X = await xlsx();
      const t = parseTimetable(X, await readWorkbook(f));
      preview(out, t, f.name);
    } catch (e) {
      console.error(e);
      mount(out, h('div', { class: 'card err' }, e.message));
    }
  });
  return h('div', null, file, out);
}

function preview(out, t, fileName) {
  const choice = {};
  const rows = t.courses.map((c) => {
    const existing = course(c.code);
    const fromFile = c.code in COURSE_SECTION_OVERRIDES ? COURSE_SECTION_OVERRIDES[c.code] : c.suggestedSection;
    const valid = (id) => S.sections.some((s) => s.id === id) ? id : '';
    choice[c.code] = existing ? existing.sectionId || '' : valid(fromFile);
    const sel = h('select', { onchange: (e) => { choice[c.code] = e.target.value; } },
      h('option', { value: '' }, 'Unassigned'),
      S.sections.map((s) => h('option', { value: s.id, selected: choice[c.code] === s.id }, s.name)));
    return h('tr', null, h('td', null, h('b', null, c.code)), h('td', null, c.name), h('td', null, c.level),
      h('td', { class: 'small muted' }, c.timetableSection), h('td', null, sel),
      h('td', { class: 'small' }, `${t.slots.filter((s) => s.courseCode === c.code).length}`, existing ? h('span', { class: 'badge idle' }, 'update') : h('span', { class: 'badge ok' }, 'new')));
  });

  const btn = h('button', { class: 'primary' }, `Import ${t.courses.length} courses and ${t.slots.length} sessions`);
  btn.addEventListener('click', () => busy(btn, async () => {
    const settings = { periods: t.periods, rooms: t.rooms, fileName, importedAt: db.now(), importedBy: S.user.uid };
    if (!S.settings.trackingFrom) settings.trackingFrom = beirut().date;
    const ops = [{ op: 'set', path: 'meta/settings', data: settings, merge: true }];
    for (const c of t.courses) {
      const slots = t.slots.filter((s) => s.courseCode === c.code).map(({ courseCode, ...s }) => s);
      ops.push({ op: 'set', path: `courses/${c.code}`, merge: true, data: {
        code: c.code, name: c.name, level: c.level, timetableSection: c.timetableSection,
        sectionId: choice[c.code] || '', slots, instructorIds: instructorIdsOf(slots), importedAt: db.now(),
      } });
    }
    for (const i of t.instructors) {
      const ex = instructor(i.id);
      const data = { name: i.name, timetableSection: i.timetableSection, placeholder: i.placeholder };
      if (!ex) Object.assign(data, { sectionId: SECTION_HINTS[i.timetableSection.toLowerCase()] || '', phone: '' });
      ops.push({ op: 'set', path: `instructors/${i.id}`, data, merge: true });
    }
    await db.batch(ops);
    await loadCore();
    toast('Timetable imported.');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }));

  const notInFile = S.courses.filter((c) => !t.courses.some((x) => x.code === c.code));
  mount(out,
    h('p', null, h('b', null, `${t.courses.length} courses`), ` · ${t.slots.length} weekly sessions · ${t.instructors.length} instructors · ${t.rooms.length} rooms · periods ${t.periods.map((p) => `${p.period}: ${p.start}–${p.end}`).join(', ')}`),
    t.warnings.length ? h('details', null, h('summary', null, `${t.warnings.length} warning(s)`), h('ul', { class: 'small' }, t.warnings.map((w) => h('li', null, w)))) : null,
    h('p', { class: 'small' }, 'Check the section for each course. RAC and courses from sections that don’t exist yet start as Unassigned; you can change any of them later from the course page.'),
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Course'), h('th', null, 'Level'), h('th', null, 'Section in file'), h('th', null, 'Section in app'), h('th', null, 'Sessions'))),
      h('tbody', null, rows))),
    notInFile.length ? h('p', { class: 'small muted' }, `Not in this file (kept as they are): ${notInFile.map((c) => c.code).join(', ')}`) : null,
    btn);
}
