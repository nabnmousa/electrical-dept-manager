// Thin data layer over Firebase Auth + Firestore. Every screen goes through these functions.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut as fbSignOut, sendPasswordResetEmail, sendEmailVerification, updateProfile, connectAuthEmulator,
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, query, where,
  onSnapshot, writeBatch, serverTimestamp, Timestamp, connectFirestoreEmulator, memoryLocalCache,
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './config.js';

// Tests only: on localhost, "?emulator" in the URL (or window.__EMULATOR) points the app at the local
// Firebase emulators (npm run emulators) under the demo project "demo-stc", so no real data is touched.
const EMULATOR = ['localhost', '127.0.0.1'].includes(location.hostname)
  && !!(window.__EMULATOR || new URLSearchParams(location.search).has('emulator'));
const app = initializeApp(EMULATOR ? { ...firebaseConfig, projectId: 'demo-stc', apiKey: 'demo-key' } : firebaseConfig);
const auth = getAuth(app);
let fs;
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  fs = initializeFirestore(app, { localCache: memoryLocalCache() }); // no offline cache: every read is counted
  connectFirestoreEmulator(fs, '127.0.0.1', 8080);
} else try {
  // Offline cache: marks taken in a workshop with weak signal sync later.
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  fs = initializeFirestore(app, {});
}

const ref = (path) => doc(fs, ...path.split('/'));
const snapData = (s) => (s.exists() ? { id: s.id, ...s.data() } : null);
const build = (coll, filters = []) => query(collection(fs, coll), ...filters.map(([f, op, v]) => where(f, op, v)));

export const isMock = false;

// Emulator only: count document reads the way Firestore bills them (a query that returns nothing costs 1,
// a listener costs its first result and then 1 per changed document), so tests can measure each page.
const reads = { total: 0, by: {} };
function count(coll, n) {
  if (!EMULATOR) return;
  const top = coll.split('/')[0] + (coll.includes('/') ? '/*/' + coll.split('/').pop() : '');
  reads.total += n; reads.by[top] = (reads.by[top] || 0) + n;
}
if (EMULATOR) window.__reads = reads;
const collOfPath = (path) => path.split('/').slice(0, -1).join('/');

// ---------- auth ----------
const mapUser = (u) => u && { uid: u.uid, email: (u.email || '').toLowerCase(), emailVerified: u.emailVerified, name: u.displayName || '' };
export function onAuth(cb) { return onAuthStateChanged(auth, (u) => cb(mapUser(u))); }
export async function signIn(email, password) { await signInWithEmailAndPassword(auth, email.trim(), password); }
export async function signUp(email, password, name) {
  const c = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (name) await updateProfile(c.user, { displayName: name });
  await sendEmailVerification(c.user).catch(() => {});
}
export async function signOut() { await fbSignOut(auth); }
export async function resetPassword(email) { await sendPasswordResetEmail(auth, email.trim()); }
export async function resendVerification() { if (auth.currentUser) await sendEmailVerification(auth.currentUser); }
export async function reloadUser() {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true); // refresh email_verified claim for the rules
  return mapUser(auth.currentUser);
}

// ---------- data ----------
export async function get(path) { const s = await getDoc(ref(path)); count(collOfPath(path), 1); return snapData(s); }
export async function list(coll, filters) {
  const s = await getDocs(build(coll, filters));
  count(coll, Math.max(1, s.size));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export function watch(coll, filters, cb, onError) {
  let first = true;
  return onSnapshot(build(coll, filters), (s) => {
    count(coll, first ? Math.max(1, s.size) : s.docChanges().length); first = false;
    cb(s.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, onError);
}
export function watchDoc(path, cb, onError) { return onSnapshot(ref(path), (s) => { count(collOfPath(path), 1); cb(snapData(s)); }, onError); }
export async function set(path, data, merge = false) { await setDoc(ref(path), data, { merge }); }
export async function update(path, data) { await updateDoc(ref(path), data); }
export async function remove(path) { await deleteDoc(ref(path)); }
export async function add(coll, data) { return (await addDoc(collection(fs, coll), data)).id; }
export function newId(coll) { return doc(collection(fs, coll)).id; }

// ops: [{ op: 'set'|'update'|'delete', path, data, merge }]
export async function batch(ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(fs);
    for (const o of ops.slice(i, i + 400)) {
      if (o.op === 'delete') b.delete(ref(o.path));
      else if (o.op === 'update') b.update(ref(o.path), o.data);
      else b.set(ref(o.path), o.data, { merge: !!o.merge });
    }
    await b.commit();
  }
}

export const now = () => serverTimestamp();
export const ts = (date) => Timestamp.fromDate(date);
export function toDate(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  return new Date(v);
}

// ---------- AI assistant (Firebase AI Logic, Gemini Developer API free tier) ----------
// Loaded only when someone asks a question. history: [{ role: 'user'|'model', parts: [{ text }] }]
// appCheck: { provider: 'enterprise'|'v3'|'off', key }. App Check can be started only once per page.
let appCheckInst = null;
async function startAppCheck(appCheck = {}) {
  if (!appCheck.key || appCheck.provider === 'off') return null;
  const ac = await import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-check.js');
  if (!appCheckInst) {
    const provider = appCheck.provider === 'v3' ? new ac.ReCaptchaV3Provider(appCheck.key) : new ac.ReCaptchaEnterpriseProvider(appCheck.key);
    appCheckInst = ac.initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true });
  }
  // Get a token first, so an App Check problem shows App Check's own error code (not just Gemini's 401).
  try { await ac.getToken(appCheckInst, false); } catch (e) {
    const err = new Error(`App Check token failed (${e?.code || 'no code'}): ${e?.message || e}`);
    err.code = e?.code || 'appCheck/unknown';
    throw err;
  }
  return appCheckInst;
}
// Admin page: "Test App Check". Returns '' when a token was obtained, else the error text.
export async function testAppCheck(appCheck) {
  try { await startAppCheck(appCheck); return appCheck.key && appCheck.provider !== 'off' ? '' : 'App Check is off.'; } catch (e) {
    return `${e.message || e}${await exchangeDetails(appCheck)}`;
  }
}
// The SDK hides the server's reason for a failed token exchange. Repeat the exchange once by hand
// (the same call the SDK makes) and return Google's own error text.
async function exchangeDetails(appCheck) {
  try {
    if (appCheck.provider === 'v3') return '';
    const g = window.grecaptcha?.enterprise;
    if (!g) return ' — the reCAPTCHA Enterprise script did not load (blocked by the browser or an ad blocker?).';
    await new Promise((r) => g.ready(r));
    const token = await g.execute(appCheck.key, { action: 'fire_app_check' });
    const { projectId, appId, apiKey } = firebaseConfig;
    const res = await fetch(`https://content-firebaseappcheck.googleapis.com/v1/projects/${projectId}/apps/${appId}:exchangeRecaptchaEnterpriseToken?key=${apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recaptcha_enterprise_token: token }),
    });
    if (res.ok) return ' — a second try worked; reload the app.';
    const body = await res.json().catch(() => ({}));
    return ` — Google says (${res.status}): ${body?.error?.message || res.statusText}`;
  } catch (e) { return ` — (${e.message || e})`; }
}
export async function askAI({ model, system, history = [], prompt, appCheck = {}, onChunk }) {
  await startAppCheck(appCheck);
  const { getAI, getGenerativeModel, GoogleAIBackend } = await import('https://www.gstatic.com/firebasejs/11.10.0/firebase-ai.js');
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const m = getGenerativeModel(ai, { model, systemInstruction: system, generationConfig: { temperature: 0.2 } });
  const chat = m.startChat({ history });
  const res = await chat.sendMessageStream(prompt);
  let text = '';
  for await (const chunk of res.stream) { text += chunk.text(); onChunk?.(text); }
  return text;
}
