// Security rules tests, run against the Firestore emulator:
//   npm run test:rules        (starts the emulator, runs this file, stops it)
// Each test signs in as one role and checks what firestore.rules lets it read or write.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch, Timestamp, setLogLevel,
} from 'firebase/firestore';

const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
let env;
setLogLevel('silent'); // denied writes are expected; keep the output readable

// Beirut midnight of today (UTC+2 in winter, +3 in summer): the rules only need it to fall in today.
function beirutToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const hours = Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Beirut', timeZoneName: 'shortOffset' }).match(/GMT([+-]\d+)/)[1]);
  const [y, m, d] = parts.split('-').map(Number);
  return { date: parts, dayStart: Timestamp.fromMillis(Date.UTC(y, m - 1, d) - hours * 3600e3) };
}
const T = beirutToday();
const Y = { date: '2026-01-05', dayStart: Timestamp.fromDate(new Date('2026-01-05T00:00:00+02:00')) };

const USERS = {
  admin: { email: 'admin@stc.test', role: 'admin', sectionId: '', instructorId: '' },
  seniorE: { email: 'se@stc.test', role: 'senior', sectionId: 'electrical', instructorId: '' },
  seniorM: { email: 'sm@stc.test', role: 'senior', sectionId: 'mechanical-1', instructorId: '' },
  ali: { email: 'ali@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' },
  omar: { email: 'omar@stc.test', role: 'instructor', sectionId: 'mechanical-1', instructorId: 'omar' },
  principal: { email: 'p@stc.test', role: 'staff', staffTitle: 'Principal', sectionId: '', instructorId: '' },
};
const as = (uid, extra = {}) => env.authenticatedContext(uid, { email: USERS[uid]?.email || `${uid}@stc.test`, email_verified: true, ...extra }).firestore();
const stranger = () => env.authenticatedContext('nobody', { email: 'nobody@stc.test', email_verified: true }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-stc-rules',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host, port: Number(port) },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const w = (p, d) => setDoc(doc(db, p), d);
    await w('meta/bootstrap', { adminUid: 'admin' });
    await w('meta/settings', { periods: [], dsrTo: 'office@stc.test' });
    for (const [uid, u] of Object.entries(USERS)) await w(`users/${uid}`, { name: uid, phone: '03 000000', staffTitle: '', ...u });
    await w('sections/electrical', { name: 'Electrical', order: 1 });
    await w('sections/mechanical-1', { name: 'Mechanical 1', order: 2 });
    await w('courses/EE', { code: 'EE', sectionId: 'electrical', slots: [], instructorIds: ['ali'] });
    await w('courses/MT', { code: 'MT', sectionId: 'mechanical-1', slots: [], instructorIds: ['omar'] });
    await w('instructors/ali', { name: 'Ali', sectionId: 'electrical', phone: '' });
    await w('instructors/omar', { name: 'Omar', sectionId: 'mechanical-1', phone: '' });
    await w('trainees/t1', { courseCode: 'EE', name: 'Trainee One', status: 'active' });
    await w('trainees/t2', { courseCode: 'MT', name: 'Trainee Two', status: 'active' });
    await w(`attendance/EE_${Y.date}`, { courseCode: 'EE', date: Y.date, dayStart: Y.dayStart, daily: { t1: 'P' }, periods: {} });
    await w('invites/new@stc.test', { email: 'new@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' });
    await w('invites/boss@stc.test', { email: 'boss@stc.test', role: 'admin', sectionId: '', instructorId: '', phone: '03 999999' });
  });
});

// ---------- joining ----------
test('first account becomes admin once (bootstrap)', async () => {
  await env.withSecurityRulesDisabled((ctx) => Promise.all([deleteDoc(doc(ctx.firestore(), 'meta/bootstrap'))]));
  const db = env.authenticatedContext('first', { email: 'first@stc.test' }).firestore();
  const b = writeBatch(db);
  b.set(doc(db, 'meta/bootstrap'), { adminUid: 'first' });
  b.set(doc(db, 'users/first'), { email: 'first@stc.test', role: 'admin', sectionId: '', instructorId: '' });
  await assertSucceeds(b.commit());
  const db2 = env.authenticatedContext('second', { email: 'second@stc.test' }).firestore();
  const b2 = writeBatch(db2);
  b2.set(doc(db2, 'users/second'), { email: 'second@stc.test', role: 'admin', sectionId: '', instructorId: '' });
  await assertFails(b2.commit());
});

test('an invited, verified email joins with exactly the invited role', async () => {
  const ok = env.authenticatedContext('new', { email: 'new@stc.test', email_verified: true }).firestore();
  await assertFails(setDoc(doc(ok, 'users/new'), { email: 'new@stc.test', role: 'senior', sectionId: 'electrical', instructorId: 'ali' }));
  await assertSucceeds(setDoc(doc(ok, 'users/new'), { email: 'new@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' }));
  const unverified = env.authenticatedContext('new2', { email: 'new@stc.test', email_verified: false }).firestore();
  await assertFails(setDoc(doc(unverified, 'users/new2'), { email: 'new@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' }));
});

test('an invited person who cannot verify asks to be admitted; only the admitted account joins', async () => {
  const me = env.authenticatedContext('new', { email: 'new@stc.test', email_verified: false }).firestore();
  const joinAs = (d, u) => setDoc(doc(d, `users/${u}`), { email: 'new@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' });
  await assertFails(joinAs(me, 'new'));
  // they may only put their own uid on their own invite
  await assertFails(updateDoc(doc(me, 'invites/new@stc.test'), { pendingUid: 'someone', waitAdmit: true }));
  await assertFails(updateDoc(doc(me, 'invites/new@stc.test'), { pendingUid: 'new', waitAdmit: true, admittedUid: 'new' }));
  await assertFails(updateDoc(doc(me, 'invites/new@stc.test'), { pendingUid: 'new', waitAdmit: true, role: 'admin' }));
  await assertFails(updateDoc(doc(stranger(), 'invites/new@stc.test'), { pendingUid: 'nobody', waitAdmit: true }));
  await assertSucceeds(updateDoc(doc(me, 'invites/new@stc.test'), { pendingUid: 'new', pendingName: 'New', waitAdmit: true }));
  // an instructor cannot admit; the senior (instructor invite) and the admin can
  await assertFails(updateDoc(doc(as('ali'), 'invites/new@stc.test'), { admittedUid: 'new', waitAdmit: false }));
  await assertFails(updateDoc(doc(as('seniorE'), 'invites/boss@stc.test'), { admittedUid: 'x', waitAdmit: false }));
  await assertSucceeds(updateDoc(doc(as('seniorE'), 'invites/new@stc.test'), { admittedUid: 'new', waitAdmit: false }));
  await assertSucceeds(updateDoc(doc(as('admin'), 'invites/new@stc.test'), { admittedUid: 'new', waitAdmit: false }));
  // another account with the same email (other uid) is still refused
  const other = env.authenticatedContext('new2', { email: 'new@stc.test', email_verified: false }).firestore();
  await assertFails(joinAs(other, 'new2'));
  await assertFails(setDoc(doc(me, 'users/new'), { email: 'new@stc.test', role: 'senior', sectionId: 'electrical', instructorId: 'ali' }));
  const b = writeBatch(me);
  b.set(doc(me, 'users/new'), { email: 'new@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' });
  b.update(doc(me, 'invites/new@stc.test'), { pendingUid: 'new', waitAdmit: false });
  await assertSucceeds(b.commit());
  // once joined, the invite is no longer theirs to change
  await assertFails(updateDoc(doc(me, 'invites/new@stc.test'), { pendingUid: 'new', waitAdmit: true }));
});

test('someone who has not joined sees only the bootstrap flag and their own invite', async () => {
  const s = stranger();
  await assertSucceeds(getDoc(doc(s, 'meta/bootstrap')));
  await assertFails(getDoc(doc(s, 'meta/settings')));
  await assertFails(getDocs(collection(s, 'users')));
  await assertFails(getDocs(collection(s, 'courses')));
  await assertFails(getDoc(doc(s, 'invites/new@stc.test')));
  const invited = env.authenticatedContext('new', { email: 'new@stc.test', email_verified: true }).firestore();
  await assertSucceeds(getDoc(doc(invited, 'invites/new@stc.test')));
});

// ---------- accounts and invitations ----------
test('only admins and seniors list accounts; anyone reads their own', async () => {
  await assertSucceeds(getDocs(collection(as('admin'), 'users')));
  await assertSucceeds(getDocs(collection(as('seniorE'), 'users')));
  await assertFails(getDocs(collection(as('ali'), 'users')));
  await assertFails(getDocs(collection(as('principal'), 'users')));
  await assertSucceeds(getDoc(doc(as('ali'), 'users/ali')));
  await assertFails(getDoc(doc(as('ali'), 'users/seniorE')));
});

test('a user changes only their own name and phone', async () => {
  await assertSucceeds(updateDoc(doc(as('ali'), 'users/ali'), { name: 'Ali H', phone: '03 1' }));
  await assertFails(updateDoc(doc(as('ali'), 'users/ali'), { role: 'admin' }));
  await assertFails(updateDoc(doc(as('ali'), 'users/omar'), { phone: '1' }));
  await assertSucceeds(updateDoc(doc(as('admin'), 'users/ali'), { role: 'senior', sectionId: 'electrical' }));
});

test('seniors read and manage instructor invitations only', async () => {
  const se = as('seniorE');
  await assertSucceeds(getDocs(query(collection(se, 'invites'), where('role', '==', 'instructor'))));
  await assertFails(getDocs(collection(se, 'invites')));
  await assertFails(getDoc(doc(se, 'invites/boss@stc.test')));
  await assertSucceeds(setDoc(doc(se, 'invites/x@stc.test'), { email: 'x@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: '' }));
  await assertFails(setDoc(doc(se, 'invites/y@stc.test'), { email: 'y@stc.test', role: 'senior', sectionId: 'electrical', instructorId: '' }));
  // Own section only: not another section, not another section's timetable name.
  await assertSucceeds(setDoc(doc(se, 'invites/a2@stc.test'), { email: 'a2@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'ali' }));
  await assertFails(setDoc(doc(se, 'invites/z@stc.test'), { email: 'z@stc.test', role: 'instructor', sectionId: 'mechanical-1', instructorId: '' }));
  await assertFails(setDoc(doc(se, 'invites/o@stc.test'), { email: 'o@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'omar' }));
  // A new name of their section, created in the same batch as the invitation.
  const b = writeBatch(se);
  b.set(doc(se, 'instructors/new-teacher'), { name: 'New teacher', sectionId: 'electrical', phone: '' });
  b.set(doc(se, 'invites/nt@stc.test'), { email: 'nt@stc.test', role: 'instructor', sectionId: 'electrical', instructorId: 'new-teacher' });
  await assertSucceeds(b.commit());
  await assertFails(deleteDoc(doc(se, 'invites/boss@stc.test')));
  await assertSucceeds(getDocs(query(collection(as('admin'), 'invites'), where('role', '==', 'admin'))));
  await assertFails(getDocs(collection(as('ali'), 'invites')));
});

// ---------- structure ----------
test('seniors edit their own section’s courses only, and cannot move them', async () => {
  const se = as('seniorE');
  await assertSucceeds(updateDoc(doc(se, 'courses/EE'), { slots: [{ day: 1, period: 1, instructorId: 'ali' }] }));
  await assertFails(updateDoc(doc(se, 'courses/EE'), { sectionId: 'mechanical-1' }));
  await assertFails(updateDoc(doc(se, 'courses/MT'), { slots: [] }));
  await assertSucceeds(setDoc(doc(se, 'courses/GE'), { code: 'GE', sectionId: 'electrical', slots: [] }));
  await assertFails(setDoc(doc(se, 'courses/XX'), { code: 'XX', sectionId: 'mechanical-1', slots: [] }));
  await assertFails(updateDoc(doc(as('ali'), 'courses/EE'), { slots: [] }));
  await assertFails(updateDoc(doc(as('principal'), 'courses/EE'), { slots: [] }));
});

test('instructor names: seniors change phone numbers only (no moving someone into their section)', async () => {
  const se = as('seniorE');
  // Common instructors (another section) are view only for a senior.
  await assertSucceeds(updateDoc(doc(se, 'instructors/ali'), { phone: '03 5' }));
  await assertFails(updateDoc(doc(se, 'instructors/omar'), { phone: '03 5' }));
  await assertFails(updateDoc(doc(se, 'instructors/omar'), { sectionId: 'electrical' }));
  await assertFails(updateDoc(doc(se, 'instructors/omar'), { name: 'Someone else' }));
  await assertSucceeds(setDoc(doc(se, 'instructors/new-name'), { name: 'New name', sectionId: 'electrical' }));
  await assertFails(setDoc(doc(se, 'instructors/other'), { name: 'Other', sectionId: 'mechanical-1' }));
  await assertSucceeds(updateDoc(doc(as('ali'), 'instructors/ali'), { phone: '03 7' }));
  await assertFails(updateDoc(doc(as('ali'), 'instructors/omar'), { phone: '03 7' }));
  await assertSucceeds(updateDoc(doc(as('admin'), 'instructors/omar'), { sectionId: 'electrical' }));
});

// ---------- trainees and attendance ----------
test('trainee lists: must filter by course, and only courses one may see', async () => {
  const q = (db, code) => getDocs(query(collection(db, 'trainees'), where('courseCode', '==', code)));
  await assertSucceeds(q(as('seniorE'), 'EE'));
  await assertFails(q(as('seniorE'), 'MT'));
  await assertSucceeds(q(as('ali'), 'EE'));
  await assertFails(q(as('ali'), 'MT'));
  await assertSucceeds(q(as('principal'), 'MT'));
  await assertFails(getDocs(collection(as('seniorE'), 'trainees'))); // no courseCode filter (only admin may)
  await assertSucceeds(setDoc(doc(as('seniorE'), 'trainees/t9'), { courseCode: 'EE', name: 'New', status: 'active' }));
  await assertFails(setDoc(doc(as('seniorE'), 'trainees/t8'), { courseCode: 'MT', name: 'New', status: 'active' }));
  await assertFails(updateDoc(doc(as('seniorE'), 'trainees/t1'), { courseCode: 'MT' }));
  await assertFails(setDoc(doc(as('principal'), 'trainees/t7'), { courseCode: 'EE', name: 'New' }));
});

test('instructors take attendance on the same Beirut day only; seniors any day', async () => {
  const today = { courseCode: 'EE', date: T.date, dayStart: T.dayStart, daily: { t1: 'P' }, periods: {} };
  await assertSucceeds(setDoc(doc(as('ali'), `attendance/EE_${T.date}`), today));
  await assertFails(setDoc(doc(as('ali'), `attendance/EE_${Y.date}`), { courseCode: 'EE', date: Y.date, dayStart: Y.dayStart, daily: { t1: 'U' }, periods: {} }));
  await assertFails(setDoc(doc(as('omar'), `attendance/EE_${T.date}`), today));
  await assertSucceeds(setDoc(doc(as('seniorE'), `attendance/EE_${Y.date}`), { courseCode: 'EE', date: Y.date, dayStart: Y.dayStart, daily: { t1: 'S' }, periods: {} }));
  await assertFails(setDoc(doc(as('seniorM'), `attendance/EE_${Y.date}`), { courseCode: 'EE', date: Y.date, dayStart: Y.dayStart, daily: { t1: 'S' }, periods: {} }));
  // id, date and dayStart must agree
  await assertFails(setDoc(doc(as('seniorE'), 'attendance/EE_2026-01-06'), { courseCode: 'EE', date: Y.date, dayStart: Y.dayStart, daily: {}, periods: {} }));
  await assertFails(setDoc(doc(as('seniorE'), `attendance/EE_${Y.date}`), { courseCode: 'EE', date: Y.date, dayStart: T.dayStart, daily: {}, periods: {} }));
  await assertFails(setDoc(doc(as('principal'), `attendance/EE_${T.date}`), today));
  // reading
  await assertSucceeds(getDocs(query(collection(as('principal'), 'attendance'), where('courseCode', '==', 'EE'))));
  await assertFails(getDocs(query(collection(as('omar'), 'attendance'), where('courseCode', '==', 'EE'))));
  await assertSucceeds(getDoc(doc(as('omar'), 'attendance/EE_2030-01-01'))); // a day with no record reveals nothing
});

// ---------- check-ins ----------
test('check-ins: an instructor starts their own period today; the instructor’s senior marks S/U', async () => {
  const id = `${T.date}_EE_1`;
  const base = { date: T.date, dayStart: T.dayStart, courseCode: 'EE', period: 1 };
  await assertFails(setDoc(doc(as('ali'), `checkins/${id}`), { ...base, instructorId: 'ali', uid: 'ali', status: 'U' }));
  await assertFails(setDoc(doc(as('ali'), `checkins/${id}`), { ...base, instructorId: 'omar', uid: 'ali', status: 'P' }));
  await assertSucceeds(setDoc(doc(as('ali'), `checkins/${id}`), { ...base, instructorId: 'ali', uid: 'ali', status: 'P' }));
  await assertFails(updateDoc(doc(as('ali'), `checkins/${id}`), { status: 'S' }));
  await assertSucceeds(updateDoc(doc(as('seniorE'), `checkins/${id}`), { status: 'U', remark: 'late' }));
  // Omar (mechanical) teaches a period in EE: his own senior marks it, the other section's senior cannot
  const id2 = `${T.date}_EE_2`;
  await assertSucceeds(setDoc(doc(as('seniorM'), `checkins/${id2}`), { ...base, period: 2, instructorId: 'omar', uid: 'seniorM', status: 'S' }));
  await assertFails(updateDoc(doc(as('seniorM'), `checkins/${id2}`), { instructorId: 'ali' }));
  await assertFails(setDoc(doc(as('seniorM'), `checkins/${T.date}_EE_3`), { ...base, period: 3, instructorId: 'ali', uid: 'seniorM', status: 'U' }));
  await assertFails(setDoc(doc(as('principal'), `checkins/${T.date}_EE_4`), { ...base, period: 4, instructorId: 'ali', uid: 'principal', status: 'P' }));
});

// ---------- daily situation report ----------
test('DSR: the section’s senior or an admin writes it', async () => {
  const d = { date: T.date, sectionId: 'electrical', situation: 'Riot' };
  await assertSucceeds(setDoc(doc(as('seniorE'), `dsr/${T.date}_electrical`), d));
  await assertFails(setDoc(doc(as('seniorM'), `dsr/${T.date}_electrical`), d));
  await assertFails(setDoc(doc(as('seniorE'), `dsr/${T.date}_mechanical-1`), d)); // id must match sectionId
  await assertFails(setDoc(doc(as('principal'), `dsr/${T.date}_electrical`), d));
  await assertSucceeds(setDoc(doc(as('admin'), `dsr/${T.date}_mechanical-1`), { ...d, sectionId: 'mechanical-1' }));
  await assertSucceeds(getDocs(query(collection(as('ali'), 'dsr'), where('sectionId', '==', 'electrical'))));
});

test('settings: everyone who joined reads them, only admins change them', async () => {
  await assertSucceeds(getDoc(doc(as('ali'), 'meta/settings')));
  await assertFails(setDoc(doc(as('seniorE'), 'meta/settings'), { periods: [] }));
  await assertSucceeds(setDoc(doc(as('admin'), 'meta/settings'), { periods: [] }, { merge: true }));
  await assertFails(setDoc(doc(as('admin'), 'meta/bootstrap'), { adminUid: 'x' }));
});
