// Izzy Tutor password reset (STAGING project). The email links here with ?token_hash=…&type=recovery.
// The project is written into this file and never read from the address: a page that took it from the link would send a new password to whoever wrote the link.
(function () {
  'use strict';
  var PROJECT = { url: 'https://mwvblolbewvjxnfhunbm.supabase.co', key: 'sb_publishable_jx8SkVpyhyiLtM8Cot-x2w_6juzO82x' };
  var MIN_LENGTH = 10;
  var WAIT_MS = 15000;

  var params = new URLSearchParams(window.location.search);
  var tokenHash = params.get('token_hash');
  var type = params.get('type');
  // Before anything else runs: the one-use token leaves the address bar and the history.
  window.history.replaceState(null, '', window.location.pathname);

  var $ = function (id) { return document.getElementById(id); };
  var say = function (title, message) { $('title').textContent = title; $('msg').textContent = message; };
  var fail = function (message) { $('formErr').textContent = message; };
  var EXPIRED = 'This reset link has expired or was already used. Ask for a new one in Izzy Tutor: Grown-ups, then Forgot password?';
  var NOT_CHANGED = 'Your password was not changed. Check the connection and press Save password again.';

  if (!tokenHash || type !== 'recovery') {
    say('This link is incomplete', 'Open the newest reset email and tap its button.');
    return;
  }

  var client = null;
  var verified = false;
  var saving = false;
  $('resetForm').hidden = false;

  function bounded(promise) {
    return Promise.race([promise, new Promise(function (_resolve, reject) { setTimeout(function () { reject(new Error('timeout')); }, WAIT_MS); })]);
  }
  function stop(title, message) {
    $('resetForm').hidden = true;
    say(title, message);
  }

  async function save() {
    var first = $('pw1').value;
    var second = $('pw2').value;
    if (first.length < MIN_LENGTH) return fail('Use at least ' + MIN_LENGTH + ' characters.');
    if (first !== second) return fail('The two passwords are different.');
    if (client === null) client = window.supabase.createClient(PROJECT.url, PROJECT.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    // Only a press spends the token: a mail scanner that opens the link changes nothing.
    if (!verified) {
      var v = await bounded(client.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash }));
      if (v.error) {
        if (!v.error.status) return fail(NOT_CHANGED);
        return stop('Link no longer works', EXPIRED);
      }
      verified = true;
    }
    var u = await bounded(client.auth.updateUser({ password: first }));
    if (u.error) {
      if (u.error.code === 'same_password') return fail('That is your current password. Sign in with it, or choose a different one.');
      if (u.error.code === 'weak_password') return fail('Choose a longer or less common password.');
      return fail(NOT_CHANGED);
    }
    $('pw1').value = '';
    $('pw2').value = '';
    var others = false;
    try {
      others = !(await bounded(client.auth.signOut({ scope: 'global' }))).error;
    } catch (e) {
      others = false;
    }
    stop('Password changed', others
      ? 'Sign in on the iPad with your new password. Every device that was signed in has been signed out.'
      : 'Sign in on the iPad with your new password. We could not sign out other devices; ask for one more reset link to try again.');
  }

  $('resetForm').addEventListener('submit', function (event) {
    event.preventDefault();
    if (saving) return;
    saving = true;
    fail('');
    $('saveBtn').disabled = true;
    save()
      .catch(function () { fail(NOT_CHANGED); })
      .then(function () { saving = false; $('saveBtn').disabled = false; });
  });
})();
