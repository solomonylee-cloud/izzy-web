// node --test tools/test-tutor-reset.cjs : runs tutor/reset-staging.js against a fake page and a fake Supabase client.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SRC = read('tutor/reset-staging.js');
const HTML = read('tutor/reset-staging.html');
const PW = 'a-long-new-password';

function page(search, replies = {}) {
  const els = {};
  const el = (id) => (els[id] ??= { id, value: '', textContent: '', hidden: id === 'resetForm', disabled: false, addEventListener(_t, f) { this.submit = f; } });
  const calls = [];
  const auth = {
    verifyOtp: async (a) => (calls.push(['verifyOtp', a]), replies.verify ?? { error: null }),
    updateUser: async (a) => (calls.push(['updateUser', a]), replies.update?.shift() ?? { error: null }),
    signOut: async (a) => (calls.push(['signOut', a]), replies.signOut ?? { error: null }),
  };
  const window = {
    location: { search, pathname: '/tutor/reset-staging' },
    history: { replaceState: (...a) => calls.push(['replaceState', a[2]]) },
    supabase: { createClient: (url, _key, o) => (calls.push(['createClient', url, o.auth.persistSession]), { auth }) },
  };
  vm.runInNewContext(SRC, { window, document: { getElementById: el }, URLSearchParams, setTimeout: () => 0 });
  const press = async (a = PW, b = a) => {
    el('pw1').value = a;
    el('pw2').value = b;
    el('resetForm').submit({ preventDefault() {} });
    await new Promise((r) => setImmediate(r));
  };
  return { el, calls, press, names: () => calls.map((c) => c[0]) };
}
const LINK = '?token_hash=abc&type=recovery';

test('opening the link only clears the address bar: nothing is spent until a press', () => {
  const p = page(LINK);
  assert.deepEqual(p.names(), ['replaceState']);
  assert.equal(p.calls[0][1], '/tutor/reset-staging');
  assert.equal(p.el('resetForm').hidden, false);
});

test('no token or another type: says the link is incomplete, no form', () => {
  for (const q of ['', '?type=recovery', '?token_hash=abc&type=signup']) {
    const p = page(q);
    assert.equal(p.el('title').textContent, 'This link is incomplete');
    assert.equal(p.el('resetForm').hidden, true);
  }
});

test('a short or mismatched password calls nothing', async () => {
  const p = page(LINK);
  await p.press('short');
  assert.match(p.el('formErr').textContent, /at least 10/);
  await p.press(PW, `${PW}x`);
  assert.match(p.el('formErr').textContent, /different/);
  assert.deepEqual(p.names(), ['replaceState']);
});

test('a press verifies, changes the password and signs out every session, keeping none here', async () => {
  const p = page('?token_hash=abc&type=recovery&project=evil&url=https://evil.example');
  await p.press();
  assert.deepEqual(p.names(), ['replaceState', 'createClient', 'verifyOtp', 'updateUser', 'signOut']);
  assert.match(p.calls[1][1], /^https:\/\/[a-z]+\.supabase\.co$/);
  assert.equal(p.calls[1][2], false);
  assert.equal(p.calls[4][1].scope, 'global');
  assert.equal(p.el('title').textContent, 'Password changed');
});

test('a used or expired link says so and changes nothing', async () => {
  const p = page(LINK, { verify: { error: { status: 403, code: 'otp_expired' } } });
  await p.press();
  assert.equal(p.el('title').textContent, 'Link no longer works');
  assert.ok(!p.names().includes('updateUser'));
});

test('a failed save keeps the form and does not spend a second verify', async () => {
  const p = page(LINK, { update: [{ error: { status: 0 } }] });
  await p.press();
  assert.match(p.el('formErr').textContent, /not changed/);
  await p.press();
  assert.equal(p.names().filter((n) => n === 'verifyOtp').length, 1);
  assert.equal(p.el('title').textContent, 'Password changed');
});

test('a failed sign-out of the other devices is said, not hidden', async () => {
  const p = page(LINK, { signOut: { error: { status: 500 } } });
  await p.press();
  assert.match(p.el('msg').textContent, /could not sign out other devices/);
});

test('the page: no referrer, nothing from another host, the library pinned by its hash', () => {
  assert.match(HTML, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(HTML, /src="https?:|href="https?:|@import/);
  const sri = /integrity="sha384-([^"]+)"/.exec(HTML)[1];
  const lib = fs.readFileSync(path.join(__dirname, '../vendor/supabase-js@2.110.7.umd.js'));
  assert.equal(require('node:crypto').createHash('sha384').update(lib).digest('base64'), sri);
});
