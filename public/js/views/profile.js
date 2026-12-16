import * as db from '../db.js';
import { h, mount, busy, toast } from '../util.js';
import { S, sectionName, instructor, loadCore, roleLabel } from '../state.js';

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
    h('p', { class: 'small muted' }, 'Tip: on your phone, open the browser menu and choose "Add to Home screen" to install the app.'));
}
