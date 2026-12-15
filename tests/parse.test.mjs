import * as XLSX from 'xlsx';
import fs from 'node:fs';
import { parseTimetable } from '../public/js/timetable.js';

const file = process.argv[2];
const wb = XLSX.read(fs.readFileSync(file));
const t = parseTimetable(XLSX, wb);
console.log('periods', JSON.stringify(t.periods));
console.log('courses', t.courses.map((c) => `${c.code}:${c.level}:${c.suggestedSection || '?'}`).join(' '));
console.log('slots', t.slots.length, 'instructors', t.instructors.length, 'rooms', t.rooms.length, 'subjects', t.subjects.length);
console.log('placeholders', t.instructors.filter((i) => i.placeholder).map((i) => i.name).join(', '));
console.log('warnings', t.warnings.length, t.warnings.slice(0, 5));
console.log('EE Monday', t.slots.filter((s) => s.courseCode === 'EE' && s.day === 1));
// cross-check: sessions per instructor vs Index sheet
const counts = {};
for (const s of t.slots) counts[s.instructor] = (counts[s.instructor] || 0) + 1;
const idx = XLSX.utils.sheet_to_json(wb.Sheets['Index'], { header: 1 });
let mism = 0;
for (const r of idx) if (typeof r[0] === 'number' && r[1]) { if ((counts[r[1]] || 0) !== r[3]) { mism++; console.log('MISMATCH', r[1], r[3], counts[r[1]]); } }
console.log('instructor session-count mismatches vs Index:', mism);
