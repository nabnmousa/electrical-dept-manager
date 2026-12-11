// Parses the STC weekly timetable workbook (the "Courses" and "Index" sheets).
// Works in the browser and in Node: pass the SheetJS module and a workbook.

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Map the timetable's section names to the app's section ids.
export const SECTION_HINTS = {
  'mechanics i': 'mechanical-1',
  'mechanics ii': 'mechanical-2',
  'electronics & electrical': 'electrical',
  'electrical': 'electrical',
  'mechanical': '',            // instructor sheet says just "Mechanical": admin decides 1 or 2
  'academic': 'academic',
  'commercial': 'commercial',
  'civil': 'civil',
  'paramedical': 'paramedical',
};

const clean = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());

export function slug(s) {
  return clean(s).toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
}

// "Electronics  (EE)  -  TS"  ->  { name: 'Electronics', code: 'EE', level: 'TS' }
export function parseCourseTitle(title) {
  const t = clean(title);
  const m = t.match(/^(.*?)\s*\(([^)]+)\)\s*-?\s*(.*)$/);
  if (!m) return { name: t, code: slug(t).toUpperCase(), level: '' };
  return { name: clean(m[1]), code: clean(m[2]), level: clean(m[3]) };
}

// "07:40 - 08:30" -> { start: '07:40', end: '08:30' }
export function parseTimeRange(s) {
  const m = clean(s).match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const p = (h, mm) => `${h.padStart(2, '0')}:${mm}`;
  return { start: p(m[1], m[2]), end: p(m[3], m[4]) };
}

function rowsOf(XLSX, ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: null, blankrows: true });
}

export function parseTimetable(XLSX, wb) {
  const warnings = [];
  const ws = wb.Sheets['Courses'];
  if (!ws) throw new Error('This file has no "Courses" sheet. Use the STC timetable workbook.');
  const rows = rowsOf(XLSX, ws);

  const courses = [];
  const slots = [];
  let periods = null;        // [{ period, col, start, end }]
  let periodCols = [];       // sorted start columns incl. break, to find each period's span
  let current = null;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || [];
    const a = clean(r[0]);

    if (a === 'Course :') {
      const title = r.slice(1).map(clean).find((v) => v);
      const info = parseCourseTitle(title);
      const secIdx = r.findIndex((v) => clean(v) === 'Section :');
      const sectionName = secIdx >= 0 ? r.slice(secIdx + 1).map(clean).find((v) => v) || '' : '';
      current = { ...info, timetableSection: sectionName };
      if (courses.some((c) => c.code === current.code)) warnings.push(`Course ${current.code} appears twice; slots merged.`);
      else courses.push(current);
      continue;
    }

    if (clean(r[1]) === 'Period' && !periods) {
      const timeRow = rows[i + 1] || [];
      periods = [];
      periodCols = [];
      r.forEach((v, col) => {
        const s = clean(v);
        if (!s || col < 2) return;
        periodCols.push(col);
        if (/^\d+$/.test(s)) {
          const tr = parseTimeRange(timeRow[col]);
          periods.push({ period: Number(s), col, start: tr?.start || '', end: tr?.end || '' });
        }
      });
      periodCols.sort((x, y) => x - y);
      continue;
    }

    if (current && periods && DAYS.includes(a)) {
      const day = DAYS.indexOf(a) + 1; // 1 = Monday
      const detail = rows[i + 1] || [];
      const detailIsDetail = !clean(detail[0]);
      for (const p of periods) {
        const subject = clean(r[p.col]);
        if (!subject) continue;
        const next = periodCols.find((c) => c > p.col) ?? r.length + 20;
        let instructor = '';
        let room = '';
        if (detailIsDetail) {
          instructor = clean(detail[p.col]);
          for (let c = p.col + 1; c < next; c++) {
            if (clean(detail[c])) { room = clean(detail[c]); break; }
          }
        }
        if (!instructor) warnings.push(`${current.code} ${a} period ${p.period}: no instructor.`);
        slots.push({ courseCode: current.code, day, period: p.period, subject, instructor, room });
      }
    }
  }

  if (!periods) throw new Error('Could not find the "Period" row in the Courses sheet.');
  if (!courses.length) throw new Error('No courses found in the Courses sheet.');

  // Instructors and their sections from the Index sheet (fallback: names seen in slots).
  const instructors = new Map();
  const idx = wb.Sheets['Index'];
  if (idx) {
    for (const r of rowsOf(XLSX, idx)) {
      if (r && /^\d+$/.test(clean(r[0])) && clean(r[1])) {
        instructors.set(clean(r[1]), { name: clean(r[1]), timetableSection: clean(r[2]) });
      }
    }
  }
  for (const s of slots) {
    if (s.instructor && !instructors.has(s.instructor)) {
      instructors.set(s.instructor, { name: s.instructor, timetableSection: '' });
    }
  }
  const list = [...instructors.values()].map((x) => ({
    ...x,
    id: slug(x.name),
    placeholder: /\b(X|Y)$|^SVTI\b/.test(x.name),
  }));

  const rooms = [...new Set(slots.map((s) => s.room).filter(Boolean))].sort();
  const subjects = new Map();
  for (const s of slots) {
    const key = `${s.courseCode}|${s.subject}`;
    if (!subjects.has(key)) subjects.set(key, { courseCode: s.courseCode, name: s.subject, sessionsPerWeek: 0, instructors: new Set() });
    const sub = subjects.get(key);
    sub.sessionsPerWeek++;
    if (s.instructor) sub.instructors.add(s.instructor);
  }

  return {
    periods: periods.map(({ period, start, end }) => ({ period, start, end })),
    courses: courses.map((c) => ({
      ...c,
      suggestedSection: SECTION_HINTS[c.timetableSection.toLowerCase()] ?? '',
    })),
    slots: slots.map((s) => ({ ...s, instructorId: s.instructor ? slug(s.instructor) : '' })),
    instructors: list,
    rooms,
    subjects: [...subjects.values()].map((s) => ({ ...s, instructors: [...s.instructors] })),
    warnings,
  };
}
