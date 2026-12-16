'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');

const CURRENCIES = ['IDR', 'USD', 'THB', 'SGD', 'MYR', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'HKD', 'KRW', 'INR'];
const ACCOUNT_TYPES = ['Savings', 'Checking', 'Time deposit', 'E-wallet', 'Cash', 'Other'];
const ASSET_CATEGORIES = ['Property', 'Vehicle', 'Investments', 'Gold & metals', 'Electronics', 'Valuables', 'Other'];
const LIABILITY_TYPES = ['Mortgage', 'Car loan', 'Credit card', 'Personal loan', 'Student loan', 'Pay later', 'Other'];
const ZERO_DECIMAL = new Set(['IDR', 'JPY', 'KRW']);
const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_AMOUNT = 1e13;
const PIN_RE = /^\d{6}$/; // sign-in PIN: exactly 6 digits
const PIN_MSG = 'Use a PIN of exactly 6 digits.';
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
// Unique per app: browsers do not separate localhost cookies by port, so a shared name would
// let another local app (e.g. Kartu Kredit Tracker) overwrite this session.
const SESSION_COOKIE = 'bs_sid';
const SID_RE = new RegExp('(?:^|;\\s*)' + SESSION_COOKIE + '=([^;]+)');
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

const exp = (c) => (ZERO_DECIMAL.has(c) ? 0 : 2);
const toMinor = (n, c) => Math.round(n * 10 ** exp(c));
const fromMinor = (m, c) => m / 10 ** exp(c);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Reads public/index.html once and appends ?v=<sha256 prefix> to local ./*.js and ./*.css URLs. The build id is a hash
 * of the result, so it changes only with the front end; public/update.js compares it with /api/version.
 */
function versionedIndexHtml(publicDir) {
  const fs = require('fs');
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const page = html.replace(/(\s(?:href|src)=")\.\/([\w./-]+\.(?:js|css))"/g, (m, pre, file) => {
    const p = path.join(publicDir, file);
    if (!p.startsWith(publicDir + path.sep) || !fs.existsSync(p)) return m;
    const v = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 10);
    return `${pre}./${file}?v=${v}"`;
  });
  const build = sha256(page).slice(0, 10);
  return { build, html: page.replace('</head>', `  <meta name="suite-build" content="${build}">\n</head>`) };
}

function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
const utcToday = () => new Date().toISOString().slice(0, 10);
function dayDiff(a, b) {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
}

/** The client sends its local date so "updated today" matches the user's time zone. */
function clientDay(req) {
  const h = req.get('x-client-date');
  const t = utcToday();
  return isValidDate(h) && Math.abs(dayDiff(h, t)) <= 2 ? h : t;
}

function str(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max).trimEnd() : '';
}
function amount(v) {
  // The maximum itself is allowed: a value just below it can round up to it when stored, and must restore from a backup.
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_AMOUNT) return null;
  return v;
}

function validateAccount(b) {
  const bank = str(b.bank, 80);
  if (!bank) return { error: 'Enter the bank or wallet name.' };
  if (!ACCOUNT_TYPES.includes(b.type)) return { error: 'Choose a valid account type.' };
  if (!CURRENCIES.includes(b.currency)) return { error: 'Choose a supported currency.' };
  const bal = amount(b.balance);
  if (bal === null) return { error: 'Enter the balance as a number.' };
  return { value: { bank, name: str(b.name, 80), type: b.type, currency: b.currency, balance: bal, note: str(b.note, 500) } };
}

function validateAsset(b, today) {
  const name = str(b.name, 120);
  if (!name) return { error: 'Enter a name for this asset.' };
  if (!ASSET_CATEGORIES.includes(b.category)) return { error: 'Choose a valid category.' };
  if (!CURRENCIES.includes(b.currency)) return { error: 'Choose a supported currency.' };
  const val = amount(b.value);
  if (val === null) return { error: 'Enter the value as a number.' };
  const acquired = b.acquired == null ? '' : b.acquired;
  if (acquired !== '' && (!isValidDate(acquired) || dayDiff(acquired, today) > 1)) {
    return { error: 'Enter a valid acquired date that is not in the future.' };
  }
  return { value: { name, category: b.category, currency: b.currency, value: val, acquired, note: str(b.note, 500) } };
}

function validateLiability(b) {
  const name = str(b.name, 120);
  if (!name) return { error: 'Enter a name for this debt.' };
  if (!LIABILITY_TYPES.includes(b.type)) return { error: 'Choose a valid debt type.' };
  if (!CURRENCIES.includes(b.currency)) return { error: 'Choose a supported currency.' };
  const bal = amount(b.balance);
  if (bal === null || bal < 0) return { error: 'Enter the amount owed as a positive number.' };
  let interest = null;
  if (b.interest != null && b.interest !== '') {
    if (typeof b.interest !== 'number' || !Number.isFinite(b.interest) || b.interest < 0 || b.interest > 100) {
      return { error: 'Enter the interest rate as a yearly percentage between 0 and 100.' };
    }
    interest = Math.round(b.interest * 1000) / 1000;
  }
  return { value: { name, lender: str(b.lender, 80), type: b.type, currency: b.currency, balance: bal, interest, note: str(b.note, 500) } };
}

/*
 * The three record kinds share one CRUD implementation.
 * `fields` maps API keys to columns; `amount` is the money field (stored as integer minor units).
 */
const KINDS = [
  {
    name: 'accounts', label: 'Account', validate: validateAccount, table: 'accounts',
    fields: { bank: 'bank', name: 'name', type: 'type', currency: 'currency', note: 'note' },
    amount: ['balance', 'balance_minor'],
    order: 'bank COLLATE NOCASE, name COLLATE NOCASE, created_at',
    csv: { file: 'bank-balances.csv', head: ['Bank', 'Account name', 'Type', 'Currency', 'Balance', 'Last updated', 'Note'], row: (x) => [x.bank, x.name, x.type, x.currency, x.balance, x.updated, x.note] },
  },
  {
    name: 'assets', label: 'Asset', validate: validateAsset, table: 'assets',
    fields: { name: 'name', category: 'category', currency: 'currency', acquired: 'acquired_on', note: 'note' },
    amount: ['value', 'value_minor'],
    order: 'category COLLATE NOCASE, name COLLATE NOCASE, created_at',
    csv: { file: 'personal-assets.csv', head: ['Name', 'Category', 'Currency', 'Estimated value', 'Acquired', 'Value last updated', 'Note'], row: (x) => [x.name, x.category, x.currency, x.value, x.acquired, x.updated, x.note] },
  },
  {
    name: 'liabilities', label: 'Debt', validate: validateLiability, table: 'liabilities',
    fields: { name: 'name', lender: 'lender', type: 'type', currency: 'currency', interest: 'interest_rate', note: 'note' },
    amount: ['balance', 'balance_minor'],
    order: 'type COLLATE NOCASE, name COLLATE NOCASE, created_at',
    csv: { file: 'debts.csv', head: ['Name', 'Lender', 'Type', 'Currency', 'Amount owed', 'Interest % per year', 'Last updated', 'Note'], row: (x) => [x.name, x.lender, x.type, x.currency, x.balance, x.interest == null ? '' : x.interest, x.updated, x.note] },
  },
];

function csvCell(v) {
  // Numbers are written as-is so negative balances stay numeric in spreadsheets.
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

function createApp(opts) {
  const { db } = opts;
  const cookieSecure = !!opts.cookieSecure;
  // Only the dev preview harness overrides these (it runs inside a cross-site iframe).
  const cookieSameSite = opts.cookieSameSite || 'lax';
  const cookiePartitioned = !!opts.cookiePartitioned;
  const frameAncestors = opts.frameAncestors || "'none'";
  // Host allowlist blocks DNS rebinding (a foreign site resolving its name to 127.0.0.1).
  // allowAnyHost is only used by the Figma preview, which is reached through its own proxy.
  const allowedHosts = new Set([...LOOPBACK_HOSTS, ...(opts.allowedHosts || [])].map((h) => h.toLowerCase()));
  const allowAnyHost = !!opts.allowAnyHost;
  // Optional link back to a dashboard that hosts this app (hidden when unset).
  const hubUrl = opts.hubUrl || null;
  const cookieOpts = { httpOnly: true, sameSite: cookieSameSite, secure: cookieSecure, partitioned: cookiePartitioned || undefined, path: '/' };
  const app = express();
  app.disable('x-powered-by');
  if (opts.trustProxy) app.set('trust proxy', /^\d+$/.test(opts.trustProxy) ? Number(opts.trustProxy) : opts.trustProxy);

  /* ---------- prepared statements ---------- */
  const q = {
    theUser: db.prepare('SELECT * FROM users ORDER BY id LIMIT 1'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    baseOf: db.prepare('SELECT base_currency AS b FROM users WHERE id = ?'),
    userCount: db.prepare('SELECT COUNT(*) AS n FROM users'),
    insertUser: db.prepare('INSERT INTO users (username, password_hash, pin_set) VALUES (\'owner\', ?, 1)'),
    setPassword: db.prepare('UPDATE users SET password_hash = ?, pin_set = 1 WHERE id = ?'),
    setBase: db.prepare('UPDATE users SET base_currency = ? WHERE id = ?'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionLookup: db.prepare(
      'SELECT s.token_hash, s.expires_at, u.id, u.username, u.base_currency FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?'
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
    countOtherSessions: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND token_hash != ? AND expires_at >= ?'),
    pruneSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    rates: db.prepare('SELECT currency, rate FROM rates WHERE user_id = ?'),
    upsertRate: db.prepare(
      'INSERT INTO rates (user_id, currency, rate) VALUES (?, ?, ?) ON CONFLICT(user_id, currency) DO UPDATE SET rate = excluded.rate'
    ),
    deleteRate: db.prepare('DELETE FROM rates WHERE user_id = ? AND currency = ?'),
    clearRates: db.prepare('DELETE FROM rates WHERE user_id = ?'),
    history: db.prepare('SELECT day, accounts_total, assets_total, liabilities_total FROM snapshots WHERE user_id = ? ORDER BY day DESC LIMIT 730'),
    fullHistory: db.prepare('SELECT day, accounts_total, assets_total, liabilities_total FROM snapshots WHERE user_id = ? ORDER BY day'),
    upsertSnapshot: db.prepare(
      'INSERT INTO snapshots (user_id, day, accounts_total, assets_total, liabilities_total) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET accounts_total = excluded.accounts_total, assets_total = excluded.assets_total, liabilities_total = excluded.liabilities_total'
    ),
    deleteSnapshot: db.prepare('DELETE FROM snapshots WHERE user_id = ? AND day = ?'),
    clearSnapshots: db.prepare('DELETE FROM snapshots WHERE user_id = ?'),
  };

  // Per-kind statements and row (de)serialisers, generated from the KINDS table above.
  const kinds = KINDS.map((k) => {
    const cols = Object.values(k.fields);
    const writeCols = [...cols, k.amount[1], 'updated_on'];
    const insertCols = ['id', 'user_id', ...writeCols];
    return {
      ...k,
      q: {
        list: db.prepare(`SELECT * FROM ${k.table} WHERE user_id = ? ORDER BY ${k.order}`),
        one: db.prepare(`SELECT * FROM ${k.table} WHERE id = ? AND user_id = ?`),
        insert: db.prepare(`INSERT INTO ${k.table} (${insertCols.join(', ')}) VALUES (${insertCols.map((c) => '@' + c).join(', ')})`),
        update: db.prepare(`UPDATE ${k.table} SET ${writeCols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id AND user_id = @user_id`),
        del: db.prepare(`DELETE FROM ${k.table} WHERE id = ? AND user_id = ?`),
        clear: db.prepare(`DELETE FROM ${k.table} WHERE user_id = ?`),
      },
      out(r) {
        const o = { id: r.id };
        for (const [key, col] of Object.entries(k.fields)) o[key] = r[col];
        o[k.amount[0]] = fromMinor(r[k.amount[1]], r.currency);
        o.updated = r.updated_on;
        return o;
      },
      params(v, extra) {
        const p = { ...extra };
        for (const [key, col] of Object.entries(k.fields)) p[col] = v[key] === undefined ? null : v[key];
        p[k.amount[1]] = toMinor(v[k.amount[0]], v.currency);
        return p;
      },
    };
  });
  const kind = Object.fromEntries(kinds.map((k) => [k.name, k]));

  /* ---------- state helpers ---------- */
  function ratesFor(userId) {
    const out = {};
    for (const r of q.rates.all(userId)) out[r.currency] = r.rate;
    return out;
  }

  // Records the day's totals (in the base currency) for the trend line.
  function snapshot(userId, day) {
    const base = q.baseOf.get(userId).b;
    const rates = ratesFor(userId);
    const conv = (n, c) => (c === base ? n : rates[c] > 0 ? n * rates[c] : 0);
    const sums = {};
    let any = false;
    for (const k of kinds) {
      const rows = k.q.list.all(userId);
      if (rows.length) any = true;
      sums[k.name] = rows.reduce((t, r) => t + conv(fromMinor(r[k.amount[1]], r.currency), r.currency), 0);
    }
    if (!any) return q.deleteSnapshot.run(userId, day);
    q.upsertSnapshot.run(userId, day, sums.accounts, sums.assets, sums.liabilities);
  }

  const historyOut = (h) => ({ d: h.day, a: h.accounts_total, s: h.assets_total, l: h.liabilities_total });

  function buildState(userId) {
    const st = {
      base: q.baseOf.get(userId).b,
      currencies: CURRENCIES,
      accountTypes: ACCOUNT_TYPES,
      assetCategories: ASSET_CATEGORIES,
      liabilityTypes: LIABILITY_TYPES,
      rates: ratesFor(userId),
      history: q.history.all(userId).reverse().map(historyOut),
    };
    for (const k of kinds) st[k.name] = k.q.list.all(userId).map(k.out);
    return st;
  }

  /* ---------- middleware ---------- */
  app.use((req, res, next) => {
    if (allowAnyHost) return next();
    let host = '';
    try { host = new URL('http://' + (req.headers.host || '')).hostname.toLowerCase(); } catch (e) { host = ''; }
    if (!allowedHosts.has(host)) return res.status(421).type('text/plain').send('Unknown host. Add it to ALLOWED_HOSTS to allow it.');
    next();
  });
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors " +
        frameAncestors + "; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (frameAncestors === "'none'") res.set({ 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin' });
    if (cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Backups can be larger than ordinary edits; everything else stays capped at 100 kB.
  // Signed-in users only, so nobody else can make the server parse a body this big.
  app.use('/api/import', requireAuth, express.json({ limit: '20mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
    next(err);
  });

  // CSRF defence (cookies are also SameSite=Lax). SameSite treats every localhost port as
  // the same site, so writes must come from this exact origin (host *and* port): browsers
  // send Origin and Sec-Fetch-Site on every cross-origin write, including plain form posts.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') return res.status(403).json({ error: 'Cross-site request blocked.' });
    const origin = req.get('origin');
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === req.get('host'); } catch (e) { ok = false; }
      if (!ok) return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    next();
  });

  function limiter(max, windowMs) {
    const hits = new Map();
    const t = setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs);
    t.unref();
    return (req, res, next) => {
      const now = Date.now();
      let h = hits.get(req.ip);
      if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(req.ip, h); }
      if (++h.n > max) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
      next();
    };
  }
  const authLimiter = limiter(opts.authLimit || 20, 15 * 60 * 1000);

  function readSid(req) {
    const m = SID_RE.exec(req.headers.cookie || '');
    return m ? m[1] : null;
  }
  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    q.insertSession.run(sha256(token), userId, Date.now() + SESSION_MS);
    res.cookie(SESSION_COOKIE, token, { ...cookieOpts, maxAge: SESSION_MS });
  }
  function requireAuth(req, res, next) {
    const sid = readSid(req);
    if (!sid) return res.status(401).json({ error: 'Sign in required.' });
    const row = q.sessionLookup.get(sha256(sid));
    if (!row || row.expires_at < Date.now()) {
      if (row) q.deleteSession.run(row.token_hash);
      return res.status(401).json({ error: 'Sign in required.' });
    }
    req.user = { id: row.id, username: row.username, base_currency: row.base_currency };
    req.sessionHash = row.token_hash;
    next();
  }
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  /* ---------- auth ---------- */
  const DUMMY_HASH = bcrypt.hashSync('000000', 12);

  // A 6-digit PIN has few combinations, so sign-in is also locked after repeated failures
  // (on top of the per-IP limit above). Kept in memory; a restart clears it.
  // Personal app: one account, so one lock for everyone.
  // Attempts still being checked (bcrypt is async) count towards the limit, so firing many
  // requests in parallel cannot slip extra guesses past the lock.
  const fail = { n: 0, until: 0, pending: 0 };
  function lockedFor() {
    if (fail.until && fail.until < Date.now()) { fail.n = 0; fail.until = 0; }
    return fail.until ? fail.until - Date.now() : 0;
  }
  function beginAttempt() {
    if (lockedFor() || fail.n + fail.pending >= MAX_FAILS) return false;
    fail.pending++;
    return true;
  }
  async function checkPin(pin, hash) {
    try { return await bcrypt.compare(pin.slice(0, 200), hash); }
    finally { fail.pending--; }
  }
  function noteFail() {
    if (++fail.n >= MAX_FAILS) { fail.n = 0; fail.until = Date.now() + LOCK_MS; }
  }
  const lockedMsg = { error: 'Too many wrong PINs. Try again in 15 minutes.' };

  // index.html is served with content-hashed asset URLs (?v=<hash>) so a CDN-forced browser
  // cache TTL on .js/.css cannot keep stale assets alive after a deploy.
  const index = versionedIndexHtml(path.join(__dirname, 'public'));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/version', (req, res) => res.json({ build: index.build }));
  app.get('/api/config', (req, res) => res.json({ hubUrl }));

  app.get('/api/auth/status', (req, res) => {
    res.json({ hasUsers: q.userCount.get().n > 0 });
  });

  // Personal use: the first PIN creates the one and only account; after that, registration is closed.
  app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
    if (q.userCount.get().n > 0) return res.status(403).json({ error: 'A PIN is already set up on this server.' });
    const pin = typeof req.body.pin === 'string' ? req.body.pin : '';
    if (!PIN_RE.test(pin)) return res.status(400).json({ error: PIN_MSG });
    const hash = await bcrypt.hash(pin, 12);
    let id;
    try { id = q.insertUser.run(hash).lastInsertRowid; }
    catch (e) { return res.status(409).json({ error: 'A PIN is already set up on this server.' }); }
    startSession(res, Number(id));
    res.status(201).json({ ok: true });
  }));

  app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
    const pin = typeof req.body.pin === 'string' ? req.body.pin : '';
    if (!beginAttempt()) return res.status(429).json(lockedMsg);
    const user = q.theUser.get();
    // An account made before PIN sign-in (pin_set = 0) still signs in once with its old password.
    const legacy = !!user && !user.pin_set;
    // Always run bcrypt so the response time does not reveal whether the PIN was well-formed.
    const match = await checkPin(pin, user ? user.password_hash : DUMMY_HASH);
    const ok = (legacy || PIN_RE.test(pin)) && match;
    if (!user || !ok) {
      noteFail();
      return res.status(401).json({ error: 'Incorrect PIN.' });
    }
    fail.n = 0;
    startSession(res, user.id);
    res.json({ ok: true, needsPin: legacy });
  }));

  app.post('/api/auth/logout', (req, res) => {
    const sid = readSid(req);
    if (sid) q.deleteSession.run(sha256(sid));
    res.clearCookie(SESSION_COOKIE, cookieOpts);
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (req, res) => {
    res.json({
      needsPin: !q.userById.get(req.user.id).pin_set,
      otherSessions: q.countOtherSessions.get(req.user.id, req.sessionHash, Date.now()).n,
    });
  });

  app.post('/api/auth/logout-others', requireAuth, (req, res) => {
    const n = q.deleteOtherSessions.run(req.user.id, req.sessionHash).changes;
    res.json({ ok: true, signedOut: Number(n) });
  });

  app.post('/api/auth/pin', requireAuth, authLimiter, wrap(async (req, res) => {
    const current = typeof req.body.current === 'string' ? req.body.current : '';
    const next = typeof req.body.next === 'string' ? req.body.next : '';
    const user = q.userById.get(req.user.id);
    if (!beginAttempt()) return res.status(429).json(lockedMsg);
    if (!(await checkPin(current, user.password_hash))) {
      noteFail();
      return res.status(400).json({ error: 'Your current PIN is incorrect.' });
    }
    if (!PIN_RE.test(next)) return res.status(400).json({ error: PIN_MSG });
    fail.n = 0;
    q.setPassword.run(await bcrypt.hash(next, 12), user.id);
    q.deleteOtherSessions.run(user.id, req.sessionHash);
    res.json({ ok: true });
  }));

  /* ---------- data ---------- */
  app.get('/api/state', requireAuth, (req, res) => res.json(buildState(req.user.id)));

  // Runs a change in one transaction, re-snapshots today's totals and returns the full state.
  const mutate = (req, res, fn) => {
    const day = clientDay(req);
    const result = db.transaction(() => {
      const r = fn(day);
      if (r && r.status) return r;
      snapshot(req.user.id, day);
      return null;
    })();
    if (result) return res.status(result.status).json({ error: result.error });
    res.json(buildState(req.user.id));
  };

  for (const k of kinds) {
    const url = '/api/' + k.name;
    app.post(url, requireAuth, (req, res) => {
      const day = clientDay(req);
      const v = k.validate(req.body || {}, day);
      if (v.error) return res.status(400).json({ error: v.error });
      mutate(req, res, () => {
        k.q.insert.run(k.params(v.value, { id: crypto.randomUUID(), user_id: req.user.id, updated_on: day }));
      });
    });

    app.put(url + '/:id', requireAuth, (req, res) => {
      const day = clientDay(req);
      const existing = k.q.one.get(req.params.id, req.user.id);
      if (!existing) return res.status(404).json({ error: k.label + ' not found.' });
      const v = k.validate(req.body || {}, day);
      if (v.error) return res.status(400).json({ error: v.error });
      // "Updated" moves only when the money changes, not when a note is edited.
      const minor = toMinor(v.value[k.amount[0]], v.value.currency);
      const changed = minor !== existing[k.amount[1]] || v.value.currency !== existing.currency;
      mutate(req, res, () => {
        k.q.update.run(k.params(v.value, { id: existing.id, user_id: req.user.id, updated_on: changed ? day : existing.updated_on }));
      });
    });

    app.delete(url + '/:id', requireAuth, (req, res) => {
      if (!k.q.one.get(req.params.id, req.user.id)) return res.status(404).json({ error: k.label + ' not found.' });
      mutate(req, res, () => { k.q.del.run(req.params.id, req.user.id); });
    });
  }

  app.put('/api/settings', requireAuth, (req, res) => {
    const base = req.body && req.body.base;
    if (!CURRENCIES.includes(base)) return res.status(400).json({ error: 'Choose a supported currency.' });
    if (base === q.baseOf.get(req.user.id).b) return res.json(buildState(req.user.id));
    mutate(req, res, () => {
      q.setBase.run(base, req.user.id);
      q.clearRates.run(req.user.id);
      q.clearSnapshots.run(req.user.id);
    });
  });

  app.put('/api/rates/:currency', requireAuth, (req, res) => {
    const c = req.params.currency;
    const base = q.baseOf.get(req.user.id).b;
    if (!CURRENCIES.includes(c) || c === base) return res.status(400).json({ error: 'That currency does not need an exchange rate.' });
    const rate = req.body && req.body.rate;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate >= 1e12) return res.status(400).json({ error: 'Enter the rate as a number greater than zero.' });
    mutate(req, res, () => { q.upsertRate.run(req.user.id, c, rate); });
  });

  app.delete('/api/rates/:currency', requireAuth, (req, res) => {
    if (!CURRENCIES.includes(req.params.currency)) return res.status(400).json({ error: 'Choose a supported currency.' });
    mutate(req, res, () => { q.deleteRate.run(req.user.id, req.params.currency); });
  });

  /* ---------- CSV export ---------- */
  function sendCsv(res, name, rows) {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
    res.send('\uFEFF' + csv(rows));
  }
  // Column headers follow the UI language (?lang=id); the cells stay as stored.
  const CSV_HEAD_ID = {
    Bank: 'Bank', 'Account name': 'Nama rekening', Type: 'Jenis', Currency: 'Mata uang', Balance: 'Saldo', 'Last updated': 'Terakhir diperbarui',
    Note: 'Catatan', Name: 'Nama', Category: 'Kategori', 'Estimated value': 'Perkiraan nilai', Acquired: 'Tanggal perolehan',
    'Value last updated': 'Nilai terakhir diperbarui', Lender: 'Pemberi pinjaman', 'Amount owed': 'Jumlah utang', 'Interest % per year': 'Bunga % per tahun',
  };
  for (const k of kinds) {
    app.get('/api/export/' + k.name + '.csv', requireAuth, (req, res) => {
      const head = req.query.lang === 'id' ? k.csv.head.map((x) => CSV_HEAD_ID[x] || x) : k.csv.head;
      sendCsv(res, k.csv.file, [head, ...k.q.list.all(req.user.id).map((r) => k.csv.row(k.out(r)))]);
    });
  }

  /* ---------- full backup & restore ---------- */
  app.get('/api/export/backup.json', requireAuth, (req, res) => {
    const st = buildState(req.user.id);
    const data = { base: st.base, rates: st.rates, history: q.fullHistory.all(req.user.id).map(historyOut) };
    for (const k of kinds) data[k.name] = st[k.name].map(({ id, ...rest }) => rest);
    const day = clientDay(req);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="balance-sheet-backup-${day}.json"` });
    res.send(JSON.stringify({ app: 'balance-sheet', version: 1, exported: new Date().toISOString(), data }, null, 2));
  });

  // Replaces everything with the contents of a backup. Validated up front, applied in one transaction.
  app.post('/api/import', requireAuth, (req, res) => {
    const day = clientDay(req);
    // Any device may have written the backup, including one in a time zone ahead of this one.
    const latest = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10); // the latest day clientDay() accepts
    const b = req.body || {};
    const bad = (error) => res.status(400).json({ error });
    if (b.app !== 'balance-sheet' || b.version !== 1 || !b.data || typeof b.data !== 'object' || Array.isArray(b.data)) return bad('This file is not a Balance Sheet backup.');
    const d = b.data;
    if (!CURRENCIES.includes(d.base)) return bad('The backup has an unsupported base currency.');

    const records = {};
    for (const k of kinds) {
      const list = d[k.name] == null ? [] : d[k.name];
      if (!Array.isArray(list)) return bad(`The ${k.label.toLowerCase()} list in the backup is not valid.`);
      records[k.name] = [];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (!r || typeof r !== 'object') return bad(`${k.label} ${i + 1} in the backup is not valid.`);
        const v = k.validate(r, latest);
        if (v.error) return bad(`${k.label} ${i + 1} in the backup: ${v.error}`);
        const updated = isValidDate(r.updated) && r.updated <= latest ? r.updated : day;
        records[k.name].push({ v: v.value, updated });
      }
    }

    const rates = d.rates == null ? {} : d.rates;
    if (typeof rates !== 'object' || Array.isArray(rates)) return bad('The exchange rates in the backup are not valid.');
    for (const [c, r] of Object.entries(rates)) {
      if (!CURRENCIES.includes(c) || c === d.base || typeof r !== 'number' || !Number.isFinite(r) || r <= 0 || r >= 1e12) {
        return bad(`The ${c} exchange rate in the backup is not valid.`);
      }
    }

    const hist = d.history == null ? [] : d.history;
    if (!Array.isArray(hist)) return bad('The trend history in the backup is not valid.');
    const fin = (n) => typeof n === 'number' && Number.isFinite(n);
    for (const h of hist) {
      if (!h || !isValidDate(h.d) || !fin(h.a) || !fin(h.s) || (h.l != null && !fin(h.l))) return bad('The trend history in the backup is not valid.');
    }

    // Not mutate(): its snapshot of today would add to or overwrite the restored history.
    const uid = req.user.id;
    db.transaction(() => {
      q.setBase.run(d.base, uid);
      q.clearRates.run(uid);
      q.clearSnapshots.run(uid);
      for (const k of kinds) {
        k.q.clear.run(uid);
        for (const r of records[k.name]) k.q.insert.run(k.params(r.v, { id: crypto.randomUUID(), user_id: uid, updated_on: r.updated }));
      }
      for (const [c, r] of Object.entries(rates)) q.upsertRate.run(uid, c, r);
      for (const h of hist) q.upsertSnapshot.run(uid, h.d, h.a, h.s, h.l || 0);
    })();
    res.json(buildState(uid));
  });

  /* ---------- static + errors ---------- */
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.get(['/', '/index.html'], (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(index.html);
  });
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true, index: false }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  app.pruneSessions = () => q.pruneSessions.run(Date.now());
  return app;
}

module.exports = { createApp, versionedIndexHtml, SESSION_COOKIE, CURRENCIES, ACCOUNT_TYPES, ASSET_CATEGORIES, LIABILITY_TYPES };
