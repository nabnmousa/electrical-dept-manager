import * as db from '../db.js';
import { h, mount, toast, busy, errMsg } from '../util.js';
import { APP_NAME } from '../config.js';

export function renderAuth(root, mode = 'in', prefill = '') {
  if (mode === 'in' && !prefill) {
    const m = location.hash.match(/^#\/join\/(.+)$/);
    if (m) { mode = 'up'; prefill = decodeURIComponent(m[1]); }
  }
  const email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'email', required: true, value: prefill || null });
  const pw = h('input', { type: 'password', placeholder: 'Password (at least 6 characters)', autocomplete: mode === 'up' ? 'new-password' : 'current-password', required: true });
  const name = h('input', { type: 'text', placeholder: 'Full name', autocomplete: 'name', required: true });
  const btn = h('button', { class: 'primary wide', type: 'submit' }, mode === 'up' ? 'Create account' : 'Sign in');

  const form = h('form', {
    class: 'stack',
    onsubmit: (e) => {
      e.preventDefault();
      busy(btn, async () => {
        if (mode === 'up') await db.signUp(email.value, pw.value, name.value.trim());
        else await db.signIn(email.value, pw.value);
      });
    },
  }, mode === 'up' ? name : null, email, pw, btn);

  mount(root, h('div', { class: 'auth' },
    h('div', { class: 'card auth-card' },
      h('h1', null, APP_NAME),
      h('p', { class: 'muted' }, mode === 'up'
        ? (prefill ? 'Welcome! Choose a password to create your account. Already created it? Use "I already have an account".' : 'Create your account with the email your senior instructor invited.')
        : 'Sign in to continue.'),
      form,
      h('div', { class: 'row between small' },
        mode === 'up'
          ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); history.replaceState(null, '', location.pathname); renderAuth(root, 'in', email.value); } }, 'I already have an account')
          : h('a', { href: '#', onclick: (e) => { e.preventDefault(); renderAuth(root, 'up'); } }, 'First time? Create account'),
        mode === 'in' ? h('a', {
          href: '#',
          onclick: async (e) => {
            e.preventDefault();
            if (!email.value) { toast('Type your email first.', 'err'); return; }
            try { await db.resetPassword(email.value); toast('Password reset email sent.'); } catch (er) { toast(errMsg(er), 'err'); }
          },
        }, 'Forgot password?') : null))));
}

export async function renderOnboarding(root, user, done) {
  const out = () => h('button', { onclick: () => db.signOut() }, 'Sign out');
  const card = (...c) => mount(root, h('div', { class: 'auth' }, h('div', { class: 'card auth-card' }, h('h1', null, APP_NAME), ...c)));

  const boot = await db.get('meta/bootstrap');
  if (!boot) {
    const b = h('button', { class: 'primary wide' }, 'Become administrator');
    b.addEventListener('click', () => busy(b, async () => {
      await db.batch([
        { op: 'set', path: `users/${user.uid}`, data: { email: user.email, name: user.name || user.email, role: 'admin', sectionId: '', instructorId: '', phone: '', createdAt: db.now() } },
        { op: 'set', path: 'meta/bootstrap', data: { adminUid: user.uid, at: db.now() } },
      ]);
      toast('You are the administrator.');
      done();
    }));
    card(h('p', null, 'Welcome! No one has set up this system yet.'),
      h('p', null, 'The first account becomes the ', h('b', null, 'administrator'), ' of the whole centre. Continue only if that is you.'),
      b, h('p'), out());
    return;
  }

  const invite = await db.get(`invites/${user.email}`);
  if (!invite) {
    card(h('p', null, 'Your account ', h('b', null, user.email), ' has no invitation yet.'),
      h('p', { class: 'muted' }, 'Ask your senior instructor or the administrator to invite this exact email, then press Try again.'),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => done() }, 'Try again'), out()));
    return;
  }

  if (!user.emailVerified) {
    const cont = h('button', { class: 'primary' }, 'I opened the link – continue');
    cont.addEventListener('click', () => busy(cont, async () => {
      const u = await db.reloadUser();
      if (!u?.emailVerified) { toast('Email not verified yet. Check your inbox (and spam folder).', 'err'); return; }
      user.emailVerified = true;
      await renderOnboarding(root, user, done);
    }));
    card(h('p', null, 'You are invited as ', h('b', null, invite.role === 'senior' ? 'senior instructor' : invite.role === 'staff' ? (invite.staffTitle || 'staff').toLowerCase() : invite.role), '.'),
      h('p', null, 'We sent a verification link to ', h('b', null, user.email), '. Open it, then come back here.'),
      h('div', { class: 'stack' }, cont,
        h('button', { onclick: async () => { try { await db.resendVerification(); toast('Sent again.'); } catch (e) { toast(errMsg(e), 'err'); } } }, 'Send the link again'),
        out()));
    return;
  }

  await db.set(`users/${user.uid}`, {
    email: user.email,
    name: invite.name || user.name || user.email,
    role: invite.role,
    sectionId: invite.sectionId || '',
    instructorId: invite.instructorId || '',
    staffTitle: invite.staffTitle || '',
    phone: invite.phone || '',
    createdAt: db.now(),
  });
  done();
}
