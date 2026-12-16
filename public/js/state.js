import * as db from './db.js';
import { beirut, toMin, byName } from './util.js';
import { EARLY_MINUTES, LATE_MINUTES } from './config.js';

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

export function roleLabel(u = S.me) {
  if (!u) return '';
  if (u.role === 'admin') return 'Admin';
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
