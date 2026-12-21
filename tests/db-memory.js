// In-memory replacement for public/js/db.js, used only by the browser tests.
const store = new Map(); // path -> data
const watchers = new Set();
let user = null;
const authCbs = new Set();
window.__store = store;
window.__setUser = (u) => { user = u; authCbs.forEach((cb) => cb(u)); };

export const isMock = true;
class TS { constructor(d) { this.d = d; } toDate() { return this.d; } }

const clone = (v) => (v instanceof TS ? v : Array.isArray(v) ? v.map(clone) : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const resolve = (v) => (v === NOW ? new TS(new Date(window.__NOW || Date.now())) : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' && !(v instanceof TS) && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v);
function deepMerge(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof TS) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}
const collOf = (path) => path.split('/').slice(0, -1).join('/');
function match(data, filters) {
  return (filters || []).every(([f, op, v]) => {
    const x = data[f];
    if (op === '==') return x === v;
    if (op === '>=') return x >= v;
    if (op === '<=') return x <= v;
    if (op === 'in') return v.includes(x);
    if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
    throw new Error('op ' + op);
  });
}
function rows(coll, filters) {
  const out = [];
  for (const [p, d] of store) if (collOf(p) === coll && match(d, filters)) out.push({ id: p.split('/').pop(), ...clone(d) });
  return out;
}
function changed() { setTimeout(() => watchers.forEach((w) => w()), 0); }
const NOW = { __now: true };

export function onAuth(cb) { authCbs.add(cb); setTimeout(() => cb(user), 0); return () => authCbs.delete(cb); }
// Emails stay unverified after sign-up until reloadUser() (the "Continue" button), unless
// window.__noVerify is set: then the verification email "never arrives".
const unverified = new Set();
export async function signIn(email) { window.__setUser({ uid: 'u_' + email.replace(/\W/g, '_'), email: email.toLowerCase(), emailVerified: !unverified.has(email.toLowerCase()), name: '' }); }
export async function signUp(email, pw, name) { unverified.add(email.toLowerCase()); window.__setUser({ uid: 'u_' + email.replace(/\W/g, '_'), email: email.toLowerCase(), emailVerified: false, name }); }
export async function signOut() { window.__setUser(null); }
export async function resetPassword() {}
export async function resendVerification() {}
export async function reloadUser() { if (!window.__noVerify) { unverified.delete(user.email); user = { ...user, emailVerified: true }; } return { ...user }; }

export async function get(path) { const d = store.get(path); return d ? { id: path.split('/').pop(), ...clone(d) } : null; }
export async function list(coll, filters) { return rows(coll, filters); }
export function watch(coll, filters, cb) { const w = () => cb(rows(coll, filters)); watchers.add(w); w(); return () => watchers.delete(w); }
export function watchDoc(path, cb) { const w = async () => cb(await get(path)); watchers.add(w); w(); return () => watchers.delete(w); }
export async function set(path, data, merge = false) { store.set(path, merge ? deepMerge(store.get(path), resolve(data)) : resolve(data)); changed(); }
export async function update(path, data) { if (!store.has(path)) throw new Error('No document ' + path); store.set(path, { ...store.get(path), ...resolve(data) }); changed(); }
export async function remove(path) { store.delete(path); changed(); }
let n = 0;
export function newId() { return 'id' + (++n) + Math.random().toString(36).slice(2, 6); }
export async function add(coll, data) { const id = newId(); await set(`${coll}/${id}`, data); return id; }
export async function batch(ops) { for (const o of ops) { if (o.op === 'delete') await remove(o.path); else if (o.op === 'update') await update(o.path, o.data); else await set(o.path, o.data, o.merge); } }
export const now = () => NOW;
export const ts = (d) => new TS(d);
export function toDate(v) { if (!v) return null; if (v instanceof TS) return v.d; if (v instanceof Date) return v; return new Date(v); }

// Fake AI: records what would be sent, answers with a small table built from the context.
export async function testAppCheck() { return window.__appCheckError || ''; }
export async function askAI({ model, system, history = [], prompt, appCheck, onChunk }) {
  window.__asked = [...(window.__asked || []), model];
  window.__lastAsk = { model, system, history: [...history], prompt, appCheck };
  if (window.__aiError) throw new Error(window.__aiError);
  if ((window.__aiBusy || []).includes(model)) throw new Error('[503] The model is overloaded due to high demand.');
  const codes = [...new Set((system.match(/\bT\d+\b/g) || []))].slice(0, 2);
  const ins = [...new Set((system.match(/\bI\d+\b/g) || []))].slice(0, 1);
  const text = `Here is the answer to: ${prompt}\n\n| Trainee | U |\n|---|---|\n${codes.map((c, i) => `| ${c} | ${i + 1} |`).join('\n')}\n\nSuggested replacement: **${ins[0] || 'none'}**.`;
  onChunk?.(text.slice(0, 20));
  onChunk?.(text);
  return text;
}
