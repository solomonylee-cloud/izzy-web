// node --test tools/test-tutor-reset.cjs : runs tutor/reset-staging.js against a fake page, a fake Supabase client and timers that fire.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SRC = read('tutor/reset-staging.js');
const HTML = read('tutor/reset-staging.html');
const PW = 'a-long-new-password';
const LINK = '#token_hash=abc&type=recovery';
const tick = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};

// The fake sign-out behaves like the vendored library: a failed "global" or "local" sign-out still throws the session away, after which
// a further sign-out calls no server and answers without an error. A failed "others" keeps the session.
function page(t, hash, replies = {}, { framed = false, search = '' } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const els = {};
  const el = (id) => (els[id] ??= { id, value: '', textContent: '', hidden: id === 'resetForm' || id === 'againBtn', disabled: false, readOnly: false, addEventListener(type, f) { this[type] = f; } });
  const calls = [];
  let session = false;
  const next = (name, fallback) => {
    const r = replies[name]?.shift();
    return typeof r === 'function' ? r() : Promise.resolve(r ?? fallback);
  };
  const auth = {
    verifyOtp: async (a) => {
      calls.push(['verifyOtp', a]);
      const r = await next('verify', { error: null });
      if (!r.error) session = true;
      return r;
    },
    updateUser: (a) => (calls.push(['updateUser', a]), next('update', { error: null })),
    signOut: async ({ scope }) => {
      calls.push([`signOut:${scope}`, session]);
      if (!session) return { error: null };
      const r = await next('signOut', { error: null });
      if (scope !== 'others') session = false;
      return r;
    },
  };
  const window = {
    location: { hash, search, pathname: '/tutor/reset-staging' },
    history: { replaceState: (...a) => calls.push(['replaceState', a[2]]) },
    supabase: { createClient: (url, _key, o) => (calls.push(['createClient', url, o.auth.persistSession]), { auth }) },
  };
  window.self = window;
  window.top = framed ? {} : window;
  vm.runInNewContext(SRC, { window, document: { getElementById: el }, URLSearchParams, setTimeout: (f, ms) => setTimeout(f, ms) });
  const press = async (a = PW, b = a) => {
    el('pw1').value = a;
    el('pw2').value = b;
    el('resetForm').submit({ preventDefault() {} });
    await tick();
  };
  const wait = async (ms = 15000) => {
    t.mock.timers.tick(ms);
    await tick();
  };
  const again = async () => {
    el('againBtn').click();
    await tick();
  };
  const names = () => calls.map((c) => c[0]).filter((n) => n !== 'replaceState' && n !== 'createClient');
  return { el, calls, press, wait, again, names };
}
const held = () => {
  let release;
  const p = new Promise((r) => {
    release = r;
  });
  return { reply: () => p, release };
};

test('opening the link only clears the address bar: nothing is spent until a press', (t) => {
  const p = page(t, LINK);
  assert.deepEqual(p.calls, [['replaceState', '/tutor/reset-staging']]);
  assert.equal(p.el('resetForm').hidden, false);
});

test('the token is read from the fragment only, which never reaches the web server', (t) => {
  const p = page(t, '', {}, { search: '?token_hash=abc&type=recovery' });
  assert.equal(p.el('title').textContent, 'This link is incomplete');
});

test('no token or another type: says the link is incomplete, no form', async (t) => {
  for (const h of ['', '#type=recovery', '#token_hash=abc&type=signup']) {
    await t.test(h || '(empty)', (t2) => {
      const p = page(t2, h);
      assert.equal(p.el('title').textContent, 'This link is incomplete');
      assert.equal(p.el('resetForm').hidden, true);
    });
  }
});

test('inside a frame: no form, nothing to press', (t) => {
  const p = page(t, LINK, {}, { framed: true });
  assert.equal(p.el('resetForm').hidden, true);
  assert.equal(p.calls[0][0], 'replaceState');
});

test('a short or mismatched password calls nothing', async (t) => {
  const p = page(t, LINK);
  await p.press('short');
  assert.match(p.el('formErr').textContent, /at least 10/);
  await p.press(PW, `${PW}x`);
  assert.match(p.el('formErr').textContent, /different/);
  assert.deepEqual(p.names(), []);
});

test('a press verifies, changes the password and ends every session; the project is never taken from the link', async (t) => {
  const p = page(t, `${LINK}&project=evil&url=https://evil.example`);
  await p.press();
  assert.deepEqual(p.names(), ['verifyOtp', 'updateUser', 'signOut:others', 'signOut:global']);
  const made = p.calls.find((c) => c[0] === 'createClient');
  assert.match(made[1], /^https:\/\/[a-z]+\.supabase\.co$/);
  assert.equal(made[2], false);
  assert.equal(p.el('title').textContent, 'Password changed');
  assert.match(p.el('msg').textContent, /within the hour/);
});

test('a used or expired link says so, with the 10 minutes, and changes nothing', async (t) => {
  for (const error of [{ status: 403, code: 'otp_expired' }, { status: 401 }, { status: 403 }]) {
    await t.test(String(error.status), async (t2) => {
      const p = page(t2, LINK, { verify: [{ error }] });
      await p.press();
      assert.equal(p.el('title').textContent, 'Link no longer works');
      assert.match(p.el('msg').textContent, /10 minutes/);
      assert.ok(!p.names().includes('updateUser'));
    });
  }
});

test('a server that is down or busy did not spend the link: the form stays and a second press works', async (t) => {
  for (const status of [0, 429, 500, 503, 522]) {
    await t.test(String(status), async (t2) => {
      const p = page(t2, LINK, { verify: [{ error: { status } }] });
      await p.press();
      assert.equal(p.el('resetForm').hidden, false);
      assert.match(p.el('formErr').textContent, /not changed/);
      await p.press();
      assert.equal(p.el('title').textContent, 'Password changed');
    });
  }
});

test('a slow verify is waited for, not asked again', async (t) => {
  const v = held();
  const p = page(t, LINK, { verify: [v.reply] });
  await p.press();
  await p.wait();
  assert.match(p.el('formErr').textContent, /still waiting/);
  v.release({ error: null });
  await p.press();
  assert.equal(p.names().filter((n) => n === 'verifyOtp').length, 1);
  assert.equal(p.el('title').textContent, 'Password changed');
});

test('a slow save never says "not changed": the same request is waited for and the sessions still end', async (t) => {
  const u = held();
  const p = page(t, LINK, { update: [u.reply] });
  await p.press();
  await p.wait();
  assert.doesNotMatch(p.el('formErr').textContent, /not changed/);
  assert.equal(p.el('pw1').readOnly, true);
  u.release({ error: null });
  await p.press();
  assert.equal(p.names().filter((n) => n === 'updateUser').length, 1);
  assert.ok(p.names().includes('signOut:others'));
  assert.equal(p.el('title').textContent, 'Password changed');
});

test('"that is your current password" after an unanswered save means it was saved: sign out follows', async (t) => {
  const p = page(t, LINK, { update: [{ error: { status: 0 } }, { error: { status: 422, code: 'same_password' } }] });
  await p.press();
  await p.press();
  assert.equal(p.el('title').textContent, 'Password changed');
  assert.ok(p.names().includes('signOut:others'));
});

test('"that is your current password" on a first answer is just that', async (t) => {
  const p = page(t, LINK, { update: [{ error: { status: 422, code: 'same_password' } }] });
  await p.press();
  assert.match(p.el('formErr').textContent, /current password/);
  assert.ok(!p.names().includes('signOut:others'));
});

test('a failed sign-out is said, and "Try again" repeats only the sign-out, for real', async (t) => {
  const p = page(t, LINK, { signOut: [{ error: { status: 500 } }, { error: { status: 500 } }] });
  await p.press();
  assert.match(p.el('msg').textContent, /could not sign out/i);
  assert.equal(p.el('againBtn').hidden, false);
  await p.again();
  assert.match(p.el('msg').textContent, /could not sign out/i);
  await p.again();
  assert.match(p.el('msg').textContent, /within the hour/);
  assert.equal(p.el('againBtn').hidden, true);
  assert.equal(p.names().filter((n) => n === 'updateUser').length, 1);
  assert.ok(p.calls.filter((c) => c[0].startsWith('signOut')).every((c) => c[1] === true));
});

// R2-02: the two states that could otherwise repeat for ever say how to get out.
const NEW_LINK = /ask for a new link in Izzy Tutor/;

test('a second refusal says to ask for a new link', async (t) => {
  const p = page(t, LINK, { verify: [{ error: { status: 422 } }, { error: { status: 422 } }] });
  await p.press();
  assert.doesNotMatch(p.el('formErr').textContent, NEW_LINK);
  await p.press();
  assert.match(p.el('formErr').textContent, NEW_LINK);
});

test('a save that never answers says to ask for a new link from the second wait', async (t) => {
  const p = page(t, LINK, { update: [held().reply] });
  await p.press();
  await p.wait();
  assert.doesNotMatch(p.el('formErr').textContent, NEW_LINK);
  await p.press();
  await p.wait();
  assert.match(p.el('formErr').textContent, NEW_LINK);
});

test('a link with its end cut off says what to do', (t) => {
  const p = page(t, '');
  assert.match(p.el('msg').textContent, /copy the whole link into your browser, or open the email in another mail app/);
});

test('the page: our script first, no referrer, a locked policy, nothing from another host, the library pinned, marked as a test page', () => {
  assert.ok(HTML.indexOf('reset-staging.js') < HTML.indexOf('supabase-js@'));
  assert.match(HTML, /name="referrer" content="no-referrer"/);
  assert.match(HTML, /content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src https:\/\/[a-z]+\.supabase\.co; base-uri 'none'; form-action 'none'"/);
  assert.match(HTML, /Test page/);
  assert.doesNotMatch(HTML, /src="https?:|href="https?:|@import/);
  const sri = /integrity="sha384-([^"]+)"/.exec(HTML)[1];
  const lib = fs.readFileSync(path.join(__dirname, '../vendor/supabase-js@2.110.7.umd.js'));
  assert.equal(require('node:crypto').createHash('sha384').update(lib).digest('base64'), sri);
});
