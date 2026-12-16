// Izzy Tutor password reset (STAGING project). The email links here with ?token_hash=…&type=recovery.
// The project is written into this file and never read from the address: a page that took it from the link would send a new password to whoever wrote the link.
(function () {
  'use strict';
  var PROJECT = { url: 'https://mwvblolbewvjxnfhunbm.supabase.co', key: 'sb_publishable_jx8SkVpyhyiLtM8Cot-x2w_6juzO82x' };
  var MIN_LENGTH = 10;
  var WAIT_MS = 15000;

  // The token is in the FRAGMENT, which a browser never sends to the web server. This script runs before the library is fetched: the first
  // thing it does is take the token out of the address bar and the history.
  var fragment = window.location.hash;
  window.history.replaceState(null, '', window.location.pathname);
  var params = new URLSearchParams(fragment.slice(1));
  var tokenHash = params.get('token_hash');
  var type = params.get('type');

  var $ = function (id) { return document.getElementById(id); };
  var say = function (title, message) { $('title').textContent = title; $('msg').textContent = message; };
  var fail = function (message) { $('formErr').textContent = message; };
  var EXPIRED = 'This reset link has expired (it works for 10 minutes) or was already used. Ask for a new one in Izzy Tutor: Grown-ups, then Forgot password?';
  var NOT_CHANGED = 'Your password was not changed. Check the connection and press Save password again.';
  var WAITING = 'We are still waiting for an answer. Press Save password again to check.';
  var ASK_NEW = ' If this keeps happening, ask for a new link in Izzy Tutor: Grown-ups, then Forgot password?';
  var DONE = 'Sign in on the iPad with your new password. Other devices will be signed out within the hour.';
  var NOT_SIGNED_OUT = 'Sign in on the iPad with your new password. We could not sign out your other devices. Press Try again.';

  if (window.top !== window.self) {
    say('Open this page by itself', 'Open the link from the reset email in your browser.');
    return;
  }
  if (!tokenHash || type !== 'recovery') {
    say('This link is incomplete', 'Open the newest reset email and tap its button. If you see this again, copy the whole link into your browser, or open the email in another mail app.');
    return;
  }

  var client = null;
  var verified = false;
  var unsure = false; // a save that got no real answer may have landed
  var saving = false;
  var pending = { verify: null, update: null };
  $('resetForm').hidden = false;

  // The first time, try again; from the second time, also say how to start over (R2-02).
  var seen = {};
  function failAgain(line) {
    seen[line] = (seen[line] || 0) + 1;
    return fail(seen[line] > 1 ? line + ASK_NEW : line);
  }

  function bounded(promise) {
    return Promise.race([promise, new Promise(function (_resolve, reject) { setTimeout(function () { reject(new Error('timeout')); }, WAIT_MS); })]);
  }
  // A request that outlives the wait is kept: the next press waits for THAT one, never starts a second.
  async function held(slot, start) {
    if (!pending[slot]) pending[slot] = start();
    try {
      var result = await bounded(pending[slot]);
      pending[slot] = null;
      return result;
    } catch (e) {
      if (e.message !== 'timeout') pending[slot] = null;
      throw e;
    }
  }
  function stop(title, message) {
    $('resetForm').hidden = true;
    say(title, message);
  }
  function lockFields(on) {
    $('pw1').readOnly = on;
    $('pw2').readOnly = on;
  }

  // "others" first: a failed one keeps this page's session, so it can be tried again (the library drops the session when a "global" one fails).
  async function signOutEverywhere() {
    var done = false;
    try {
      done = !(await bounded(client.auth.signOut({ scope: 'others' }))).error;
    } catch (e) {
      done = false;
    }
    if (done) bounded(client.auth.signOut({ scope: 'global' })).catch(function () {});
    $('againBtn').hidden = done;
    say('Password changed', done ? DONE : NOT_SIGNED_OUT);
  }

  async function save() {
    var first = $('pw1').value;
    var second = $('pw2').value;
    if (first.length < MIN_LENGTH) return fail('Use at least ' + MIN_LENGTH + ' characters.');
    if (first !== second) return fail('The two passwords are different.');
    if (client === null) client = window.supabase.createClient(PROJECT.url, PROJECT.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    // Only a press spends the token: a mail scanner that opens the link changes nothing.
    if (!verified) {
      var v = await held('verify', function () { return client.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash }); });
      if (v.error) {
        // Only an answer about the LINK ends the page. Anything else (no network, 429, 5xx) did not spend it.
        var gone = v.error.code === 'otp_expired' || v.error.code === 'otp_disabled' || v.error.status === 401 || v.error.status === 403;
        return gone ? stop('Link no longer works', EXPIRED) : failAgain(NOT_CHANGED);
      }
      verified = true;
    }
    lockFields(true);
    var u = await held('update', function () { return client.auth.updateUser({ password: first }); });
    lockFields(false);
    if (u.error && !(unsure && u.error.code === 'same_password')) {
      if (u.error.code === 'same_password') return fail('That is your current password. Sign in with it, or choose a different one.');
      if (u.error.code === 'weak_password') return fail('Choose a longer or less common password.');
      if (!u.error.status || u.error.status >= 500) {
        unsure = true;
        return failAgain(WAITING);
      }
      return failAgain(NOT_CHANGED);
    }
    $('pw1').value = '';
    $('pw2').value = '';
    $('resetForm').hidden = true;
    await signOutEverywhere();
  }

  $('resetForm').addEventListener('submit', function (event) {
    event.preventDefault();
    if (saving) return;
    saving = true;
    fail('');
    $('saveBtn').disabled = true;
    save()
      .catch(function (e) {
        if (e && e.message === 'timeout') {
          if (pending.update) unsure = true;
          return failAgain(WAITING);
        }
        lockFields(false);
        failAgain(NOT_CHANGED);
      })
      .then(function () { saving = false; $('saveBtn').disabled = false; });
  });

  $('againBtn').addEventListener('click', function () {
    $('againBtn').hidden = true;
    signOutEverywhere();
  });
})();
