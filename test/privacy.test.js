'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

/** Runs privacy.js as one browser tab on top of the given storage. */
function tab(store) {
  const listeners = { storage: [], pageshow: [] };
  const window = { addEventListener: (type, fn) => listeners[type].push(fn) };
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
  };
  vm.runInNewContext(pub('privacy.js'), { window, localStorage, setTimeout });
  const fire = (type, e) => listeners[type].forEach((fn) => fn(e));
  return { privacy: window.SuitePrivacy, storage: (key) => fire('storage', { key }), pageshow: (persisted) => fire('pageshow', { persisted }) };
}

test('hide amounts: off by default, stored under suite-hide', () => {
  const store = new Map();
  const { privacy } = tab(store);
  assert.equal(privacy.hidden, false);
  privacy.toggle();
  assert.equal(privacy.hidden, true);
  assert.equal(store.get('suite-hide'), '1');
  assert.equal(store.has('bs.hide'), false);
  privacy.set(false);
  assert.equal(store.get('suite-hide'), '0');
});

test('hide amounts: the old bs.hide setting is migrated once', () => {
  const store = new Map([['bs.hide', '1']]);
  assert.equal(tab(store).privacy.hidden, true);
  assert.equal(store.get('suite-hide'), '1');
  store.set('suite-hide', '0');
  assert.equal(tab(store).privacy.hidden, false);
});

test('hide amounts: follows changes from other tabs', () => {
  const store = new Map();
  const a = tab(store);
  const b = tab(store);
  const seen = [];
  b.privacy.onChange((v) => seen.push(v));
  a.privacy.set(true);
  b.storage('suite-theme');
  assert.deepEqual(seen, []);
  b.storage('suite-hide');
  b.storage('suite-hide');
  assert.deepEqual(seen, [true]);
  assert.equal(b.privacy.hidden, true);
});

test('hide amounts: a page restored by the Back button picks up a change it missed', () => {
  const store = new Map();
  const { privacy, pageshow } = tab(store);
  store.set('suite-hide', '1');
  pageshow(false);
  assert.equal(privacy.hidden, false);
  pageshow(true);
  assert.equal(privacy.hidden, true);
});

test('hide amounts: loaded right after theme.js, before the app', () => {
  const scripts = [...pub('index.html').matchAll(/<script src="\.\/([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ['theme.js', 'privacy.js', 'i18n.js', 'update.js', 'strings.js', 'app.js']);
});
