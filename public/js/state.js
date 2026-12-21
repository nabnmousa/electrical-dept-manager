import * as db from './db.js';
import { beirut, toMin, byName } from './util.js';
import { EARLY_MINUTES, LATE_MINUTES, AI_DEFAULT_MODEL, AI_FALLBACK_MODELS, APP_CHECK_DEFAULT } from './config.js';

// Shared, cached app state (loaded once after sign-in; refreshed after edits).
export const S = {
  user: null,        // auth user
  me: null,          // users/{uid}
  sections: [],
  courses: [],
  instructors: [],
  settings: { periods: [] },
};

export async function loadCore() {
  const [sections, courses, instructors, settings] = await Promise.all([
    db.list('sections'), db.list('courses'), db.list('instructors'), db.get('meta/settings'),
  ]);
  S.sections = sections.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || byName(a, b));
  S.courses = courses.sort((a, b) => a.code.localeCompare(b.code));
  S.instructors = instructors.sort(byName);
  S.settings = settings || { periods: [] };
}

export const isAdmin = () => S.me?.role === 'admin';
export const isSenior = () => S.me?.role === 'senior';
export const isManager = () => isAdmin() || isSenior();
export const isStaff = () => S.me?.role === 'staff';
// Admin and administrative staff see the whole centre (staff read only).
export const seesAll = () => isAdmin() || isStaff();
export const canReport = () => isManager() || isStaff();

// An admin can play a second role: senior of a section and/or a staff title (e.g. Principal).
export function roleLabel(u = S.me) {
  if (!u) return '';
  if (u.role === 'admin') return ['Admin', u.staffTitle, u.sectionId ? `Senior ${section(u.sectionId)?.name || u.sectionId}` : ''].filter(Boolean).join(' · ');
  if (u.role === 'senior') return 'Senior instructor';
  if (u.role === 'staff') return u.staffTitle || 'Staff';
  return 'Instructor';
}
export const myInstructorId = () => S.me?.instructorId || '';

export const course = (code) => S.courses.find((c) => c.code === code);
export const instructor = (id) => S.instructors.find((i) => i.id === id);
export const section = (id) => S.sections.find((s) => s.id === id);
export const sectionName = (id) => section(id)?.name || (id ? id : 'Unassigned');
export const period = (n) => S.settings.periods?.find((p) => p.period === n);

export function manages(code) {
  const c = course(code);
  return isAdmin() || (isSenior() && !!c && c.sectionId === S.me.sectionId);
}
export function teaches(code) {
  const id = myInstructorId();
  return !!id && (course(code)?.instructorIds || []).includes(id);
}
export const canSee = (code) => manages(code) || teaches(code);

// Courses this person works with (managers: their section or all; instructors: those they teach).
export function myCourses() {
  return S.courses.filter((c) => canSee(c.code));
}

// A plain instructor (no senior, staff or admin role).
export const isInstructorOnly = () => S.me?.role === 'instructor';
// "My section": a senior's section, else the section of the timetable name I teach as.
export function mySection() {
  if (isSenior()) return S.me.sectionId || '';
  return S.me?.sectionId || instructor(myInstructorId())?.sectionId || '';
}
// Common courses of a section: courses of OTHER sections in which this section's own instructors teach.
export function commonCourses(sec) {
  if (!sec) return [];
  return S.courses.filter((c) => (c.sectionId || '') !== sec && (c.instructorIds || []).some((id) => instructor(id)?.sectionId === sec));
}
export const isCommon = (code, sec = mySection()) => commonCourses(sec).some((c) => c.code === code);
// Courses I may open. Admin and staff: all. Seniors: their section's courses, plus the common ones read only
// (and any they teach). Instructors: only the courses they teach.
export function visibleCourses() {
  if (seesAll()) return S.courses;
  if (isSenior()) {
    const sec = S.me.sectionId || '';
    const common = new Set(commonCourses(sec).map((c) => c.code));
    return S.courses.filter((c) => (c.sectionId || '') === sec || common.has(c.code) || teaches(c.code));
  }
  return S.courses.filter((c) => teaches(c.code));
}
export const mayOpen = (code) => visibleCourses().some((c) => c.code === code);

export function instructorIdsOf(slots) {
  return [...new Set((slots || []).map((s) => s.instructorId).filter(Boolean))].sort();
}

export function slotsOn(c, weekday) {
  return (c.slots || []).filter((s) => s.day === weekday).sort((a, b) => a.period - b.period);
}

export function instructorName(id, fallback = '') {
  return instructor(id)?.name || fallback || '—';
}

// Where is a course right now?
// state: 'in' (checked in) | 'late' (no check-in yet) | 'starting' | 'break' | 'before' | 'after' | 'off'
export function liveStatus(c, checkins, b = beirut()) {
  const periods = S.settings.periods || [];
  const today = slotsOn(c, b.weekday);
  if (!today.length || !periods.length) return { state: 'off', slot: null, next: null };
  const pOf = (n) => periods.find((p) => p.period === n);
  const cur = today.find((s) => { const p = pOf(s.period); return p && b.minutes >= toMin(p.start) && b.minutes < toMin(p.end); });
  const next = today.find((s) => { const p = pOf(s.period); return p && toMin(p.start) > b.minutes; }) || null;
  if (cur) {
    const p = pOf(cur.period);
    const ck = checkins[`${b.date}_${c.code}_${cur.period}`];
    if (ck && ck.status === 'P') return { state: 'in', slot: cur, period: p, next, checkin: ck };
    if (ck && ck.status !== 'P') return { state: 'absent', slot: cur, period: p, next, checkin: ck };
    const late = b.minutes >= toMin(p.start) + LATE_MINUTES;
    return { state: late ? 'late' : 'starting', slot: cur, period: p, next };
  }
  const first = pOf(today[0].period);
  const last = pOf(today[today.length - 1].period);
  if (first && b.minutes < toMin(first.start)) return { state: 'before', slot: null, next };
  if (last && b.minutes >= toMin(last.end)) return { state: 'after', slot: null, next: null };
  return { state: 'break', slot: null, next };
}

// May this instructor open the given slot now?
export function slotOpen(slot, b = beirut()) {
  const p = period(slot.period);
  if (!p) return false;
  return b.minutes >= toMin(p.start) - EARLY_MINUTES;
}

// The section an instructor belongs to (their own, else the course's). "Common" instructors are those
// of another section who teach in this one.
export function instructorSection(id, c = null) {
  return instructor(id)?.sectionId || c?.sectionId || '';
}
// May I mark this period completed / not completed and set a replacement? Only the senior of the
// instructor's own section (or an admin).
export function ownsPeriod(instructorId, c) {
  return isAdmin() || (isSenior() && !!S.me.sectionId && instructorSection(instructorId, c) === S.me.sectionId);
}
// The section a senior is limited to ('' for admin, staff and instructors).
export const mySectionOnly = () => (isSenior() ? S.me.sectionId || '' : '');

// ---------- trainee lists, cached for a few minutes (they rarely change; saves reads and time) ----------
const traineeCache = new Map();
export async function traineesOf(code, maxAgeMs = 5 * 60e3) {
  const hit = traineeCache.get(code);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.rows;
  const p = db.list('trainees', [['courseCode', '==', code]]);
  traineeCache.set(code, { at: Date.now(), rows: p });
  try { const rows = await p; traineeCache.set(code, { at: Date.now(), rows }); return rows; }
  catch (e) { traineeCache.delete(code); throw e; }
}
export function forgetTrainees(code) { if (code) traineeCache.delete(code); else traineeCache.clear(); }

// ---------- day situation (Daily report): Normal | Riot (absences count as authorized) | OFF (day not counted) ----------
export const SITUATIONS = ['Normal', 'Riot', 'OFF'];
export const situationOf = (v) => (v === 'Riot' || v === 'OFF' ? v : 'Normal');
// Non-normal days of a section: { 'YYYY-MM-DD': 'Riot'|'OFF' }. Equality query only (no index), cached 1 min.
const sitCache = new Map();
export async function situationsOf(sectionId) {
  const hit = sitCache.get(sectionId);
  if (hit && Date.now() - hit.at < 60e3) return hit.map;
  const rows = await db.list('dsr', [['sectionId', '==', sectionId || '']]);
  const map = {};
  for (const r of rows) { const v = situationOf(r.situation); if (v !== 'Normal') map[r.date] = v; }
  sitCache.set(sectionId, { at: Date.now(), map });
  return map;
}
export function forgetSituations() { sitCache.clear(); }
// Attendance docs as counted: OFF days dropped, U turned into S on Riot days.
export function countedAttendance(att, sits) {
  return att.filter((d) => sits[d.date] !== 'OFF').map((d) => {
    if (sits[d.date] !== 'Riot') return d;
    const fix = (m) => Object.fromEntries(Object.entries(m || {}).map(([k, v]) => [k, v === 'U' ? 'S' : v]));
    return { ...d, daily: fix(d.daily), periods: Object.fromEntries(Object.entries(d.periods || {}).map(([p, m]) => [p, fix(m)])) };
  });
}
// Code as counted on a given day: OFF days are skipped (null), on Riot days U counts as S.
export function effective(code, sit) {
  if (sit === 'OFF') return null;
  if (sit === 'Riot' && code === 'U') return 'S';
  return code;
}

// ---------- AI assistant settings ----------
// A model saved before the model list existed (aiModelChosen unset) is ignored, so the new default applies.
export function aiModel() {
  return (S.settings.aiModelChosen && S.settings.aiModel) || AI_DEFAULT_MODEL;
}
export function aiModels() {
  const first = aiModel();
  return [first, ...AI_FALLBACK_MODELS.filter((m) => m !== first)];
}
export function appCheckSetting() {
  const provider = S.settings.appCheckProvider || APP_CHECK_DEFAULT.provider;
  const key = S.settings.appCheckProvider ? (S.settings.appCheckKey || '') : APP_CHECK_DEFAULT.key;
  return { provider, key };
}
