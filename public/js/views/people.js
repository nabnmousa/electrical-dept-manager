import * as db from '../db.js';
import { h, mount, busy, toast, modal, waLink, byName } from '../util.js';
import { S, isAdmin, sectionName, instructor, loadCore } from '../state.js';

export async function renderPeople(main) {
  const [invites, users] = await Promise.all([db.list('invites'), db.list('users')]);
  const usersByEmail = Object.fromEntries(users.map((u) => [u.email, u]));
  const admin = isAdmin();
  const mySec = S.me.sectionId;
  const visibleInvites = invites.filter((i) => admin || i.sectionId === mySec || i.createdBy === S.user.uid).sort((a, b) => a.id.localeCompare(b.id));
  const visibleUsers = users.filter((u) => admin || u.sectionId === mySec).sort(byName);
  const insts = S.instructors.filter((i) => admin || i.sectionId === mySec || i.timetableSectionId === mySec || teachesInSection(i.id, mySec));

  mount(main,
    h('div', { class: 'page-head' }, h('h2', null, 'People'),
      h('button', { class: 'primary', onclick: () => inviteForm(null) }, '+ Invite someone')),
    h('p', { class: 'small muted' }, 'To give someone access: invite their email here. They open the app, choose "First time? Create account" with the same email, and confirm the link they receive by email.'),

    h('h3', null, 'Instructors (timetable names)'),
    h('p', { class: 'small muted' }, 'Add phone numbers so everyone can message instructors on WhatsApp from the live board.'),
    h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Section'), h('th', null, 'Phone'), h('th', null, 'Account'), h('th'))),
      h('tbody', null, insts.map((i) => {
        const joinedUser = users.find((u) => u.instructorId === i.id);
        const inv = invites.find((v) => v.instructorId === i.id);
        const acct = joinedUser || inv;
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
          h('div', { class: 'small' }, roleName(v.role), v.sectionId ? ` · ${sectionName(v.sectionId)}` : '', v.instructorId ? ` · timetable: ${instructor(v.instructorId)?.name || v.instructorId}` : '')),
        h('span', { class: `badge ${joined ? 'ok' : 'warn'}` }, joined ? 'Joined' : 'Waiting'),
        (admin || v.role === 'instructor') ? h('button', { class: 'small ghost', onclick: async () => {
          if (!confirm(`Delete the invitation for ${v.id}?`)) return;
          await db.remove(`invites/${v.id}`); window.dispatchEvent(new HashChangeEvent('hashchange'));
        } }, 'Delete') : null);
    })) : h('p', { class: 'muted' }, 'No invitations yet.'),

    h('h3', null, 'Accounts'),
    h('div', { class: 'list' }, visibleUsers.map((u) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, u.name), ' ', h('span', { class: 'small muted' }, u.email),
        h('div', { class: 'small' }, roleName(u.role), u.sectionId ? ` · ${sectionName(u.sectionId)}` : '', u.instructorId ? ` · timetable: ${instructor(u.instructorId)?.name || u.instructorId}` : '')),
      admin && u.id !== S.user.uid ? h('button', { class: 'small', onclick: () => editUser(u) }, 'Edit') : null))));
}

function teachesInSection(instructorId, sectionId) {
  return S.courses.some((c) => c.sectionId === sectionId && (c.instructorIds || []).includes(instructorId));
}

const roleName = (r) => ({ admin: 'Administrator', senior: 'Senior instructor', instructor: 'Instructor' }[r] || r);

function roleSelect(value) {
  const roles = isAdmin() ? ['instructor', 'senior', 'admin'] : ['instructor'];
  return h('select', null, roles.map((r) => h('option', { value: r, selected: r === value }, roleName(r))));
}
function sectionSelect(value) {
  return h('select', { disabled: !isAdmin() }, h('option', { value: '' }, '— none —'),
    S.sections.map((s) => h('option', { value: s.id, selected: s.id === value }, s.name)));
}
function instructorSelect(value) {
  return h('select', null, h('option', { value: '' }, '— not linked —'),
    S.instructors.map((i) => h('option', { value: i.id, selected: i.id === value }, i.name)));
}

export function inviteForm(pre) {
  const email = h('input', { type: 'email', placeholder: 'name@example.com' });
  const name = h('input', { value: pre?.name || '' });
  const role = roleSelect(pre?.role || 'instructor');
  const sec = sectionSelect(pre?.sectionId ?? (S.me.sectionId || ''));
  const ins = instructorSelect(pre?.instructorId || '');
  const phone = h('input', { type: 'tel', value: pre?.phone || '', placeholder: '03 123456' });
  modal('Invite someone', h('div', { class: 'stack' },
    h('label', null, 'Email', email), h('label', null, 'Full name', name), h('label', null, 'Role', role),
    h('label', null, 'Section', sec),
    h('label', null, 'Name in the timetable', ins, h('span', { class: 'small muted' }, 'Links the account to their sessions, so they can start sessions and take attendance.')),
    h('label', null, 'Phone (WhatsApp)', phone)),
  [{ label: 'Send invitation', class: 'primary', onClick: async () => {
    const e = email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { toast('Enter a valid email.', 'err'); return false; }
    if (role.value === 'senior' && !sec.value) { toast('Choose the section this senior instructor manages.', 'err'); return false; }
    const data = { email: e, name: name.value.trim(), role: role.value, sectionId: sec.value, instructorId: ins.value, phone: phone.value.trim(), createdBy: S.user.uid, createdAt: db.now() };
    const ops = [{ op: 'set', path: `invites/${e}`, data }];
    if (ins.value && phone.value.trim()) ops.push({ op: 'update', path: `instructors/${ins.value}`, data: { phone: phone.value.trim() } });
    if (role.value === 'senior' && isAdmin()) ops.push({ op: 'update', path: `sections/${sec.value}`, data: { seniorEmail: e, seniorName: data.name } });
    await db.batch(ops);
    await loadCore();
    toast(`Invited ${e}. Tell them to open the app and create an account with this email.`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } }]);
}

function editInstructor(i) {
  const phone = h('input', { type: 'tel', value: i.phone || '' });
  const name = h('input', { value: i.name, disabled: !isAdmin() });
  const sec = sectionSelect(i.sectionId || '');
  modal(`Instructor: ${i.name}`, h('div', { class: 'stack' },
    h('label', null, 'Name (as in timetable)', name),
    h('label', null, 'Section', sec),
    h('label', null, 'Phone (WhatsApp)', phone, h('span', { class: 'small muted' }, 'Local numbers like 03 123456 are fine.'))),
  [{ label: 'Save', class: 'primary', onClick: async () => {
    const data = { phone: phone.value.trim() };
    if (isAdmin()) { data.name = name.value.trim() || i.name; data.sectionId = sec.value; }
    await db.update(`instructors/${i.id}`, data);
    await loadCore();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } }]);
}

function editUser(u) {
  const role = roleSelect(u.role);
  const sec = sectionSelect(u.sectionId || '');
  const ins = instructorSelect(u.instructorId || '');
  const name = h('input', { value: u.name || '' });
  modal(`Account: ${u.email}`, h('div', { class: 'stack' },
    h('label', null, 'Name', name), h('label', null, 'Role', role), h('label', null, 'Section', sec), h('label', null, 'Name in the timetable', ins)),
  [
    { label: 'Remove access', class: 'danger', onClick: async () => {
      if (!confirm(`Remove ${u.email}'s access? They can no longer use the app until invited again.`)) return false;
      await db.batch([{ op: 'delete', path: `users/${u.id}` }, { op: 'delete', path: `invites/${u.email}` }]);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
    { label: 'Save', class: 'primary', onClick: async () => {
      await db.update(`users/${u.id}`, { name: name.value.trim(), role: role.value, sectionId: sec.value, instructorId: ins.value });
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } },
  ]);
}
