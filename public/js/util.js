import { TIME_ZONE, COUNTRY_CODE } from './config.js';

// ---------- DOM ----------
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export function mount(el, ...children) { el.replaceChildren(); append(el, children); }

export function toast(msg, kind = 'ok') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast ${kind}` }, msg);
  box.appendChild(t);
  setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3500);
}

export function errMsg(e) {
  const code = e?.code || '';
  const map = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'No account with this email.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'This email address is not valid.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No internet connection.',
    'permission-denied': 'You do not have permission to do this.',
  };
  return map[code] || e?.message || String(e);
}

// Run an async action from a button, with busy state and error toast.
export async function busy(btn, fn) {
  const old = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Please wait…'; }
  try { return await fn(); }
  catch (e) { console.error(e); toast(errMsg(e), 'err'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}

export function modal(title, body, actions = []) {
  const close = () => wrap.remove();
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal-head' }, h('h3', null, title), h('button', { class: 'icon', onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'modal-body' }, body),
      actions.length ? h('div', { class: 'modal-actions' }, actions.map((a) => {
        const b = h('button', { class: a.class || '' }, a.label);
        b.addEventListener('click', async () => { const r = await busy(b, () => a.onClick?.()); if (r !== false) close(); });
        return b;
      })) : null));
  document.body.appendChild(wrap);
  return close;
}

export const esc = (s) => String(s ?? '');

// ---------- time (always Beirut) ----------
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
});
const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// For tests: window.__NOW can override the clock.
export function nowDate() { return window.__NOW ? new Date(window.__NOW) : new Date(); }

export function beirut(d = nowDate()) {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WD[p.weekday], hhmm: `${p.hour}:${p.minute}` };
}
export const today = () => beirut().date;

// Exact instant of Beirut midnight for a YYYY-MM-DD date.
export function dayStart(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  for (const off of [2, 3]) {
    const t = new Date(Date.UTC(y, m - 1, d) - off * 3600e3);
    const b = beirut(t);
    if (b.date === dateStr && b.minutes === 0) return t;
  }
  return new Date(Date.UTC(y, m - 1, d) - 2 * 3600e3);
}
export function weekdayOf(dateStr) { return beirut(new Date(dayStart(dateStr).getTime() + 6 * 3600e3)).weekday; }
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
export const toMin = (hhmm) => { const [a, b] = (hhmm || '0:0').split(':').map(Number); return a * 60 + b; };
export const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function fmtDate(dateStr, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}
export function monthDays(ym) {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`);
}

// ---------- WhatsApp ----------
export function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = COUNTRY_CODE + d.slice(1);
  else if (d.length <= 8) d = COUNTRY_CODE + d;
  return d;
}
export function waLink(phone, text = '') {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
}
export function isGroupLink(url) { return /^https:\/\/chat\.whatsapp\.com\/\S+$/.test(String(url || '').trim()); }

// ---------- misc ----------
export function slug(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
}
export function byName(a, b) { return String(a.name || '').localeCompare(String(b.name || '')); }
export function pct(n, d) { return d ? Math.round((n / d) * 1000) / 10 : 0; }
