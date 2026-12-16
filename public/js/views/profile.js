import * as db from '../db.js';
import { h, mount, busy, toast, modal } from '../util.js';
import { S, sectionName, instructor, loadCore, roleLabel, isAdmin } from '../state.js';
import { MAX_ADMINS } from '../config.js';
import { inviteForm, editUser, shareInvite, removeAccountOps } from './people.js';

export async function renderProfile(main) {
  const name = h('input', { value: S.me.name || '' });
  const phone = h('input', { type: 'tel', value: S.me.phone || instructor(S.me.instructorId)?.phone || '', placeholder: '03 123456' });
  const save = h('button', { class: 'primary' }, 'Save');
  save.addEventListener('click', () => busy(save, async () => {
    await db.update(`users/${S.user.uid}`, { name: name.value.trim(), phone: phone.value.trim() });
    if (S.me.instructorId) await db.update(`instructors/${S.me.instructorId}`, { phone: phone.value.trim() });
    S.me.name = name.value.trim(); S.me.phone = phone.value.trim();
    await loadCore();
    toast('Saved.');
  }));
  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'Profile')),
    h('div', { class: 'card stack narrow' },
      h('div', null, h('b', null, S.me.email)),
      h('div', { class: 'small' }, `Role: ${roleLabel()}`, S.me.sectionId ? ` · Section: ${sectionName(S.me.sectionId)}` : '',
        S.me.instructorId ? ` · Teaches as: ${instructor(S.me.instructorId)?.name || S.me.instructorId}` : ''),
      S.me.role === 'senior' && !S.me.instructorId ? h('p', { class: 'small muted' }, 'If you also teach some periods, ask the administrator to link your account to your name in the timetable (People → Accounts → Edit → Teaches as). Then "My sessions" appears for you.') : null,
      h('label', null, 'Name', name),
      h('label', null, 'Phone (shown as a WhatsApp button on the live board)', phone),
      save),
    h('div', { class: 'row' },
      h('button', { onclick: async () => { await db.resetPassword(S.user.email); toast('We emailed you a link to change your password.'); } }, 'Change password'),
      h('button', { class: 'danger', onclick: () => db.signOut() }, 'Sign out')),
    h('p', { class: 'small muted' }, 'Tip: on your phone, open the browser menu and choose "Add to Home screen" to install the app.'),
    isAdmin() ? await adminsCard() : null);
}

// Administrators (up to MAX_ADMINS). Each can also lead a section (senior) and/or hold a job title (e.g. Registrar).
async function adminsCard() {
  const [users, invites] = await Promise.all([db.list('users'), db.list('invites')]);
  const admins = users.filter((u) => u.role === 'admin').sort((a, b) => (a.id === S.user.uid ? -1 : b.id === S.user.uid ? 1 : String(a.name).localeCompare(String(b.name))));
  const waiting = invites.filter((i) => i.role === 'admin' && !users.some((u) => u.email === i.id));
  const n = admins.length + waiting.length;
  return h('div', null,
    h('div', { class: 'row between' }, h('h3', null, `Administrators (${n} of ${MAX_ADMINS})`),
      n < MAX_ADMINS ? h('button', { class: 'primary', onclick: () => inviteForm({ role: 'admin', sectionId: '' }) }, '+ Add administrator') : null),
    h('p', { class: 'small muted' }, 'An administrator can also play a second role: senior instructor of a section and/or a job title such as Registrar or Principal. Tap Edit to set it.'),
    h('div', { class: 'list' },
      admins.map((u) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', null, u.name || u.email), u.id === S.user.uid ? h('span', { class: 'small muted' }, ' (you)') : null,
          h('div', { class: 'small' }, roleLabel(u)), h('div', { class: 'tiny muted' }, u.email)),
        h('button', { class: 'small', onclick: () => editUser(u) }, u.id === S.user.uid ? 'My second role' : 'Edit'),
        u.id === S.user.uid ? null : h('button', { class: 'small danger', onclick: () => removeAdmin(u) }, 'Delete'))),
      waiting.map((v) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', null, v.name || v.id), h('div', { class: 'small' }, roleLabel(v)), h('div', { class: 'tiny muted' }, v.id)),
        h('span', { class: 'badge warn' }, 'Invited'),
        h('button', { class: 'small', onclick: () => shareInvite(v) }, 'Send invitation message'),
        h('button', { class: 'small danger', onclick: async (e) => {
          if (!confirm(`Cancel the administrator invitation for ${v.id}?`)) return;
          await busy(e.target, () => db.remove(`invites/${v.id}`));
          toast('Invitation cancelled.');
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } }, 'Cancel')))));
}

// The role an administrator keeps when only the admin role is taken away.
function fallbackRole(u) {
  if (u.sectionId) return 'senior';
  if (u.staffTitle) return 'staff';
  return 'instructor';
}

// Delete another administrator: either keep their account with a lower role, or remove their access entirely.
function removeAdmin(u) {
  const keep = fallbackRole(u);
  const keepLabel = keep === 'senior' ? `senior of ${sectionName(u.sectionId)}` : keep === 'staff' ? `staff (${u.staffTitle})` : 'instructor';
  const done = (msg) => { toast(msg); window.dispatchEvent(new HashChangeEvent('hashchange')); };
  modal(`Delete administrator`, h('div', { class: 'stack' },
    h('p', null, h('b', null, u.name || u.email), ' will no longer be an administrator.'),
    h('p', { class: 'small muted' }, `"Keep as ${keepLabel}" keeps the account with that role. "Remove access" deletes the account; they can only come back with a new invitation.`)),
  [
    { label: `Keep as ${keepLabel}`, onClick: async () => {
      const upd = { role: keep };
      if (keep !== 'staff') upd.staffTitle = '';
      await db.batch([{ op: 'update', path: `users/${u.id}`, data: upd }, { op: 'delete', path: `invites/${u.email}` }]);
      done(`${u.name || u.email} is now ${keepLabel}.`);
    } },
    { label: 'Remove access', class: 'danger', onClick: async () => {
      if (!confirm(`Remove ${u.email}'s access completely?`)) return false;
      await db.batch(await removeAccountOps(u));
      await loadCore();
      done(`${u.name || u.email} was removed.`);
    } },
  ]);
}
