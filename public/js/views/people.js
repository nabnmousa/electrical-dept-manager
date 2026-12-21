import * as db from '../db.js';
import { h, mount, busy, toast, modal, waLink, byName, slug } from '../util.js';
import { S, isAdmin, isSenior, sectionName, instructor, loadCore, roleLabel } from '../state.js';
import { STAFF_TITLES, MAX_ADMINS } from '../config.js';

export async function renderPeople(main) {
  // Seniors may read instructor invitations only, so their query must ask for those (the rules check it).
  const [invites, users] = await Promise.all([db.list('invites', isAdmin() ? [] : [['role', '==', 'instructor']]), db.list('users')]);
  const usersByEmail = Object.fromEntries(users.map((u) => [String(u.email || '').toLowerCase(), u]));
  const admin = isAdmin();
  const mySec = S.me.sectionId;
  const visibleInvites = invites.filter((i) => admin || i.sectionId === mySec || i.createdBy === S.user.uid).sort((a, b) => a.id.localeCompare(b.id));
  const visibleUsers = users.filter((u) => admin || u.sectionId === mySec).sort(byName);
  const waiting = visibleInvites.filter((v) => isWaiting(v) && !usersByEmail[v.id]);
  S.waitAdmit = waiting.length;
  // A senior manages their own section's instructors (and unassigned names teaching in their courses);
  // common instructors (of other sections, teaching in this section) are listed view only.
  const insts = S.instructors.filter((i) => admin || i.sectionId === mySec || teachesInSection(i.id, mySec))
    .map((i) => ({ i, own: admin || ownInstructor(i) }))
    .sort((a, b) => (b.own - a.own) || byName(a.i, b.i));

  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'People'),
      h('button', { class: 'primary', onclick: () => inviteForm(null) }, '+ Invite someone')),
    h('p', { class: 'small muted' }, 'To give someone access: invite their email here, then send them the invitation message (WhatsApp or email) that opens after you save. It has a join link; they create their account with that email and confirm the verification email. If that email never arrives, they ask you and you tap Admit under Invitations.'),
    waiting.length ? h('div', { class: 'card warn' },
      h('b', null, `${waiting.length} ${waiting.length === 1 ? 'person is' : 'people are'} waiting for you to admit them.`),
      h('div', { class: 'small' }, 'They created their account but could not verify their email. Admit only people you invited and who told you they signed up.'),
      h('div', { class: 'list' }, waiting.map((v) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', null, v.name || v.pendingName || v.id), ' ', h('span', { class: 'small muted' }, v.id),
          h('div', { class: 'small' }, roleLabel(v), v.pendingAt?.toDate ? ` · asked ${v.pendingAt.toDate().toLocaleString('en-GB', { timeZone: 'Asia/Beirut', dateStyle: 'medium', timeStyle: 'short' })}` : '')),
        admitButton(v))))) : null,

    h('div', { class: 'row between' }, h('h3', null, 'Instructors (timetable names)'),
      h('button', { onclick: () => editInstructor(null) }, '+ Add instructor')),
    h('p', { class: 'small muted' }, 'Add phone numbers so everyone can message instructors on WhatsApp from the live board. A new instructor can then be given periods from a course page (tap a timetable cell).'),
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Section'), h('th', null, 'Phone'), h('th', null, 'Account'), h('th'))),
      h('tbody', null, insts.map(({ i, own }) => {
        const joinedUser = users.find((u) => u.instructorId === i.id);
        const inv = invites.find((v) => v.instructorId === i.id);
        const acct = joinedUser || inv;
        if (!own) {
          return h('tr', { class: 'dim' },
            h('td', null, i.name, h('span', { class: 'badge idle small' }, 'common')),
            h('td', null, sectionName(i.sectionId)),
            h('td', null, i.phone ? h('a', { href: waLink(i.phone), target: '_blank', rel: 'noopener' }, i.phone) : h('span', { class: 'muted' }, '—')),
            h('td', { class: 'small muted' }, 'view only'), h('td'));
        }
        return h('tr', null,
          h('td', null, i.name, i.placeholder ? h('span', { class: 'badge warn small' }, 'vacant') : null),
          h('td', null, sectionName(i.sectionId)),
          h('td', null, i.phone ? h('a', { href: waLink(i.phone), target: '_blank', rel: 'noopener' }, i.phone) : h('span', { class: 'muted' }, '—')),
          h('td', { class: 'small' }, joinedUser ? `✓ ${joinedUser.email}` : inv ? `invited: ${inv.id}` : h('span', { class: 'muted' }, 'none')),
          h('td', null, h('button', { class: 'small', onclick: () => editInstructor(i) }, 'Edit'),
            !acct ? h('button', { class: 'small', onclick: () => inviteForm({ instructorId: i.id, name: i.name, phone: i.phone || '', sectionId: i.sectionId || mySec || '' }) }, 'Invite') : null));
      })))),

    h('h3', null, 'Invitations'),
    visibleInvites.length ? h('div', { class: 'list' }, visibleInvites.map((v) => {
      const joined = usersByEmail[v.id];
      return h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', null, v.name || v.id), ' ', h('span', { class: 'small muted' }, v.id),
          h('div', { class: 'small' }, roleLabel(v), v.sectionId ? ` · ${sectionName(v.sectionId)}` : '', v.instructorId ? ` · timetable: ${instructor(v.instructorId)?.name || v.instructorId}` : '')),
        h('span', { class: `badge ${joined ? 'ok' : 'warn'}` }, joined ? 'Joined' : isWaiting(v) ? 'Asks to join' : v.admittedUid ? 'Admitted' : 'Waiting'),
        !joined && isWaiting(v) ? admitButton(v) : null,
        !joined ? h('button', { class: 'small', onclick: () => shareInvite(v) }, 'Send invitation message') : null,
        (admin || v.role === 'instructor') ? h('button', { class: 'small ghost', onclick: async () => {
          if (!confirm(`Delete the invitation for ${v.id}?`)) return;
          await db.remove(`invites/${v.id}`); window.dispatchEvent(new HashChangeEvent('hashchange'));
        } }, 'Delete') : null);
    })) : h('p', { class: 'muted' }, 'No invitations yet.'),

    h('h3', null, 'Accounts'),
    admin ? h('p', { class: 'small muted' }, `Administrators: ${users.filter((u) => u.role === 'admin').length} of ${MAX_ADMINS}. An administrator can also lead a section and hold a job title (e.g. Principal).`) : null,
    h('div', { class: 'list' }, visibleUsers.map((u) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, u.name), ' ', h('span', { class: 'small muted' }, u.email),
        h('div', { class: 'small' }, roleLabel(u), u.sectionId ? ` · ${sectionName(u.sectionId)}` : '', u.instructorId ? ` · teaches as: ${instructor(u.instructorId)?.name || u.instructorId}` : '')),
      admin ? h('button', { class: 'small', onclick: () => editUser(u) }, 'Edit') : null,
      admin && u.id !== S.user.uid ? h('button', { class: 'small danger', onclick: () => deleteAccount(u) }, 'Delete') : null))));
}

// The invited person signed up but has not verified their email: they wait to be admitted.
const isWaiting = (v) => !!(v.waitAdmit && v.pendingUid && v.admittedUid !== v.pendingUid);

// Admitting binds the invitation to that one account (its uid), so nobody else can use it.
function admitButton(v) {
  const b = h('button', { class: 'small primary' }, 'Admit');
  b.addEventListener('click', () => {
    if (!confirm(`Admit ${v.name || v.pendingName || v.id} (${v.id}) without email verification?\n\nDo this only if you invited this person and they told you they created their account.`)) return;
    busy(b, async () => {
      await db.update(`invites/${v.id}`, { admittedUid: v.pendingUid, admittedBy: S.user.uid, admittedAt: db.now(), waitAdmit: false });
      toast(`${v.name || v.id} is admitted. They can now open the app (or press Continue).`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
  });
  return b;
}

// A senior's own instructor: a timetable name of their section. Unassigned names wait for the admin to set their section.
const ownInstructor = (i) => isAdmin() || (!!i && !!i.sectionId && i.sectionId === S.me.sectionId);

function teachesInSection(instructorId, sectionId) {
  return S.courses.some((c) => c.sectionId === sectionId && (c.instructorIds || []).includes(instructorId));
}

const roleName = (r) => ({ admin: 'Administrator', senior: 'Senior instructor', instructor: 'Instructor', staff: 'Administrative staff' }[r] || r);

function roleSelect(value) {
  const roles = isAdmin() ? ['instructor', 'senior', 'staff', 'admin'] : ['instructor'];
  return h('select', null, roles.map((r) => h('option', { value: r, selected: r === value }, roleName(r))));
}
// Job title: required for administrative staff, optional for an admin who also holds a post (double role).
function titleField(role, value) {
  const sel = h('select', null, h('option', { value: '' }, '— none —'), STAFF_TITLES.map((t) => h('option', { value: t, selected: t === value }, t)));
  const label = h('label', null, 'Job title', sel);
  const sync = () => {
    label.style.display = role.value === 'staff' || role.value === 'admin' ? '' : 'none';
    if (role.value === 'staff' && !sel.value) sel.value = STAFF_TITLES[0];
  };
  role.addEventListener('change', sync); sync();
  return { label, sel, value: () => (role.value === 'staff' || role.value === 'admin' ? sel.value : '') };
}
// Section hint changes with the role: an admin may also lead a section (double role).
function sectionLabel(role, sec) {
  const hint = h('span', { class: 'small muted' });
  const sync = () => { hint.textContent = role.value === 'admin' ? 'Optional: the section this administrator also leads as senior instructor.' : ''; };
  role.addEventListener('change', sync); sync();
  return h('label', null, 'Section', sec, hint);
}
// Room for one more administrator? (accounts + waiting invitations, not counting this email)
async function adminRoom(email) {
  const [users, invites] = await Promise.all([db.list('users', [['role', '==', 'admin']]), db.list('invites', [['role', '==', 'admin']])]);
  const emails = new Set([...users.filter((u) => u.role === 'admin').map((u) => u.email),
    ...invites.filter((i) => i.role === 'admin' && !users.some((u) => u.email === i.id)).map((i) => i.id)]);
  emails.delete(email);
  return emails.size < MAX_ADMINS;
}

// Create a new instructor name (someone not in the imported timetable, e.g. a new teacher or a senior who teaches).
export async function createInstructor(name, sectionId, phone = '') {
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n) throw new Error('Type the instructor name.');
  const same = S.instructors.find((i) => i.name.toLowerCase() === n.toLowerCase());
  if (same) return same.id;
  let id = slug(n); let k = 2;
  while (instructor(id)) id = `${slug(n)}-${k++}`;
  await db.set(`instructors/${id}`, { name: n, sectionId: sectionId || '', timetableSection: '', placeholder: false, phone, createdBy: S.user.uid, createdAt: db.now() });
  await loadCore();
  return id;
}
function sectionSelect(value) {
  return h('select', { disabled: !isAdmin() }, h('option', { value: '' }, '— none —'),
    S.sections.map((s) => h('option', { value: s.id, selected: s.id === value }, s.name)));
}
// Select of timetable names, with "+ New name…" that reveals a text box.
function instructorSelect(value) {
  const sel = h('select', null, h('option', { value: '' }, '— does not teach —'),
    S.instructors.filter((i) => ownInstructor(i) || i.id === value).map((i) => h('option', { value: i.id, selected: i.id === value }, i.name)),
    h('option', { value: '__new' }, '+ New name (not in the timetable)…'));
  const box = h('input', { placeholder: 'New instructor name', style: { display: 'none' } });
  sel.addEventListener('change', () => { box.style.display = sel.value === '__new' ? '' : 'none'; if (sel.value === '__new') box.focus(); });
  const wrap = h('div', { class: 'stack' }, sel, box);
  // Resolves the chosen id, creating the new name first if needed.
  wrap.resolve = async (sectionId) => (sel.value === '__new' ? createInstructor(box.value || '', sectionId) : sel.value);
  wrap.sel = sel;
  return wrap;
}

export function inviteForm(pre) {
  const email = h('input', { type: 'email', placeholder: 'name@example.com' });
  const name = h('input', { value: pre?.name || '' });
  const role = roleSelect(pre?.role || 'instructor');
  const title = titleField(role, pre?.staffTitle || '');
  const sec = sectionSelect(pre?.sectionId ?? (S.me.sectionId || ''));
  const insBox = instructorSelect(pre?.instructorId || '');
  const ins = { value: '' };
  const phone = h('input', { type: 'tel', value: pre?.phone || '', placeholder: '03 123456' });
  modal('Invite someone', h('div', { class: 'stack' },
    h('label', null, 'Email', email), h('label', null, 'Full name', name), h('label', null, 'Role', role), title.label,
    sectionLabel(role, sec),
    h('label', null, 'Teaches as (name in the timetable)', insBox, h('span', { class: 'small muted' }, 'Links the account to their periods, so they can start sessions and take attendance. A senior instructor who also teaches needs this too.')),
    h('label', null, 'Phone (WhatsApp)', phone)),
  [{ label: 'Send invitation', class: 'primary', onClick: async () => {
    const e = email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { toast('Enter a valid email.', 'err'); return false; }
    if (role.value === 'senior' && !sec.value) { toast('Choose the section this senior instructor manages.', 'err'); return false; }
    if (insBox.sel.value === '__new' && !isAdmin() && !(isSenior() && sec.value === S.me.sectionId)) { toast('Only the administrator can add a name for another section.', 'err'); return false; }
    if (role.value === 'admin' && !(await adminRoom(e))) { toast(`There can be at most ${MAX_ADMINS} administrators.`, 'err'); return false; }
    ins.value = await insBox.resolve(sec.value);
    const staffTitle = title.value();
    const [existing] = await db.list('users', [['email', '==', e]]);
    if (existing) {
      if (!isAdmin()) { toast(`${e} already has an account. Ask the administrator to change it.`, 'err'); return false; }
      const upd = { sectionId: sec.value, instructorId: ins.value, staffTitle };
      if (existing.id !== S.user.uid) upd.role = role.value; // never change your own role here
      if (name.value.trim()) upd.name = name.value.trim();
      const ops = [{ op: 'update', path: `users/${existing.id}`, data: upd }];
      if (ins.value && phone.value.trim()) ops.push({ op: 'update', path: `instructors/${ins.value}`, data: { phone: phone.value.trim() } });
      if (leadsSection(role.value, sec.value)) ops.push({ op: 'update', path: `sections/${sec.value}`, data: { seniorEmail: e, seniorName: upd.name || existing.name || '' } });
      await db.batch(ops);
      if (existing.id === S.user.uid) Object.assign(S.me, upd);
      await loadCore();
      toast(`${e} already had an account, so it was updated directly${existing.id === S.user.uid && role.value !== existing.role ? ' (your own role stays the same)' : ''}.`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return;
    }
    const data = { email: e, name: name.value.trim(), role: role.value, staffTitle, sectionId: sec.value, instructorId: ins.value, phone: phone.value.trim(), createdBy: S.user.uid, createdAt: db.now() };
    const ops = [{ op: 'set', path: `invites/${e}`, data }];
    if (ins.value && phone.value.trim() && ownInstructor(instructor(ins.value))) ops.push({ op: 'update', path: `instructors/${ins.value}`, data: { phone: phone.value.trim() } });
    if (isAdmin() && leadsSection(role.value, sec.value)) ops.push({ op: 'update', path: `sections/${sec.value}`, data: { seniorEmail: e, seniorName: data.name } });
    await db.batch(ops);
    await loadCore();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    setTimeout(() => shareInvite({ ...data, id: e }), 50);
  } }]);
}

// A senior leads their section; an admin with a section leads it too, unless it already has a senior.
function leadsSection(role, sec) {
  if (!sec) return false;
  if (role === 'senior') return true;
  return role === 'admin' && !S.sections.find((x) => x.id === sec)?.seniorEmail;
}

const ROLE_WORD = { admin: 'administrator', senior: 'senior instructor', instructor: 'instructor', staff: 'staff member' };

export function inviteMessage(v) {
  const base = location.origin + location.pathname;
  const link = `${base}#/join/${encodeURIComponent(v.id || v.email)}`;
  return `Hello ${v.name || ''},\n\nYou are invited to STC Management as ${v.role === 'staff' && v.staffTitle ? v.staffTitle.toLowerCase() : ROLE_WORD[v.role] || v.role}${v.sectionId ? ` (${sectionName(v.sectionId)})` : ''}.\n\n`
    + `1. Open this link: ${link}\n`
    + `2. Create your account with this email: ${v.id || v.email}\n`
    + `3. Open the verification email we send you (check Spam too), then go back to the app and press Continue.\n`
    + `   No email? Just tell me and I will admit you from the app.\n\n`
    + `Tip: on your phone choose "Add to Home screen" to install the app.`;
}

export function shareInvite(v) {
  const text = inviteMessage(v);
  const wa = v.phone ? waLink(v.phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  const mail = `mailto:${encodeURIComponent(v.id || v.email)}?subject=${encodeURIComponent('Your STC Management invitation')}&body=${encodeURIComponent(text)}`;
  const box = h('textarea', { rows: 9, readonly: true, style: { width: '100%' } });
  box.value = text;
  const copy = h('button', null, 'Copy message');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); toast('Message copied.'); }
    catch { box.select(); document.execCommand('copy'); toast('Message copied.'); }
  });
  modal(`Send the invitation to ${v.name || v.id || v.email}`, h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'The app does not send invitations by itself. Send this message so they know how to join:'),
    box,
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn wa', href: wa, target: '_blank', rel: 'noopener' }, v.phone ? 'Send on WhatsApp' : 'WhatsApp (choose contact)'),
      h('a', { class: 'btn', href: mail }, 'Send by email'),
      copy)));
}

function editInstructor(i) {
  const isNew = !i;
  const admin = isAdmin();
  const phone = h('input', { type: 'tel', value: i?.phone || '' });
  const name = h('input', { value: i?.name || '', disabled: !isNew && !admin, placeholder: 'Full name' });
  const sec = sectionSelect(i ? i.sectionId || '' : S.me.sectionId || '');
  const used = i ? S.courses.filter((c) => (c.instructorIds || []).includes(i.id)).map((c) => c.code) : [];
  modal(isNew ? 'Add instructor' : `Instructor: ${i.name}`, h('div', { class: 'stack' },
    h('label', null, isNew ? 'Name' : 'Name (as in timetable)', name),
    h('label', null, 'Section', sec),
    h('label', null, 'Phone (WhatsApp)', phone, h('span', { class: 'small muted' }, 'Local numbers like 03 123456 are fine.')),
    isNew ? h('p', { class: 'small muted' }, 'Then open a course page and tap a timetable cell to give them periods, and invite them so they can sign in.')
      : used.length ? h('p', { class: 'small muted' }, `Teaches in: ${used.join(', ')}`) : null),
  [
    !isNew && admin && !used.length ? { label: 'Delete', class: 'danger', onClick: async () => {
      if (!confirm(`Delete ${i.name}? They have no periods in the timetable.`)) return false;
      await db.remove(`instructors/${i.id}`); await loadCore();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } } : null,
    { label: 'Save', class: 'primary', onClick: async () => {
      if (isNew) {
        if (!admin && sec.value !== S.me.sectionId) { toast('You can add instructors to your own section only.', 'err'); return false; }
        if (S.instructors.some((x) => x.name.toLowerCase() === name.value.trim().toLowerCase())) { toast('This name already exists.', 'err'); return false; }
        await createInstructor(name.value, sec.value, phone.value.trim());
        toast('Instructor added.');
      } else {
        const data = { phone: phone.value.trim() };
        if (admin) { data.name = name.value.trim() || i.name; data.sectionId = sec.value; }
        await db.update(`instructors/${i.id}`, data);
        await loadCore();
      }
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
  ].filter(Boolean));
}

// Deleting an account: the users doc, any invitation, and the section's senior slot if they held it.
export async function removeAccountOps(u) {
  const ops = [{ op: 'delete', path: `users/${u.id}` }, { op: 'delete', path: `invites/${u.email}` }];
  const led = u.email ? await db.list('sections', [['seniorEmail', '==', u.email]]) : [];
  for (const s of led) ops.push({ op: 'update', path: `sections/${s.id}`, data: { seniorEmail: '', seniorName: '' } });
  return ops;
}

// The roles an account holds. Each can be removed on its own when there are two or more.
function rolesOf(u) {
  const sec = (id) => sectionName(id);
  const r = [];
  if (u.role === 'admin') {
    r.push({ label: 'Administrator', upd: { role: u.sectionId ? 'senior' : u.staffTitle ? 'staff' : 'instructor', ...(u.sectionId ? { staffTitle: '' } : {}) } });
    if (u.sectionId) r.push({ label: `Senior of ${sec(u.sectionId)}`, upd: { sectionId: '' }, unlead: true });
    if (u.staffTitle) r.push({ label: u.staffTitle, upd: { staffTitle: '' } });
  } else if (u.role === 'senior') {
    r.push({ label: `Senior of ${sec(u.sectionId)}`, upd: { role: 'instructor' }, unlead: true });
  } else if (u.role === 'staff') {
    r.push({ label: u.staffTitle || 'Staff', upd: { role: 'instructor', staffTitle: '' } });
  } else {
    r.push({ label: 'Instructor', upd: {} });
  }
  if (u.instructorId && u.role !== 'instructor') {
    r.push({ label: `Teaches as ${instructor(u.instructorId)?.name || u.instructorId}`, upd: { instructorId: '' } });
  }
  return r;
}
const describe = (u) => (u.role === 'senior' ? `Senior of ${sectionName(u.sectionId)}` : roleLabel(u))
  + (u.instructorId && u.role !== 'instructor' ? ` · teaches as ${instructor(u.instructorId)?.name || u.instructorId}` : '');

// Delete (admins only, never yourself). An account with two or more roles first asks what to remove:
// one of the roles, or the whole account. Deleting the whole account always shows a warning.
export function deleteAccount(u) {
  if (u.id === S.user.uid) return;
  const roles = rolesOf(u);
  if (roles.length < 2) { warnDelete(u); return; }
  const after = (r) => ({ ...u, ...r.upd });
  modal('Delete what?', h('div', { class: 'stack' },
    h('p', null, h('b', null, u.name || u.email), ` has ${roles.length} roles: ${describe(u)}.`),
    h('p', { class: 'small muted' }, 'Remove one role and keep the account, or delete the whole account.'),
    h('div', { class: 'list' }, roles.map((r) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, r.label), h('div', { class: 'tiny muted' }, `Keeps: ${describe(after(r))}`)),
      h('button', { class: 'small danger', onclick: (e) => busy(e.target, async () => {
        if (!confirm(`Remove "${r.label}" from ${u.name || u.email}? They will be: ${describe(after(r))}.`)) return;
        const ops = [{ op: 'update', path: `users/${u.id}`, data: r.upd }, { op: 'delete', path: `invites/${u.email}` }];
        if (r.unlead) {
          const led = await db.list('sections', [['seniorEmail', '==', u.email]]);
          for (const x of led) ops.push({ op: 'update', path: `sections/${x.id}`, data: { seniorEmail: '', seniorName: '' } });
        }
        await db.batch(ops);
        await loadCore();
        document.querySelector('.modal-wrap')?.remove();
        toast(`${u.name || u.email} is now: ${describe(after(r))}.`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      }) }, `Remove ${r.label}`))))),
  [
    { label: 'Cancel' },
    { label: 'Delete whole account', class: 'danger', onClick: () => { warnDelete(u); } },
  ]);
}

async function warnDelete(u) {
  const led = u.email ? await db.list('sections', [['seniorEmail', '==', u.email]]) : [];
  modal('Delete account?', h('div', { class: 'stack' },
    h('div', { class: 'warnbox' },
      h('b', null, `⚠ ${u.name || u.email} (${u.email})`), h('br'), describe(u),
      u.role === 'admin' ? h('div', null, 'This is an administrator account.') : null),
    h('ul', { class: 'small' },
      h('li', null, 'They lose access to the app at once.'),
      led.length ? h('li', null, `${led.map((x) => x.name).join(', ')} will have no senior instructor.`) : null,
      h('li', null, 'Attendance, check-ins and reports they made are kept.'),
      h('li', null, 'To come back they need a new invitation. This cannot be undone.'))),
  [
    { label: 'Cancel' },
    { label: 'Delete account', class: 'danger', onClick: async () => {
      await db.batch(await removeAccountOps(u));
      await loadCore();
      toast(`${u.name || u.email} was deleted.`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
  ]);
}

export function editUser(u) {
  const self = u.id === S.user.uid;
  const role = roleSelect(u.role);
  if (self) role.disabled = true;
  const title = titleField(role, u.staffTitle || '');
  const sec = sectionSelect(u.sectionId || '');
  const ins = instructorSelect(u.instructorId || '');
  const name = h('input', { value: u.name || '' });
  modal(`Account: ${u.email}`, h('div', { class: 'stack' },
    h('label', null, 'Name', name), h('label', null, 'Role', role), title.label, sectionLabel(role, sec),
    h('label', null, 'Teaches as (name in the timetable)', ins)),
  [
    self ? null : { label: 'Delete account', class: 'danger', onClick: () => { deleteAccount(u); } },
    { label: 'Save', class: 'primary', onClick: async () => {
      if (role.value === 'admin' && u.role !== 'admin' && !(await adminRoom(u.email))) { toast(`There can be at most ${MAX_ADMINS} administrators.`, 'err'); return false; }
      const upd = { name: name.value.trim(), sectionId: sec.value, instructorId: await ins.resolve(sec.value), staffTitle: title.value() };
      if (!self) upd.role = role.value;
      const ops = [{ op: 'update', path: `users/${u.id}`, data: upd }];
      if (leadsSection(role.value, sec.value) && S.sections.find((x) => x.id === sec.value)?.seniorEmail !== u.email) {
        ops.push({ op: 'update', path: `sections/${sec.value}`, data: { seniorEmail: u.email, seniorName: upd.name || u.name || '' } });
      }
      await db.batch(ops);
      await loadCore();
      if (self) { Object.assign(S.me, upd); await loadCore(); }
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
  ].filter(Boolean));
}
