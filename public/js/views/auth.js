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

  // Verification emails often never arrive (spam filters, school mail policies), so an invited
  // person can also be admitted by an administrator (or their senior) from People.
  const admitted = invite.admittedUid === user.uid;
  if (!user.emailVerified && !admitted) {
    if (invite.pendingUid !== user.uid || !invite.waitAdmit) {
      await db.update(`invites/${user.email}`, { pendingUid: user.uid, pendingName: user.name || '', pendingAt: db.now(), waitAdmit: true }).catch((e) => console.warn(e));
    }
    const check = async () => {
      const u = await db.reloadUser();
      if (u?.emailVerified) { user.emailVerified = true; return true; }
      const inv = await db.get(`invites/${user.email}`);
      return inv?.admittedUid === user.uid;
    };
    const cont = h('button', { class: 'primary' }, 'Continue');
    cont.addEventListener('click', () => busy(cont, async () => {
      if (!(await check())) { toast('Not yet. Open the verification link, or wait until you are admitted.', 'err'); return; }
      await renderOnboarding(root, user, done);
    }));
    card(h('p', null, 'You are invited as ', h('b', null, invite.role === 'senior' ? 'senior instructor' : invite.role === 'staff' ? (invite.staffTitle || 'staff').toLowerCase() : invite.role), '.'),
      h('p', null, 'To finish, do ', h('b', null, 'one'), ' of these:'),
      h('ol', null,
        h('li', null, 'Open the verification link we sent to ', h('b', null, user.email), ' (check Spam too).'),
        h('li', null, 'Or ask the person who invited you to ', h('b', null, 'admit'), ' you. Your request is already on their People page.')),
      h('p', { class: 'small muted' }, 'Then press Continue. This page also checks by itself every 20 seconds.'),
      h('div', { class: 'stack' }, cont,
        h('button', { onclick: async () => { try { await db.resendVerification(); toast('Sent again.'); } catch (e) { toast(errMsg(e), 'err'); } } }, 'Send the link again'),
        out()));
    // Check now and then, so an admitted person gets in without pressing anything.
    const timer = setInterval(async () => {
      if (!root.contains(cont)) { clearInterval(timer); return; }
      try { if (await check()) { clearInterval(timer); await renderOnboarding(root, user, done); } } catch {}
    }, 20000);
    return;
  }

  const ops = [{ op: 'set', path: `users/${user.uid}`, data: {
    email: user.email,
    name: invite.name || user.name || user.email,
    role: invite.role,
    sectionId: invite.sectionId || '',
    instructorId: invite.instructorId || '',
    staffTitle: invite.staffTitle || '',
    phone: invite.phone || '',
    createdAt: db.now(),
  } }];
  // Clear the request to be admitted, so it no longer shows on People.
  if (invite.waitAdmit) ops.push({ op: 'update', path: `invites/${user.email}`, data: { pendingUid: user.uid, waitAdmit: false } });
  await db.batch(ops);
  done();
}
