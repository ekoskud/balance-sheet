'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../db');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp, versionedIndexHtml } = require('../app');

function start(opts = {}) {
  const db = openDb(':memory:');
  const app = createApp({ db, authLimit: 1000, ...opts });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ base, db, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function client(base) {
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].replace(/^bs_sid=$/, '');
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return { call, clear: () => { cookie = ''; } };
}

// fetch() ignores a custom Host header, so Host checks use node:http directly.
function rawStatus(base, p, host, { method = 'GET', headers = {}, body } = {}) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = require('node:http').request({ hostname: u.hostname, port: u.port, path: p, method, headers: { Host: host, ...headers } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
}

const PW = '482915';
const day = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

test('requires sign-in for data', async () => {
  const s = await start();
  const c = client(s.base);
  assert.equal((await c.call('GET', '/api/state')).status, 401);
  assert.equal((await c.call('POST', '/api/accounts', {})).status, 401);
  await s.close();
});

test('config exposes the optional hub URL without sign-in', async () => {
  let s = await start();
  assert.deepEqual((await client(s.base).call('GET', '/api/config')).json, { hubUrl: null });
  await s.close();
  s = await start({ hubUrl: 'https://hub.example/' });
  assert.deepEqual((await client(s.base).call('GET', '/api/config')).json, { hubUrl: 'https://hub.example/' });
  await s.close();
});

test('first PIN creates the only account, session cookie, logout', async () => {
  const s = await start();
  const c = client(s.base);
  assert.deepEqual((await c.call('GET', '/api/auth/status')).json, { hasUsers: false });
  assert.equal((await c.call('POST', '/api/auth/register', { pin: 'short' })).status, 400);
  const r = await c.call('POST', '/api/auth/register', { pin: PW });
  assert.equal(r.status, 201);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(r.headers.get('set-cookie'), /SameSite=Lax/i);
  assert.equal((await c.call('GET', '/api/me')).status, 200);
  assert.equal((await c.call('POST', '/api/auth/logout', {})).status, 200);
  c.clear();
  assert.equal((await c.call('GET', '/api/me')).status, 401);
  // registration is closed once a PIN exists
  assert.equal((await c.call('POST', '/api/auth/register', { pin: '654321' })).status, 403);
  assert.deepEqual((await c.call('GET', '/api/auth/status')).json, { hasUsers: true });
  await s.close();
});

test('login rejects wrong PIN, accepts right one', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  c.clear();
  assert.equal((await c.call('POST', '/api/auth/login', { pin: '000000' })).status, 401);
  assert.equal((await c.call('POST', '/api/auth/login', {})).status, 401);
  assert.equal((await c.call('POST', '/api/auth/login', { pin: PW })).status, 200);
  assert.equal((await c.call('GET', '/api/state')).status, 200);
  await s.close();
});

test('accounts: create, update, updated-date rules, minor units, delete', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  const bad = await c.call('POST', '/api/accounts', { bank: '', type: 'Savings', currency: 'IDR', balance: 1 });
  assert.equal(bad.status, 400);
  assert.equal((await c.call('POST', '/api/accounts', { bank: 'B', type: 'Nope', currency: 'IDR', balance: 1 })).status, 400);
  assert.equal((await c.call('POST', '/api/accounts', { bank: 'B', type: 'Savings', currency: 'IDR', balance: '1' })).status, 400);

  let st = (await c.call('POST', '/api/accounts', { bank: 'Bank A', name: 'Payroll', type: 'Checking', currency: 'USD', balance: 1250.5, note: 'n' }, { 'X-Client-Date': yesterday })).json;
  assert.equal(st.accounts.length, 1);
  const a = st.accounts[0];
  assert.equal(a.balance, 1250.5);
  assert.equal(a.updated, yesterday);

  // changing only the note keeps the updated date; changing the balance moves it
  st = (await c.call('PUT', `/api/accounts/${a.id}`, { ...a, note: 'new note' }, { 'X-Client-Date': day })).json;
  assert.equal(st.accounts[0].updated, yesterday);
  st = (await c.call('PUT', `/api/accounts/${a.id}`, { ...a, balance: 1300.25 }, { 'X-Client-Date': day })).json;
  assert.equal(st.accounts[0].updated, day);
  assert.equal(st.accounts[0].balance, 1300.25);

  assert.equal((await c.call('PUT', '/api/accounts/does-not-exist', a)).status, 404);
  st = (await c.call('DELETE', `/api/accounts/${a.id}`)).json;
  assert.equal(st.accounts.length, 0);
  await s.close();
});

test('assets: acquired date validation and storage', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  const body = { name: 'Apartment', category: 'Property', currency: 'IDR', value: 1500000000, acquired: '2019-06-15', note: '' };
  assert.equal((await c.call('POST', '/api/assets', { ...body, acquired: '2019-02-31' })).status, 400);
  assert.equal((await c.call('POST', '/api/assets', { ...body, acquired: '2999-01-01' })).status, 400);
  assert.equal((await c.call('POST', '/api/assets', { ...body, category: 'Boats' })).status, 400);
  const st = (await c.call('POST', '/api/assets', body)).json;
  assert.equal(st.assets[0].acquired, '2019-06-15');
  assert.equal(st.assets[0].value, 1500000000);
  const noDate = (await c.call('POST', '/api/assets', { ...body, name: 'Gold', category: 'Gold & metals', acquired: '' })).json;
  assert.equal(noDate.assets.find((x) => x.name === 'Gold').acquired, '');
  await s.close();
});

test('rates, base currency and snapshots', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: 'A', type: 'Savings', currency: 'IDR', balance: 1000000 });
  let st = (await c.call('POST', '/api/accounts', { bank: 'B', type: 'Savings', currency: 'USD', balance: 100 })).json;
  // USD has no rate yet, so it is excluded from the snapshot
  assert.equal(st.history.at(-1).a, 1000000);
  assert.equal((await c.call('PUT', '/api/rates/IDR', { rate: 1 })).status, 400); // base currency needs no rate
  assert.equal((await c.call('PUT', '/api/rates/USD', { rate: -5 })).status, 400);
  st = (await c.call('PUT', '/api/rates/USD', { rate: 16000 })).json;
  assert.equal(st.rates.USD, 16000);
  assert.equal(st.history.at(-1).a, 1000000 + 100 * 16000);
  st = (await c.call('PUT', '/api/settings', { base: 'USD' })).json;
  assert.equal(st.base, 'USD');
  assert.deepEqual(st.rates, {});
  assert.equal(st.history.length, 1); // old base history cleared, today re-snapshotted
  assert.equal((await c.call('PUT', '/api/settings', { base: 'XXX' })).status, 400);
  await s.close();
});

test('CSV export, with formula injection neutralised', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: '=HYPERLINK("x")', name: 'a, "b"', type: 'Savings', currency: 'IDR', balance: 42 });
  const r = await c.call('GET', '/api/export/accounts.csv');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.text, /'=HYPERLINK/);
  assert.match(r.text, /"a, ""b"""/);
  assert.equal((await c.call('GET', '/api/export/assets.csv')).status, 200);
  assert.match(r.text, /^\uFEFF?Bank,Account name,Type,/);
  const id = await c.call('GET', '/api/export/accounts.csv?lang=id');
  assert.match(id.text, /^\uFEFF?Bank,Nama rekening,Jenis,Mata uang,Saldo,/);
  await s.close();
});

test('PIN change requires current PIN and keeps this session', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  assert.equal((await c.call('POST', '/api/auth/pin', { current: '000000', next: '135790' })).status, 400);
  assert.equal((await c.call('POST', '/api/auth/pin', { current: PW, next: '12345' })).status, 400);
  assert.equal((await c.call('POST', '/api/auth/pin', { current: PW, next: 'abcdef' })).status, 400);
  assert.equal((await c.call('POST', '/api/auth/pin', { current: PW, next: '135790' })).status, 200);
  assert.equal((await c.call('GET', '/api/state')).status, 200);
  c.clear();
  assert.equal((await c.call('POST', '/api/auth/login', { pin: PW })).status, 401);
  assert.equal((await c.call('POST', '/api/auth/login', { pin: '135790' })).status, 200);
  await s.close();
});

test('cross-site writes are blocked and security headers are set', async () => {
  const s = await start();
  const c = client(s.base);
  const r = await c.call('POST', '/api/auth/register', { pin: PW }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const ok = await c.call('POST', '/api/auth/register', { pin: PW });
  assert.equal(ok.status, 201);
  assert.match(ok.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  await s.close();
});

test('login attempts are rate limited', async () => {
  const s = await start({ authLimit: 3 });
  const c = client(s.base);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await c.call('POST', '/api/auth/login', { pin: '111111' })).status);
  assert.deepEqual(codes, [401, 401, 401, 429, 429]);
  await s.close();
});

test('PIN must be exactly 6 digits', async () => {
  const s = await start();
  const c = client(s.base);
  for (const bad of ['12345', '1234567', 'abcdef', '12 456', 'correct horse battery', '']) {
    assert.equal((await c.call('POST', '/api/auth/register', { pin: bad })).status, 400, bad);
  }
  assert.equal((await c.call('POST', '/api/auth/register', { pin: '123456' })).status, 201);
  c.clear();
  assert.equal((await c.call('POST', '/api/auth/login', { pin: '123456' })).status, 200);
  await s.close();
});

test('wrong PINs lock the account for a while, even from a fresh client', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  c.clear();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await c.call('POST', '/api/auth/login', { pin: '000000' })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
  assert.equal((await c.call('POST', '/api/auth/login', { pin: PW })).status, 429);
  await s.close();
});

test('account made before PIN sign-in signs in once with its old password, then sets a PIN', async () => {
  const bcrypt = require('bcryptjs');
  const db = openDb(':memory:');
  db.prepare('INSERT INTO users (username, password_hash, pin_set) VALUES (?, ?, 0)').run('olduser', bcrypt.hashSync('my old long password', 4));
  const app = createApp({ db, authLimit: 1000 });
  const server = await new Promise((r) => { const sv = app.listen(0, '127.0.0.1', () => r(sv)); });
  const c = client(`http://127.0.0.1:${server.address().port}`);
  const r = await c.call('POST', '/api/auth/login', { pin: 'my old long password' });
  assert.equal(r.status, 200);
  assert.equal(r.json.needsPin, true);
  assert.equal((await c.call('GET', '/api/me')).json.needsPin, true);
  assert.equal((await c.call('POST', '/api/auth/pin', { current: 'my old long password', next: '246810' })).status, 200);
  assert.equal((await c.call('GET', '/api/me')).json.needsPin, false);
  c.clear();
  assert.equal((await c.call('POST', '/api/auth/login', { pin: 'my old long password' })).status, 401);
  const ok = await c.call('POST', '/api/auth/login', { pin: '246810' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.needsPin, false);
  await new Promise((r2) => server.close(r2));
});

test('database created with email sign-in upgrades to usernames', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { DatabaseSync } = require('node:sqlite');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bs-')), 'old.db');
  // build a version-1 database by hand, with one user that signed up with an email
  const raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, base_currency TEXT NOT NULL DEFAULT 'IDR', created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.exec("CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)");
  raw.exec("CREATE TABLE snapshots (user_id INTEGER NOT NULL, day TEXT NOT NULL, accounts_total REAL NOT NULL, assets_total REAL NOT NULL, PRIMARY KEY (user_id, day))");
  raw.exec("INSERT INTO users (email, password_hash) VALUES ('old@example.com', 'x')");
  raw.exec('PRAGMA user_version = 1');
  raw.close();
  const db = openDb(file);
  assert.equal(db.prepare('SELECT username FROM users').get().username, 'old@example.com');
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  db.close();
});

test('CSV keeps negative balances numeric', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: 'Card', type: 'Other', currency: 'USD', balance: -12.5, note: '-not a formula' });
  const r = await c.call('GET', '/api/export/accounts.csv');
  assert.match(r.text, /,-12\.5,/);
  assert.match(r.text, /'-not a formula/);
  await s.close();
});

test('parallel wrong PINs cannot get past the lock', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  c.clear();
  const codes = await Promise.all(Array.from({ length: 12 }, () => c.call('POST', '/api/auth/login', { pin: '000000' }).then((r) => r.status)));
  assert.equal(codes.filter((x) => x === 401).length, 5);
  assert.equal(codes.filter((x) => x === 429).length, 7);
  await s.close();
});

test('Sec-Fetch-Site cross-site writes are blocked; strict CSP has no inline styles', async () => {
  const s = await start();
  const c = client(s.base);
  assert.equal((await c.call('POST', '/api/auth/register', { pin: PW }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const r = await c.call('GET', '/api/auth/status');
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  await s.close();
});

test('debts: validation, storage and net worth snapshot', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  const body = { name: 'Home loan', lender: 'BCA', type: 'Mortgage', currency: 'IDR', balance: 400000000, interest: 6.75, note: '' };
  assert.equal((await c.call('POST', '/api/liabilities', { ...body, name: '' })).status, 400);
  assert.equal((await c.call('POST', '/api/liabilities', { ...body, type: 'Nope' })).status, 400);
  assert.equal((await c.call('POST', '/api/liabilities', { ...body, balance: -5 })).status, 400);
  assert.equal((await c.call('POST', '/api/liabilities', { ...body, interest: 140 })).status, 400);
  await c.call('POST', '/api/accounts', { bank: 'A', type: 'Savings', currency: 'IDR', balance: 1000000 });
  let st = (await c.call('POST', '/api/liabilities', body)).json;
  assert.equal(st.liabilities.length, 1);
  assert.equal(st.liabilities[0].balance, 400000000);
  assert.equal(st.liabilities[0].interest, 6.75);
  assert.deepEqual(st.liabilityTypes.includes('Credit card'), true);
  assert.equal(st.history.at(-1).l, 400000000);
  assert.equal(st.history.at(-1).a, 1000000);
  const id = st.liabilities[0].id;
  st = (await c.call('PUT', `/api/liabilities/${id}`, { ...body, interest: null })).json;
  assert.equal(st.liabilities[0].interest, null);
  const csvRes = await c.call('GET', '/api/export/liabilities.csv');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.text, /Home loan,BCA,Mortgage,IDR,400000000/);
  st = (await c.call('DELETE', `/api/liabilities/${id}`)).json;
  assert.equal(st.liabilities.length, 0);
  assert.equal((await c.call('DELETE', `/api/liabilities/${id}`)).status, 404);
  await s.close();
});

test('backup export and restore round-trips every record', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: 'A', name: 'Main', type: 'Savings', currency: 'USD', balance: 120.5, note: 'x' }, { 'X-Client-Date': yesterday });
  await c.call('POST', '/api/assets', { name: 'Car', category: 'Vehicle', currency: 'IDR', value: 250000000, acquired: '2020-01-02', note: '' });
  await c.call('POST', '/api/liabilities', { name: 'Card', lender: 'Bank', type: 'Credit card', currency: 'IDR', balance: 2500000, interest: 21, note: '' });
  await c.call('PUT', '/api/rates/USD', { rate: 16000 });
  const backup = await c.call('GET', '/api/export/backup.json');
  assert.equal(backup.status, 200);
  assert.match(backup.headers.get('content-disposition'), /balance-sheet-backup-/);
  const file = backup.json;
  assert.equal(file.app, 'balance-sheet');
  assert.equal(file.data.accounts[0].id, undefined);

  // restoring into a fresh server reproduces the data
  const s2 = await start();
  const c2 = client(s2.base);
  await c2.call('POST', '/api/auth/register', { pin: PW });
  await c2.call('POST', '/api/accounts', { bank: 'Will be replaced', type: 'Cash', currency: 'IDR', balance: 1 });
  assert.equal((await c2.call('POST', '/api/import', { app: 'other' })).status, 400);
  const broken = structuredClone(file);
  broken.data.assets[0].category = 'Boats';
  const br = await c2.call('POST', '/api/import', broken);
  assert.equal(br.status, 400);
  assert.match(br.json.error, /Asset 1/);
  assert.equal((await c2.call('GET', '/api/state')).json.accounts[0].bank, 'Will be replaced'); // nothing applied
  const st = (await c2.call('POST', '/api/import', file)).json;
  assert.equal(st.accounts.length, 1);
  assert.equal(st.accounts[0].bank, 'A');
  assert.equal(st.accounts[0].updated, yesterday);
  assert.equal(st.assets[0].acquired, '2020-01-02');
  assert.equal(st.liabilities[0].interest, 21);
  assert.equal(st.rates.USD, 16000);
  assert.equal(st.history.at(-1).l, 2500000);
  await s.close();
  await s2.close();
});

// Exports from `c`, restores into a fresh server, and checks that a second export holds the same data.
async function assertRoundTrip(c, importHeaders = {}) {
  const first = (await c.call('GET', '/api/export/backup.json')).json;
  const s = await start();
  const c2 = client(s.base);
  await c2.call('POST', '/api/auth/register', { pin: PW });
  const r = await c2.call('POST', '/api/import', first, importHeaders);
  assert.equal(r.status, 200, r.json && r.json.error);
  const second = (await c2.call('GET', '/api/export/backup.json')).json;
  assert.deepEqual(second.data, first.data);
  await s.close();
  return first;
}
const shiftDay = (n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

test('a backup keeps display order, dates and every currency', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('PUT', '/api/settings', { base: 'USD' });
  // Same sort key on purpose: ties must keep their order too.
  for (const [bank, note] of [['bca', '1'], ['BCA', '2'], ['Bca', '3'], ['Ägir "x", é 💰', 'line 1\nline 2'], ['bca', '4']]) {
    await c.call('POST', '/api/accounts', { bank, name: 'Same', type: 'Savings', currency: 'USD', balance: -0.07, note }, { 'X-Client-Date': yesterday });
  }
  for (const cur of ['IDR', 'JPY', 'EUR']) {
    await c.call('POST', '/api/assets', { name: 'Thing', category: 'Other', currency: cur, value: 1234567, acquired: '2020-02-29', note: cur });
    await c.call('POST', '/api/liabilities', { name: 'Loan', lender: '', type: 'Other', currency: cur, balance: 0.1, interest: cur === 'EUR' ? null : 0, note: cur });
    await c.call('PUT', '/api/rates/' + cur, { rate: 1 / 3 });
  }
  const file = await assertRoundTrip(c);
  assert.deepEqual(file.data.accounts.filter((a) => a.name === 'Same').map((a) => a.note).slice(0, 4), ['1', '2', '3', '4']);
  await s.close();
});

test('a backup restores the whole trend history without adding or changing days', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: 'A', type: 'Cash', currency: 'IDR', balance: 10 }, { 'X-Client-Date': yesterday });
  // More than the 730 days the chart loads, and more than 5000 days.
  const ins = s.db.prepare('INSERT INTO snapshots (user_id, day, accounts_total, assets_total, liabilities_total) VALUES (1, ?, ?, 0.1, 0)');
  s.db.transaction(() => { for (let i = 2; i <= 5100; i++) ins.run(shiftDay(-i), i / 3); })();
  const file = await assertRoundTrip(c);
  assert.equal(file.data.history.length, 5100);
  assert.equal((await c.call('GET', '/api/state')).json.history.length, 730); // the chart stays capped
  await s.close();
});

test('a backup restores more than 5000 records', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  const ins = s.db.prepare("INSERT INTO accounts (id, user_id, bank, type, currency, balance_minor, note, updated_on) VALUES (?, 1, 'A', 'Cash', 'IDR', 1, ?, ?)");
  s.db.transaction(() => { for (let i = 0; i < 12000; i++) ins.run('x' + i, 'n'.repeat(500), day); })();
  const file = await assertRoundTrip(c); // also more than the old 5 MB body limit
  assert.ok(JSON.stringify(file).length > 5 * 1024 * 1024);
  await s.close();
});

test('a backup made ahead of the restoring device\'s time zone keeps its dates', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  const ahead = { 'X-Client-Date': shiftDay(1) };
  const r = await c.call('POST', '/api/assets', { name: 'Ring', category: 'Valuables', currency: 'IDR', value: 1, acquired: shiftDay(2) }, ahead);
  assert.equal(r.status, 200);
  await assertRoundTrip(c, { 'X-Client-Date': yesterday });
  await s.close();
});

test('values at the edge of the limits survive a backup', async () => {
  const s = await start();
  const c = client(s.base);
  await c.call('POST', '/api/auth/register', { pin: PW });
  // Rounds up to exactly the maximum when stored in whole rupiah.
  assert.equal((await c.call('POST', '/api/accounts', { bank: 'A', type: 'Cash', currency: 'IDR', balance: 9999999999999.6 })).status, 200);
  // The length cut lands on a space.
  assert.equal((await c.call('POST', '/api/accounts', { bank: 'B'.repeat(79) + ' tail', type: 'Cash', currency: 'USD', balance: 99999999.99 })).status, 200);
  await assertRoundTrip(c);
  await s.close();
});

test('restore rejects bad files with 4xx and leaves the data, PIN and session alone', async () => {
  const s = await start();
  const c = client(s.base);
  assert.equal((await c.call('GET', '/api/export/backup.json')).status, 401);
  assert.equal((await c.call('POST', '/api/import', {})).status, 401);
  await c.call('POST', '/api/auth/register', { pin: PW });
  await c.call('POST', '/api/accounts', { bank: 'Keep', type: 'Cash', currency: 'IDR', balance: 5 });
  await c.call('POST', '/api/assets', { name: 'Keep', category: 'Other', currency: 'USD', value: 5 });
  await c.call('PUT', '/api/rates/USD', { rate: 16000 });
  const res = await c.call('GET', '/api/export/backup.json');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(res.json).sort(), ['app', 'data', 'exported', 'version']);
  assert.deepEqual(Object.keys(res.json.data).sort(), ['accounts', 'assets', 'base', 'history', 'liabilities', 'rates']);
  assert.doesNotMatch(res.text, /pin|password|hash|salt|session|\$2[aby]\$/i);

  const before = (await c.call('GET', '/api/state')).json;
  const notBackup = 'This file is not a Balance Sheet backup.';
  const cases = [
    [(f) => { f.app = 'garage-management'; }, notBackup],
    [(f) => { f.version = 2; }, notBackup],
    [(f) => { f.data = null; }, notBackup],
    [(f) => { f.data = []; }, notBackup],
    [(f) => { f.data.base = 'XXX'; }, /base currency/],
    [(f) => { f.data.accounts = {}; }, /account list/],
    [(f) => { f.data.accounts.push(null); }, 'Account 2 in the backup is not valid.'],
    [(f) => { f.data.accounts.push({ ...f.data.accounts[0], balance: '5' }); }, 'Account 2 in the backup: Enter the balance as a number.'],
    [(f) => { f.data.assets[0].currency = ['USD']; }, /^Asset 1 in the backup: /],
    [(f) => { f.data.liabilities = [5]; }, 'Debt 1 in the backup is not valid.'],
    [(f) => { f.data.rates = { IDR: 1 }; }, /IDR exchange rate/],
    [(f) => { f.data.rates = { USD: null }; }, /USD exchange rate/],
    [(f) => { f.data.history.push(null); }, /trend history/],
    [(f) => { f.data.history[0].a = 'x'; }, /trend history/],
  ];
  for (const [edit, want] of cases) {
    const f = structuredClone(res.json);
    edit(f);
    const r = await c.call('POST', '/api/import', f);
    assert.equal(r.status, 400, edit.toString());
    if (typeof want === 'string') assert.equal(r.json.error, want); else assert.match(r.json.error, want);
  }
  assert.equal((await c.call('POST', '/api/import', { pad: 'x'.repeat(20 * 1024 * 1024) })).status, 413);
  assert.deepEqual((await c.call('GET', '/api/state')).json, before);

  assert.equal((await c.call('POST', '/api/import', res.json)).status, 200);
  assert.equal((await c.call('GET', '/api/state')).status, 200); // still signed in
  assert.equal((await client(s.base).call('POST', '/api/auth/login', { pin: PW })).status, 200); // same PIN
  await s.close();
});

test('sign out other devices keeps this session', async () => {
  const s = await start();
  const a = client(s.base), b = client(s.base);
  await a.call('POST', '/api/auth/register', { pin: PW });
  await b.call('POST', '/api/auth/login', { pin: PW });
  assert.equal((await a.call('GET', '/api/me')).json.otherSessions, 1);
  const r = await a.call('POST', '/api/auth/logout-others', {});
  assert.equal(r.json.signedOut, 1);
  assert.equal((await a.call('GET', '/api/state')).status, 200);
  assert.equal((await b.call('GET', '/api/state')).status, 401);
  await s.close();
});

test('localhost hardening: host allowlist, same-origin writes only, own cookie name', async () => {
  const s = await start();
  const c = client(s.base);
  const port = new URL(s.base).port;
  // DNS rebinding: a foreign Host is rejected before anything else runs.
  assert.equal(await rawStatus(s.base, '/api/auth/status', 'evil.example:' + port), 421);
  assert.equal(await rawStatus(s.base, '/api/auth/register', 'evil.example:' + port, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example:' + port }, body: JSON.stringify({ pin: PW }) }), 421);
  assert.equal(await rawStatus(s.base, '/api/health', 'localhost:' + port), 200);
  // Another app on a different localhost port is the "same site" but not the same origin.
  assert.equal((await c.call('POST', '/api/auth/register', { pin: PW }, { Origin: 'http://127.0.0.1:1' })).status, 403);
  assert.equal((await c.call('POST', '/api/auth/register', { pin: PW }, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  const r = await c.call('POST', '/api/auth/register', { pin: PW }, { Origin: s.base, 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(r.status, 201);
  assert.match(r.headers.get('set-cookie'), /^bs_sid=/);
  await s.close();
  // ALLOWED_HOSTS extends the allowlist.
  const s2 = await start({ allowedHosts: ['balance.home.arpa'] });
  assert.equal(await rawStatus(s2.base, '/api/health', 'balance.home.arpa'), 200);
  assert.equal(await rawStatus(s2.base, '/api/health', 'other.example'), 421);
  await s2.close();
});

test('version: the build id of the served page, without sign-in and without touching the session', async () => {
  const s = await start();
  const c = client(s.base);
  let r = await c.call('GET', '/api/version');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(r.json), ['build']);
  assert.match(r.json.build, /^[0-9a-f]{10}$/);
  const metas = [...(await c.call('GET', '/')).text.matchAll(/<meta name="suite-build" content="([^"]*)">/g)].map((m) => m[1]);
  assert.deepEqual(metas, [r.json.build]);
  assert.deepEqual((await c.call('GET', '/api/health')).json, { ok: true });

  await c.call('POST', '/api/auth/register', { pin: PW });
  const sessions = () => s.db.prepare('SELECT * FROM sessions').all();
  const before = sessions();
  assert.equal(before.length, 1);
  r = await c.call('GET', '/api/version');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.deepEqual(sessions(), before);
  await s.close();
});

test('version: the build id changes only when a front-end file changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-build-'));
  try {
    fs.cpSync(path.join(__dirname, '..', 'public'), dir, { recursive: true });
    const first = versionedIndexHtml(dir).build;
    assert.equal(versionedIndexHtml(dir).build, first);
    const seen = new Set([first]);
    for (const f of ['app.js', 'update.js', 'shared.css', 'index.html']) {
      fs.appendFileSync(path.join(dir, f), '\n');
      seen.add(versionedIndexHtml(dir).build);
    }
    assert.equal(seen.size, 5);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('index.html cache-busts local assets and versioned assets still load', async () => {
  const s = await start();
  const c = client(s.base);
  const r = await c.call('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  const urls = [...r.text.matchAll(/<(?:script|link rel="stylesheet")[^>]*\s(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 7);
  for (const u of urls) assert.match(u, /^\.\/[\w./-]+\.(?:js|css)\?v=[0-9a-f]{10}$/);
  assert.match(r.text, /href="\.\/favicon\.svg"/);
  const js = await c.call('GET', '/app.js?v=whatever');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  await s.close();
});
