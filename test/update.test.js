'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'update.js'), 'utf8');
const OWN = 'aaaaaaaaaa';
const NEW = 'bbbbbbbbbb';
const MIN = 60 * 1000;
const json = (body, status = 200) => ({ status, json: async () => body });

/** Runs update.js as one page with a fake clock, DOM and network. `answer` is called for every request. */
function page(answer, build = OWN) {
  let now = 1e12, ids = 0;
  const timers = new Map();
  const listeners = {};
  const on = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  const element = () => {
    const parts = {};
    return {
      attrs: {}, handlers: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(type, fn) { this.handlers[type] = fn; },
      querySelector: (s) => (parts[s] = parts[s] || element()),
      remove() { p.banner = null; },
    };
  };
  const p = { banner: null, requests: [], reloads: 0 };
  const document = {
    visibilityState: 'visible',
    addEventListener: on,
    querySelector: () => (build ? { getAttribute: () => build } : null),
    createElement: element,
    body: { appendChild: (el) => { p.banner = el; } },
  };
  const timer = (every) => (fn, ms) => { timers.set(++ids, { fn, at: now + ms, every: every ? ms : 0 }); return ids; };
  const clear = (id) => timers.delete(id);
  vm.runInNewContext(src, {
    document, AbortController,
    window: { addEventListener: on },
    location: { reload: () => { p.reloads++; } },
    I18N: { add() {}, onChange() {}, t: (k) => k },
    Date: { now: () => now },
    setTimeout: timer(false), setInterval: timer(true), clearTimeout: clear, clearInterval: clear,
    fetch: async (url, opts) => { p.requests.push({ url, opts }); return answer(p.requests.length, opts); },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  p.fire = async (type, e = {}) => { (listeners[type] || []).forEach((fn) => fn(e)); await settle(); };
  p.show = async (state = 'visible') => { document.visibilityState = state; await p.fire('visibilitychange'); };
  p.wait = async (ms) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, t] = next;
      now = t.at;
      if (t.every) t.at += t.every; else timers.delete(id);
      t.fn();
      await settle();
    }
    now = end;
  };
  p.click = (which) => { const b = p.banner.querySelector(`[data-update="${which}"]`); b.handlers.click.call(b); return b; };
  return p;
}

test('update prompt: a different build shows the banner once and stops checking', async () => {
  const p = page(() => json({ build: NEW }));
  assert.equal(p.requests.length, 0);
  await p.show();
  assert.equal(p.requests[0].url, './api/version');
  assert.equal(p.requests[0].opts.cache, 'no-store');
  assert.equal(p.banner.id, 'update-banner');
  assert.equal(p.banner.attrs.role, 'status');
  assert.equal(p.reloads, 0);
  await p.wait(120 * MIN);
  await p.show();
  await p.fire('online');
  assert.equal(p.requests.length, 1);
  const b = p.click('reload');
  assert.equal(b.disabled, true);
  assert.equal(p.reloads, 1);
});

test('update prompt: the same build, errors and malformed answers show nothing', async () => {
  const answers = [
    () => json({ build: OWN }), () => json({ build: NEW }, 503), () => json({ build: NEW }, 203), () => json({}), () => json(null),
    () => json({ build: 'not-a-build' }), () => json({ build: 1234567890 }), () => { throw new Error('offline'); },
    () => ({ status: 200, json: async () => { throw new SyntaxError('html'); } }),
  ];
  const p = page((n) => answers[n - 1]());
  for (let i = 1; i <= answers.length; i++) {
    await p.show();
    assert.equal(p.requests.length, i);
    assert.equal(p.banner, null);
    await p.wait(MIN);
  }
});

test('update prompt: without the meta tag nothing is requested', async () => {
  const p = page(() => json({ build: NEW }), '');
  await p.show();
  await p.wait(60 * MIN);
  assert.equal(p.requests.length, 0);
});

test('update prompt: checks every 15 minutes, only while visible', async () => {
  const p = page(() => json({ build: OWN }));
  await p.wait(45 * MIN);
  assert.equal(p.requests.length, 3);
  await p.show('hidden');
  await p.wait(60 * MIN);
  await p.fire('online');
  assert.equal(p.requests.length, 3);
  await p.show();
  assert.equal(p.requests.length, 4);
  await p.wait(MIN);
  await p.fire('pageshow', { persisted: false });
  assert.equal(p.requests.length, 4);
  await p.fire('pageshow', { persisted: true });
  assert.equal(p.requests.length, 5);
});

test('update prompt: at most one request per 30 seconds; an early one is postponed, not lost', async () => {
  const p = page((n) => { if (n === 1) throw new Error('offline'); return json({ build: NEW }); });
  await p.show();
  await p.fire('online');
  await p.show();
  await p.wait(29 * 1000);
  assert.equal(p.requests.length, 1);
  await p.wait(1000);
  assert.equal(p.requests.length, 2);
  assert.ok(p.banner);
});

test('update prompt: one request at a time, and a hanging one is given up', async () => {
  const p = page((n, opts) => (n > 1 ? json({ build: NEW }) : new Promise((resolve, reject) => {
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  })));
  await p.show();
  await p.fire('online');
  await p.wait(14 * 1000);
  assert.equal(p.requests.length, 1);
  await p.wait(MIN);
  await p.show();
  assert.equal(p.requests.length, 2);
  assert.ok(p.banner);
});

test('update prompt: "Not now" hides the banner until the page is visible again 30 minutes later', async () => {
  const p = page(() => json({ build: NEW }));
  await p.show();
  p.click('later');
  assert.equal(p.banner, null);
  await p.wait(29 * MIN);
  await p.show();
  assert.equal(p.banner, null);
  await p.wait(2 * MIN);
  assert.equal(p.banner, null);
  await p.show();
  assert.ok(p.banner);
  assert.equal(p.requests.length, 1);
  assert.equal(p.reloads, 0);
});
