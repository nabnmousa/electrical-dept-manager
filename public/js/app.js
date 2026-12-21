import * as db from './db.js';
import { h, mount, toast, errMsg } from './util.js';
import { APP_NAME } from './config.js';
import { S, loadCore, isAdmin, isManager, myInstructorId, canReport, roleLabel, isInstructorOnly } from './state.js';
import { renderAuth, renderOnboarding } from './views/auth.js';
import { renderBoard } from './views/board.js';
import { renderToday } from './views/today.js';
import { renderAttendance } from './views/attendance.js';
import { renderCourses, renderCourse } from './views/courses.js';
import { renderPeople } from './views/people.js';
import { renderAdmin } from './views/admin.js';
import { renderReports } from './views/reports.js';
import { renderProfile } from './views/profile.js';
import { renderSchedules } from './views/schedules.js';
import { renderDaily } from './views/daily.js';
import { renderAssistant } from './views/assistant.js';

const root = document.getElementById('app');
let cleanup = null; // unsubscribe function from the current screen

// Menu order: Live board, Daily report, Courses, Schedules, then the rest; anyone who teaches gets
// My sessions after Schedules. Plain instructors see only My sessions (their home page), Courses
// (the courses they teach) and Profile.
const ROUTES = [
  { path: 'today', label: 'My sessions', icon: '✓', show: () => isInstructorOnly(), render: renderToday },
  { path: 'board', label: 'Live board', icon: '◉', show: () => !isInstructorOnly(), render: renderBoard },
  { path: 'daily', label: 'Daily report', icon: '☰', show: () => canReport(), render: renderDaily },
  { path: 'courses', label: 'Courses', icon: '▦', show: () => true, render: renderCourses },
  { path: 'schedules', label: 'Schedules', icon: '▥', show: () => !isInstructorOnly(), render: renderSchedules },
  { path: 'today', label: 'My sessions', icon: '✓', show: () => !!myInstructorId() && canReport(), render: renderToday },
  { path: 'reports', label: 'Reports', icon: '▤', show: () => canReport(), render: renderReports },
  { path: 'assistant', label: 'Assistant', icon: '✦', show: () => canReport(), render: renderAssistant },
  { path: 'people', label: 'People', icon: '☺', show: () => isManager(), render: renderPeople },
  { path: 'admin', label: 'Admin', icon: '⚙', show: () => isAdmin(), render: renderAdmin },
  { path: 'profile', label: 'Profile', icon: '◎', show: () => true, render: renderProfile },
];

export function go(hash) { location.hash = hash; }

function shell(active) {
  const nav = h('nav', { class: 'nav' },
    ROUTES.filter((r) => r.show()).map((r) =>
      h('a', { href: `#/${r.path}`, class: r.path === active ? 'active' : '' }, h('span', { class: 'ni' }, r.icon), h('span', null, r.label),
        r.path === 'people' && S.waitAdmit ? h('span', { class: 'badge warn', title: 'Waiting to be admitted' }, String(S.waitAdmit)) : null)));
  const main = h('main', { class: 'main' });
  mount(root,
    h('header', { class: 'top' },
      h('div', { class: 'brand' }, APP_NAME),
      h('div', { class: 'who' }, S.me.name || S.me.email, h('span', { class: 'role' }, roleLabel()))),
    nav, main);
  return main;
}

async function route() {
  if (!S.me) return;
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const parts = (location.hash.replace(/^#\/?/, '') || 'board').split('/').map(decodeURIComponent);
  const [name, ...args] = parts;
  let main;
  try {
    if (name === 'course') { main = shell('courses'); cleanup = await renderCourse(main, args[0]); }
    else if (name === 'attendance') { main = shell(myInstructorId() ? 'today' : 'courses'); cleanup = await renderAttendance(main, args[0], args[1], args[2]); }
    else {
      const r = ROUTES.find((x) => x.path === name && x.show()) || ROUTES.find((x) => x.show());
      main = shell(r.path);
      cleanup = await r.render(main, ...args);
    }
  } catch (e) {
    console.error(e);
    if (main) mount(main, h('div', { class: 'card err' }, 'Could not load this page: ', errMsg(e)));
  }
  window.scrollTo(0, 0);
}

export async function refreshCore() { await loadCore(); }

// Invited people whose verification email never came ask to be admitted (People page).
async function checkWaitingAdmits() {
  S.waitAdmit = 0;
  if (!isManager()) return;
  try {
    const list = await db.list('invites', isAdmin() ? [['waitAdmit', '==', true]] : [['role', '==', 'instructor'], ['waitAdmit', '==', true]]);
    const mine = list.filter((v) => v.pendingUid && v.admittedUid !== v.pendingUid && (isAdmin() || v.sectionId === S.me.sectionId || v.createdBy === S.user.uid));
    S.waitAdmit = mine.length;
    if (mine.length) toast(`${mine.length} invited ${mine.length === 1 ? 'person is' : 'people are'} waiting for you to admit them (People page).`);
  } catch (e) { console.warn(e); }
}

async function start(user) {
  S.user = user;
  if (!user) { S.me = null; if (cleanup) { cleanup(); cleanup = null; } renderAuth(root); return; }
  mount(root, h('div', { class: 'loading' }, 'Loading…'));
  try {
    const me = await db.get(`users/${user.uid}`);
    if (!me) { await renderOnboarding(root, user, () => start(user)); return; }
    S.me = me;
    if (location.hash.startsWith('#/join')) history.replaceState(null, '', location.pathname + '#/');
    await loadCore();
    await checkWaitingAdmits();
    await route();
  } catch (e) {
    console.error(e);
    mount(root, h('div', { class: 'center card err' }, 'Could not load your account: ', errMsg(e),
      h('p', null, h('button', { onclick: () => db.signOut() }, 'Sign out'))));
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast(errMsg(e.reason), 'err'); });
db.onAuth(start);

if ('serviceWorker' in navigator && !db.isMock && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
