(function () {
  'use strict';
  var root = document.getElementById('app');
  var STALE_DAYS = 45;
  var HIGH_RATE = 15;
  var NODEC = { IDR: 1, JPY: 1, KRW: 1 };
  var MASK = '••••••';

  var S = null;
  var opener = null;
  var pendingBase = null;
  var pendingImport = null;
  var range = 'all';
  var view = { account: { sort: 'group', q: '' }, asset: { sort: 'group', q: '' }, debt: { sort: 'group', q: '' } };

  /* ---------- the three record kinds ---------- */
  var K = {
    account: {
      list: 'accounts', api: 'api/accounts', vkey: 'balance', route: 'accounts', icon: 'bank', cls: 'k-a',
      title: 'Bank balances', short: 'Banks', one: 'Account', add: 'Add account', typesKey: 'accountTypes', typeField: 'type',
      group: function (x) { return x.bank || 'Other'; },
      sorts: [['group', 'Group by bank'], ['val', 'Highest balance'], ['old', 'Least recently updated']],
      empty: ['No bank balances yet', 'Add each bank account or e-wallet with its current balance. You record the balance, not transactions.', 'Add your first account'],
      cardEmpty: 'Record each bank account or e-wallet with its current balance.'
    },
    asset: {
      list: 'assets', api: 'api/assets', vkey: 'value', route: 'assets', icon: 'gem', cls: 'k-s',
      title: 'Personal assets', short: 'Assets', one: 'Asset', add: 'Add asset', typesKey: 'assetCategories', typeField: 'category',
      group: function (x) { return x.category || 'Other'; },
      sorts: [['group', 'Group by category'], ['val', 'Highest value'], ['acq_old', 'Oldest acquired'], ['acq_new', 'Newest acquired']],
      empty: ['No assets yet', 'Add property, vehicles, investments, gold or anything else you own, with its acquired date and estimated value.', 'Add your first asset'],
      cardEmpty: 'Record property, vehicles, investments, gold and other valuables.'
    },
    debt: {
      list: 'liabilities', api: 'api/liabilities', vkey: 'balance', route: 'debts', icon: 'card', cls: 'k-d',
      title: 'Debts', short: 'Debts', one: 'Debt', add: 'Add debt', typesKey: 'liabilityTypes', typeField: 'type',
      group: function (x) { return x.type || 'Other'; },
      sorts: [['group', 'Group by type'], ['val', 'Largest balance'], ['rate', 'Highest interest'], ['old', 'Least recently updated']],
      empty: ['No debts recorded', 'Add mortgages, loans, credit cards and pay-later balances so your net worth reflects what you owe.', 'Add your first debt'],
      cardEmpty: 'Record loans, credit cards and mortgages so your net worth is accurate.'
    }
  };
  var KIND_ORDER = ['account', 'asset', 'debt'];

  /* ---------- preferences (stored on this device only) ---------- */
  function pref(k, d) { try { var v = localStorage.getItem('bs.' + k); return v == null ? d : v; } catch (e) { return d; } }
  function setPref(k, v) { try { localStorage.setItem('bs.' + k, v); } catch (e) {} }
  var P = { theme: pref('theme', 'system'), hide: pref('hide', '0') === '1', lock: Number(pref('lock', '0')) || 0 };
  function applyTheme() {
    if (P.theme === 'light' || P.theme === 'dark') document.documentElement.setAttribute('data-theme', P.theme);
    else document.documentElement.removeAttribute('data-theme');
  }
  applyTheme();
  var THEMES = ['system', 'light', 'dark'];
  var THEME_NAMES = { system: 'System', light: 'Light', dark: 'Dark' };
  function setTheme(v) {
    P.theme = v; setPref('theme', v); applyTheme();
    document.querySelectorAll('.theme-btn').forEach(function (b) { b.replaceWith(themeBtn()); });
    if (S && $('nav')) { renderAppearance(); var c = $('chart'); if (c && route() === 'overview') drawChart(c); }
  }
  // Cycles System → Light → Dark, matching the companion app.
  function themeBtn() {
    var t = THEMES.indexOf(P.theme) >= 0 ? P.theme : 'system', next = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
    return h('button', { class: 'iconbtn theme-btn', type: 'button', title: 'Theme: ' + THEME_NAMES[t], 'aria-label': 'Theme: ' + THEME_NAMES[t] + '. Switch to ' + next,
      onclick: function () { setTheme(next); var b = document.querySelector('.theme-btn'); if (b) b.focus(); } },
      icon(t === 'system' ? 'monitor' : t === 'light' ? 'sun' : 'moon'));
  }

  /* ---------- DOM helpers ---------- */
  // Styles are applied through CSSOM (never a style attribute) so the CSP can forbid inline styles.
  function h(tag, attrs) {
    var e = document.createElement(tag), a = attrs || {};
    for (var k in a) {
      var v = a[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (Array.isArray(c)) c.forEach(function (x) { add(e, x); });
    else if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  }
  function $(id) { return document.getElementById(id); }
  function today() { return new Date().toLocaleDateString('en-CA'); }
  function typing(el) { return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable); }

  var NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  var ICONS = {
    plus: 'M12 5v14M5 12h14',
    lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9.5h-13zM12 15v2',
    download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
    upload: 'M12 16V4M7 9l5-5 5 5M4 21h16',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    close: 'M18 6 6 18M6 6l12 12',
    home: 'M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z',
    bank: 'M3 20h18M4.5 9.5h15M6 9.5V17M10 9.5V17M14 9.5V17M18 9.5V17M12 3.5l8.5 5h-17z',
    gem: 'M7 3.5h10l4 5.5-9 11.5L3 9zM3 9h18M12 20.5 8.5 9 12 3.5 15.5 9z',
    card: 'M3 6.5a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM3 10h18M7 15h4',
    sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21M12 3C9.5 5.6 8.3 8.6 8.3 12s1.2 6.4 3.7 9',
    up: 'M4 16l5-5 4 4 7-7M14 8h6v6',
    down: 'M4 8l5 5 4-4 7 7M14 16h6v-6',
    alert: 'M12 9v4M12 16.5h.01M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z',
    eyeoff: 'M3 3l18 18M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.7M6.7 6.7C4 8.4 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.9-1.4M10 10a2.75 2.75 0 0 0 4 4',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20.5 20.5l-4.6-4.6',
    palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7H16a5 5 0 0 0 5-5C21 6.4 17 3 12 3zM7.5 12.5h.01M9.5 8h.01M14.5 8h.01',
    devices: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5V15H4zM2 18.5h20',
    pie: 'M12 3v9h9A9 9 0 1 1 12 3zM15 3.5A9 9 0 0 1 20.5 9H15z'
    , sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
    moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
    monitor: 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4',
    grid: 'M5.5 4h3.5a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-3.5a1.5 1.5 0 0 1-1.5-1.5v-3.5a1.5 1.5 0 0 1 1.5-1.5zM15 4h3.5a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-3.5a1.5 1.5 0 0 1-1.5-1.5v-3.5a1.5 1.5 0 0 1 1.5-1.5zM5.5 13.5h3.5a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-3.5a1.5 1.5 0 0 1-1.5-1.5v-3.5a1.5 1.5 0 0 1 1.5-1.5zM15 13.5h3.5a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-3.5a1.5 1.5 0 0 1-1.5-1.5v-3.5a1.5 1.5 0 0 1 1.5-1.5z'
  };
  function icon(name, cls) {
    var s = svg('svg', { viewBox: '0 0 24 24', class: 'ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false' });
    s.append(svg('path', { d: ICONS[name] }));
    return s;
  }
  function mark(cls) {
    var s = svg('svg', { viewBox: '0 0 64 64', class: 'mark' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
    s.append(svg('rect', { width: 64, height: 64, rx: 16, class: 'mk-bg' }),
      svg('rect', { x: 15, y: 34, width: 8, height: 15, rx: 2, class: 'mk-a' }),
      svg('rect', { x: 28, y: 25, width: 8, height: 24, rx: 2, class: 'mk-a' }),
      svg('rect', { x: 41, y: 15, width: 8, height: 34, rx: 2, class: 'mk-b' }));
    return s;
  }

  function toast(msg, ok) {
    var old = document.querySelector('.toast');
    if (old) old.remove();
    var t = h('div', { class: 'toast' + (ok ? ' ok' : ' err'), role: ok ? 'status' : 'alert' }, icon(ok ? 'check' : 'alert'), h('span', { text: msg }));
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 250); }, 3000);
  }

  function api(method, url, body) {
    return fetch(url, {
      method: method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Client-Date': today() },
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) {}
        if (res.ok) return j;
        var err = new Error((j && j.error) || 'The request failed (' + res.status + ').');
        err.status = res.status;
        throw err;
      });
    }, function () {
      var err = new Error('Cannot reach the server. Check your connection and try again.');
      err.status = 0;
      throw err;
    });
  }

  /* ---------- numbers & dates ---------- */
  function parseNum(s) {
    var t = String(s == null ? '' : s).replace(/[\s,_]/g, '');
    if (t === '' || !/^-?\d*\.?\d+$/.test(t)) return NaN;
    return parseFloat(t);
  }
  function fmt(n, cur, force) {
    if (P.hide && !force) return MASK;
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: NODEC[cur] ? 0 : 2, minimumFractionDigits: NODEC[cur] ? 0 : 2 }).format(n);
    } catch (e) { return cur + ' ' + n; }
  }
  function fmtShort(n, cur) {
    if (P.hide) return MASK;
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 1 }).format(n);
    } catch (e) { return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
  }
  function pct(n) { return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(n); }
  function fmtRate(r) { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(r) + '%'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function toBase(n, cur) {
    if (cur === S.base) return n;
    var r = Number(S.rates[cur]);
    return r > 0 ? n * r : null;
  }
  function sumOf(list, key, miss) {
    var t = 0;
    list.forEach(function (x) {
      var b = toBase(Number(x[key]) || 0, x.currency);
      if (b == null) { if (miss) miss[x.currency] = 1; } else t += b;
    });
    return t;
  }
  function totals() {
    var miss = {};
    var a = sumOf(S.accounts, 'balance', miss), s = sumOf(S.assets, 'value', miss), l = sumOf(S.liabilities, 'balance', miss);
    return { a: a, s: s, l: l, own: a + s, net: a + s - l, miss: Object.keys(miss) };
  }
  function histNet(x) { return x.a + x.s - (x.l || 0); }
  function ago(iso) {
    if (!iso) return { text: '', stale: false };
    var d = Math.round((Date.parse(today()) - Date.parse(iso)) / 86400000);
    if (d <= 0) return { text: 'Updated today', stale: false };
    if (d === 1) return { text: 'Updated yesterday', stale: false };
    return { text: 'Updated ' + d + ' days ago', stale: d > STALE_DAYS };
  }
  function fmtDate(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function held(iso) {
    var a = new Date(iso + 'T00:00:00'), b = new Date(today() + 'T00:00:00');
    if (b < a) return '';
    var m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
    if (b.getDate() < a.getDate()) m -= 1;
    if (m < 1) {
      var d = Math.round((b - a) / 86400000);
      return d + (d === 1 ? ' day' : ' days');
    }
    var y = Math.floor(m / 12), mo = m % 12, out = [];
    if (y) out.push(y + ' yr');
    if (mo) out.push(mo + ' mo');
    return out.join(' ');
  }
  function greeting() {
    var hr = new Date().getHours();
    return hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  }

  /* ---------- boot & auth ---------- */
  // Optional link back to the dashboard this app is served from (HUB_URL on the server).
  // Same markup in every suite app: labelled pill on wide screens, icon-only button on phones (see shared.css).
  var HUB = null;
  function hubLink() {
    return HUB ? h('a', { class: 'iconbtn hublink', href: HUB, title: 'Dashboard', 'aria-label': 'Dashboard' }, icon('grid'), h('span', { class: 'hublink-l', text: 'Dashboard' })) : null;
  }
  function loadState() { return api('GET', 'api/state').then(function (st) { S = st; }); }
  function boot() {
    api('GET', 'api/config').then(function (c) { HUB = (c && c.hubUrl) || null; }, function () {})
      .then(function () { return api('GET', 'api/me'); })
      .then(function (me) {
        if (me.needsPin) return showSetPin(null);
        return loadState().then(showApp);
      }).catch(function (e) {
        if (e.status === 401) showAuth(''); else showFatal(e);
      });
  }
  function authShell() {
    closeEditor(true);
    root.textContent = '';
    var card = h('div', { class: 'auth' });
    root.append(h('div', { class: 'auth-wrap' },
      h('div', { class: 'auth-art', 'aria-hidden': 'true' },
        h('div', { class: 'art-card a1' }), h('div', { class: 'art-card a2' }),
        h('div', { class: 'art-copy' }, h('p', { class: 'eyebrow', text: 'Private · Self-hosted' }),
          h('p', { class: 'art-title' }, h('span', { text: 'Everything you own and owe,' }), h('span', { text: 'on one quiet page.' })))),
      h('main', { class: 'auth-pane' },
        h('div', { class: 'auth-top' },
          h('div', { class: 'brand' }, mark(), h('span', { class: 'wordmark' }, 'Balance', h('em', { text: 'Sheet' }))),
          h('div', { class: 'auth-tools' }, hubLink(), themeBtn())),
        card,
        h('p', { class: 'auth-foot' }, icon('lock'), 'Your data stays on your own server.'))));
    return card;
  }
  function showFatal(e) {
    var card = authShell();
    card.append(h('div', { class: 'auth-head' }, h('h1', { text: 'Something went wrong' }), h('p', { class: 'warnline', text: e.message })),
      h('button', { class: 'btn primary block', type: 'button', onclick: boot, text: 'Try again' }));
  }
  function sessionExpired() {
    S = null;
    showAuth('Your session ended. Sign in again to continue.');
  }

  // Numeric keypad on phones; digits only are accepted for new PINs (sign-in also takes a legacy password).
  function pinInput(id, ac, max, big) {
    return h('input', { type: 'password', id: id, class: big ? 'pin' : null, placeholder: big ? '••••••' : null, inputmode: 'numeric', autocomplete: ac, maxlength: max, required: true, spellcheck: 'false' });
  }
  function isPin(v) { return /^\d{6}$/.test(v); }

  // Shown once for accounts created before PIN sign-in: choose a PIN, then continue.
  function showSetPin(oldCred) {
    var err = h('p', { class: 'warnline', 'aria-live': 'polite' });
    var cur = oldCred === null ? h('input', { type: 'password', id: 'sp-cur', autocomplete: 'current-password', required: true }) : null;
    var n1 = pinInput('sp-new', 'new-password', 6, true), n2 = pinInput('sp-new2', 'new-password', 6, true);
    var btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Save PIN', icon('arrow'));
    var form = h('form', { class: 'stack', novalidate: true },
      cur ? field('Old password', 'sp-cur', cur) : null,
      field('New PIN', 'sp-new', n1),
      field('Confirm PIN', 'sp-new2', n2),
      err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.textContent = '';
      if (!isPin(n1.value)) { err.textContent = 'Use a PIN of exactly 6 digits.'; n1.focus(); return; }
      if (n1.value !== n2.value) { err.textContent = 'The two PINs do not match.'; n2.focus(); return; }
      btn.disabled = true;
      api('POST', 'api/auth/pin', { current: cur ? cur.value : oldCred, next: n1.value })
        .then(function () { return loadState(); }).then(showApp)
        .catch(function (e) { err.textContent = e.message; btn.disabled = false; });
    });
    var card = authShell();
    card.append(h('div', { class: 'auth-head' }, h('h1', { text: 'Choose your PIN' }),
      h('p', { class: 'hint', text: 'Sign-in now uses a 6-digit PIN instead of a password. Set one to continue.' })), form);
    (cur || n1).focus();
  }

  function showAuth(note) {
    api('GET', 'api/auth/status').then(function (st) {
      var isReg = !st.hasUsers;
      var err = h('p', { class: 'warnline', 'aria-live': 'polite' });
      var pw = pinInput('auth-pw', isReg ? 'new-password' : 'current-password', isReg ? 6 : 200, true);
      var pw2 = isReg ? pinInput('auth-pw2', 'new-password', 6, true) : null;
      var btn = h('button', { class: 'btn primary block', type: 'submit' }, isReg ? 'Save PIN' : 'Unlock', icon('arrow'));
      var form = h('form', { class: 'stack', novalidate: true },
        field(isReg ? 'New PIN' : 'PIN', 'auth-pw', pw),
        isReg ? field('Confirm PIN', 'auth-pw2', pw2) : null,
        err, btn);
      // Sign in as soon as six digits are typed.
      if (!isReg) pw.addEventListener('input', function () { if (isPin(pw.value) && !btn.disabled) form.requestSubmit(); });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        err.textContent = '';
        if (isReg && !isPin(pw.value)) { err.textContent = 'Use a PIN of exactly 6 digits.'; pw.focus(); return; }
        if (isReg && pw.value !== pw2.value) { err.textContent = 'The two PINs do not match.'; pw2.focus(); return; }
        if (!pw.value) { err.textContent = 'Enter your PIN.'; pw.focus(); return; }
        btn.disabled = true;
        api('POST', isReg ? 'api/auth/register' : 'api/auth/login', { pin: pw.value })
          .then(function (r) {
            if (r && r.needsPin) return showSetPin(pw.value);
            return loadState().then(showApp);
          })
          .catch(function (e) { err.textContent = e.message; btn.disabled = false; pw.value = ''; pw.focus(); });
      });
      var card = authShell();
      add(card, [
        h('div', { class: 'auth-head' },
          h('h1', { text: isReg ? 'Create your PIN' : 'Welcome back' }),
          h('p', { class: 'hint', text: isReg ? 'Choose a 6-digit PIN to protect your data.' : 'Enter your 6-digit PIN to unlock.' })),
        note ? h('p', { class: 'notice' }, icon('lock'), h('span', { text: note })) : null,
        form]);
      pw.focus();
    }).catch(showFatal);
  }

  function signOut(note) {
    var msg = typeof note === 'string' ? note : '';
    S = null;
    api('POST', 'api/auth/logout', {}).then(function () { history.replaceState(null, '', location.pathname); showAuth(msg); }, function () { showAuth(msg); });
  }

  /* ---------- auto-lock after inactivity ---------- */
  var lastActive = Date.now();
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
    window.addEventListener(ev, function () { lastActive = Date.now(); }, { passive: true });
  });
  function checkIdle() {
    if (!S || !P.lock || !$('nav')) return;
    if (Date.now() - lastActive > P.lock * 60000) signOut('Locked after ' + plural(P.lock, 'minute', 'minutes') + ' without activity.');
  }
  setInterval(checkIdle, 15000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkIdle(); });

  /* ---------- app shell ---------- */
  var ROUTES = [
    { id: 'overview', label: 'Overview', icon: 'home' },
    { id: 'accounts', label: 'Banks', long: 'Bank balances', icon: 'bank', kind: 'account' },
    { id: 'assets', label: 'Assets', long: 'Personal assets', icon: 'gem', kind: 'asset' },
    { id: 'debts', label: 'Debts', icon: 'card', kind: 'debt' },
    { id: 'settings', label: 'Settings', icon: 'sliders' }
  ];

  function showApp() {
    root.textContent = '';
    var privacyBtn = function () {
      return h('button', { class: 'iconbtn privacy-btn', type: 'button', onclick: togglePrivacy, 'aria-pressed': P.hide ? 'true' : 'false', title: P.hide ? 'Show amounts' : 'Hide amounts', 'aria-label': 'Hide amounts' }, icon(P.hide ? 'eyeoff' : 'eye'));
    };
    root.append(h('div', { class: 'shell' + (P.hide ? ' is-private' : '') },
      h('aside', { class: 'side' },
        h('a', { class: 'brand', href: '#overview', 'aria-label': 'Balance Sheet, overview' }, mark(), h('span', { class: 'wordmark' }, 'Balance', h('em', { text: 'Sheet' }))),
        h('nav', { class: 'navlist', id: 'nav', 'aria-label': 'Pages' }),
        h('div', { class: 'tools' },
          hubLink(),
          themeBtn(),
          privacyBtn(),
          h('button', { class: 'iconbtn', type: 'button', onclick: function () { signOut(''); }, title: 'Lock', 'aria-label': 'Lock and sign out' }, icon('lock')))),
      h('main', { class: 'content' },
        h('div', { class: 'banner', id: 'banner', role: 'alert', hidden: true }),
        h('div', { class: 'view', id: 'v-overview' },
          h('header', { class: 'pagehead' }, h('div', {}, h('p', { class: 'sub', id: 'greet' }), h('h1', { text: 'Overview' }))),
          h('section', { class: 'hero', id: 'summary', 'aria-label': 'Net worth' }),
          h('p', { class: 'notice-bar', id: 'ov-note', role: 'status', hidden: true }),
          h('div', { class: 'cards', id: 'cards' }),
          h('div', { class: 'insights', id: 'insights' })),
        h('div', { class: 'view', id: 'v-accounts', hidden: true }, h('header', { class: 'pagehead', id: 'h-account' }), h('section', { class: 'panel', id: 'p-account' })),
        h('div', { class: 'view', id: 'v-assets', hidden: true }, h('header', { class: 'pagehead', id: 'h-asset' }), h('section', { class: 'panel', id: 'p-asset' })),
        h('div', { class: 'view', id: 'v-debts', hidden: true }, h('header', { class: 'pagehead', id: 'h-debt' }), h('section', { class: 'panel', id: 'p-debt' })),
        h('div', { class: 'view settings-view', id: 'v-settings', hidden: true },
          h('header', { class: 'pagehead' }, h('div', {}, h('p', { class: 'sub', text: 'Appearance, currency, backup and security' }), h('h1', { text: 'Settings' }))),
          h('section', { class: 'section', id: 'appearance' }),
          h('section', { class: 'section', id: 'settings' }),
          h('section', { class: 'section', id: 'export' }),
          h('section', { class: 'section', id: 'security' }))),
      h('nav', { class: 'bottom', id: 'nav-b', 'aria-label': 'Pages' }),
      h('div', { id: 'layer' })));
    lastActive = Date.now();
    renderSecurity();
    render();
  }

  function togglePrivacy() {
    P.hide = !P.hide;
    setPref('hide', P.hide ? '1' : '0');
    document.querySelectorAll('.privacy-btn').forEach(function (b) {
      b.setAttribute('aria-pressed', P.hide ? 'true' : 'false');
      b.title = P.hide ? 'Show amounts' : 'Hide amounts';
      b.textContent = '';
      b.append(icon(P.hide ? 'eyeoff' : 'eye'));
    });
    var sh = document.querySelector('.shell');
    if (sh) sh.classList.toggle('is-private', P.hide);
    render();
  }

  function banner(msg) {
    var el = $('banner');
    if (!el) return;
    el.textContent = '';
    if (msg) el.append(icon('alert'), h('span', { text: msg }));
    el.hidden = !msg;
  }
  function mutate(p, okMsg) {
    banner('');
    return p.then(function (st) {
      S = st;
      render();
      if (okMsg) toast(okMsg, true);
    }, function (e) {
      if (e.status === 401) return sessionExpired();
      banner(e.message);
      render();
    });
  }

  function route() {
    var r = location.hash.replace('#', '');
    if (r === 'account') return 'settings'; // old link
    return ROUTES.some(function (x) { return x.id === r; }) ? r : 'overview';
  }
  function routeKind() { var r = route(); for (var k in K) if (K[k].route === r) return k; return null; }
  function applyRoute() {
    var r = route();
    ROUTES.forEach(function (n) { var v = $('v-' + n.id); if (v) v.hidden = n.id !== r; });
    var c = $('chart'); if (c && r === 'overview') drawChart(c);
    var t = ROUTES.filter(function (x) { return x.id === r; })[0];
    document.title = (t && r !== 'overview' ? (t.long || t.label) + ' · ' : '') + 'Balance Sheet';
  }
  window.addEventListener('hashchange', function () {
    if (!S || !$('nav')) return;
    closeEditor(true);
    pendingBase = null;
    pendingImport = null;
    banner('');
    render();
    window.scrollTo(0, 0);
  });
  var rz = null;
  window.addEventListener('resize', function () {
    clearTimeout(rz);
    rz = setTimeout(function () { var c = $('chart'); if (c && S && route() === 'overview') drawChart(c); }, 80);
  });

  // Keyboard: "n" adds a record on a list page, "/" jumps to search.
  document.addEventListener('keydown', function (e) {
    if (!S || !$('nav') || e.metaKey || e.ctrlKey || e.altKey || typing(document.activeElement) || document.body.classList.contains('modal-open')) return;
    var k = routeKind();
    if (e.key === 'n' && k) { e.preventDefault(); openEditor(k, null, document.activeElement); }
    else if (e.key === '/' && k) { var s = $('q-' + k); if (s) { e.preventDefault(); s.focus(); } }
  });

  function render() {
    if (!S || !$('nav')) return;
    renderNav(); renderSummary(); renderCards(); renderInsights();
    KIND_ORDER.forEach(renderPanel);
    renderAppearance(); renderSettings(); renderExport();
    applyRoute();
  }

  function renderNav() {
    var r = route();
    [['nav', true], ['nav-b', false]].forEach(function (n) {
      var el = $(n[0]);
      el.textContent = '';
      ROUTES.forEach(function (t) {
        var count = t.kind ? S[K[t.kind].list].length : 0;
        el.append(h('a', { href: '#' + t.id, 'aria-current': r === t.id ? 'page' : null },
          icon(t.icon), h('span', { class: 'lbl', text: n[1] ? (t.long || t.label) : t.label }),
          n[1] && count ? h('span', { class: 'n', text: String(count) }) : null));
      });
    });
  }

  /* ---------- overview ---------- */
  var RANGES = [['1m', '1M', 31], ['3m', '3M', 92], ['1y', '1Y', 366], ['all', 'All', 0]];
  function rangedHistory() {
    var days = RANGES.filter(function (x) { return x[0] === range; })[0][2];
    if (!days) return S.history;
    var from = new Date(Date.parse(today() + 'T00:00:00') - days * 86400000).toLocaleDateString('en-CA');
    return S.history.filter(function (x) { return x.d >= from; });
  }

  function renderSummary() {
    var el = $('summary'), t = totals();
    el.textContent = '';
    $('greet').textContent = greeting() + ' · ' + new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var H = rangedHistory(), delta;
    if (H.length >= 2) {
      var first = histNet(H[0]), d = t.net - first;
      delta = h('p', { class: 'delta ' + (d >= 0 ? 'up' : 'dn') }, icon(d >= 0 ? 'up' : 'down'),
        h('span', { class: 'num', text: P.hide ? MASK : (d >= 0 ? '+' : '') + fmt(d, S.base) }),
        first && !P.hide ? h('span', { class: 'pc', text: '(' + (d >= 0 ? '+' : '') + pct(d / Math.abs(first)) + ')' }) : null,
        h('span', { class: 'since', text: 'since ' + fmtDate(H[0].d) }));
    } else {
      delta = h('p', { class: 'delta flat' }, h('span', { class: 'since', text: S.history.length >= 2 ? 'Not enough history in this range yet' : 'Change appears once you have saved on two different days' }));
    }
    var seg = h('div', { class: 'range', role: 'group', 'aria-label': 'Trend range' }, RANGES.map(function (x) {
      return h('button', { type: 'button', 'aria-pressed': range === x[0] ? 'true' : 'false', onclick: function () { range = x[0]; renderSummary(); drawChart($('chart')); var b = document.querySelector('.range [aria-pressed="true"]'); if (b) b.focus(); }, text: x[1] });
    }));
    el.append(
      h('div', { class: 'hero-top' },
        h('div', { class: 'hero-main' },
          h('p', { class: 'eyebrow', text: 'Net worth · ' + S.base }),
          h('p', { class: 'net num', text: fmt(t.net, S.base) }),
          delta),
        S.history.length >= 2 ? seg : null),
      h('div', { class: 'chart', id: 'chart' }));

    // What you own vs what you owe.
    var scale = Math.max(t.own, t.l, 0);
    function bar(parts) {
      var b = h('div', { class: 'bar' });
      parts.forEach(function (p) { var sp = h('span', { class: p[0] }); sp.style.width = (scale > 0 ? Math.max(0, p[1]) / scale * 100 : 0) + '%'; b.append(sp); });
      return b;
    }
    function stat(cls, label, v, sub) {
      return h('div', { class: 'stat' }, h('span', { class: 'k' }, h('i', { class: cls }), label), h('span', { class: 'v num', text: fmt(v, S.base) }), sub ? h('span', { class: 's', text: sub }) : null);
    }
    var ownSafe = Math.max(0, t.a) + Math.max(0, t.s);
    el.append(h('div', { class: 'sheet-split' },
      h('div', { class: 'side-col' },
        h('div', { class: 'col-head' }, h('span', { text: 'You own' }), h('span', { class: 'num', text: fmt(t.own, S.base) })),
        bar([['a', t.a], ['s', t.s]]),
        h('div', { class: 'stats' },
          stat('a', 'Cash & bank', t.a, ownSafe > 0 ? pct(Math.max(0, t.a) / ownSafe) : null),
          stat('s', 'Assets', t.s, ownSafe > 0 ? pct(Math.max(0, t.s) / ownSafe) : null))),
      h('div', { class: 'side-col' },
        h('div', { class: 'col-head' }, h('span', { text: 'You owe' }), h('span', { class: 'num', text: fmt(t.l, S.base) })),
        bar([['l', t.l]]),
        h('div', { class: 'stats' },
          stat('l', 'Debts', t.l, t.own > 0 && t.l > 0 ? pct(t.l / t.own) + ' of what you own' : t.l > 0 ? null : 'Debt free')))));

    var note = $('ov-note');
    note.textContent = '';
    note.hidden = !t.miss.length;
    if (t.miss.length) {
      note.append(icon('alert'),
        h('span', {}, 'No exchange rate for ' + t.miss.join(', ') + '. Those records are left out of the totals. ',
          h('a', { href: '#settings', text: 'Set rates' })));
    }
  }

  function renderCards() {
    var el = $('cards');
    el.textContent = '';
    var t = totals();
    el.append(
      overviewCard('account', t.a, function () {
        var banks = {}, stale = 0;
        S.accounts.forEach(function (x) { banks[x.bank] = 1; if (ago(x.updated).stale) stale++; });
        return [S.accounts.length ? plural(S.accounts.length, 'account', 'accounts') + ' at ' + plural(Object.keys(banks).length, 'bank', 'banks') : 'No accounts yet',
          stale ? plural(stale, 'balance', 'balances') + ' older than ' + STALE_DAYS + ' days' : null];
      }),
      overviewCard('asset', t.s, function () {
        var noAcq = S.assets.filter(function (x) { return !x.acquired; }).length;
        return [S.assets.length ? plural(S.assets.length, 'asset', 'assets') : 'No assets yet', noAcq ? plural(noAcq, 'asset has', 'assets have') + ' no acquired date' : null];
      }),
      overviewCard('debt', t.l, function () {
        var hi = S.liabilities.filter(function (x) { return x.interest != null && x.interest >= HIGH_RATE; }).length;
        return [S.liabilities.length ? plural(S.liabilities.length, 'debt', 'debts') : 'Nothing owed', hi ? plural(hi, 'debt', 'debts') + ' at ' + HIGH_RATE + '%+ interest' : null];
      }));
  }
  function overviewCard(kind, total, info) {
    var k = K[kind], list = S[k.list], meta = info();
    var top = sortList(kind, list, 'val').slice(0, 3);
    return h('article', { class: 'card ' + k.cls },
      h('div', { class: 'card-head' },
        h('span', { class: 'chip-ic' }, icon(k.icon)),
        h('div', {}, h('h2', { text: k.title }), h('p', { class: 'hint', text: meta[0] }))),
      h('p', { class: 'big num', text: fmt(total, S.base) }),
      meta[1] ? h('p', { class: 'flag' }, icon('alert'), meta[1]) : null,
      top.length
        ? h('ul', { class: 'mini' }, top.map(function (x) {
            var v = Number(x[k.vkey]) || 0, b = toBase(v, x.currency);
            return h('li', {},
              h('span', { class: 'mini-t', text: kind === 'account' ? (x.name ? x.bank + ' · ' + x.name : x.bank) : x.name }),
              h('span', { class: 'num', text: b == null ? fmt(v, x.currency) : fmtShort(b, S.base) }));
          }))
        : h('p', { class: 'empty-note', text: k.cardEmpty }),
      h('div', { class: 'card-foot' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), k.add),
        list.length ? h('a', { class: 'textlink', href: '#' + k.route }, 'View all', icon('arrow')) : null));
  }

  function renderInsights() {
    var el = $('insights');
    el.textContent = '';
    var t = totals();

    // Allocation of what you own: cash plus each asset category.
    var groups = [];
    if (t.a > 0) groups.push({ g: 'Cash & bank', v: t.a, c: 'a' });
    var cat = {};
    S.assets.forEach(function (x) { var b = toBase(Number(x.value) || 0, x.currency); if (b != null && b > 0) cat[x.category] = (cat[x.category] || 0) + b; });
    Object.keys(cat).forEach(function (c) { groups.push({ g: c, v: cat[c], c: 's' }); });
    groups.sort(function (p, q) { return q.v - p.v; });
    var gt = groups.reduce(function (s, x) { return s + x.v; }, 0);
    var alloc = h('article', { class: 'card insight' },
      h('div', { class: 'card-head' }, h('span', { class: 'chip-ic neutral' }, icon('pie')),
        h('div', {}, h('h2', { text: 'Where your money is' }), h('p', { class: 'hint', text: 'Share of everything you own' }))),
      groups.length
        ? h('ul', { class: 'alloc-list' }, groups.slice(0, 7).map(function (x) {
            var fill = h('span', { class: 'fill ' + x.c });
            fill.style.width = (x.v / gt * 100) + '%';
            return h('li', {},
              h('div', { class: 'al-row' }, h('span', { class: 'al-t', text: x.g }), h('span', { class: 'al-v num' }, h('span', { text: fmtShort(x.v, S.base) }), h('b', { text: pct(x.v / gt) }))),
              h('span', { class: 'track' }, fill));
          }))
        : h('p', { class: 'empty-note', text: 'Add balances and assets to see how your wealth is spread.' }));

    // Things worth a look.
    var items = [];
    var stale = S.accounts.concat(S.liabilities).filter(function (x) { return ago(x.updated).stale; }).length;
    if (t.miss.length) items.push(['globe', 'Set exchange rates for ' + t.miss.join(', '), 'Those records are not in your totals yet.', '#settings']);
    if (stale) items.push(['alert', plural(stale, 'balance', 'balances') + ' not updated in ' + STALE_DAYS + '+ days', 'Refresh them so your net worth stays accurate.', '#accounts']);
    var hi = S.liabilities.filter(function (x) { return x.interest != null && x.interest >= HIGH_RATE; });
    if (hi.length) items.push(['card', plural(hi.length, 'debt', 'debts') + ' at ' + HIGH_RATE + '% interest or more', 'Paying these down first usually saves the most.', '#debts']);
    var noAcq = S.assets.filter(function (x) { return !x.acquired; }).length;
    if (noAcq) items.push(['gem', plural(noAcq, 'asset', 'assets') + ' without an acquired date', 'Adding it shows how long you have held them.', '#assets']);
    if (t.a > 0 && t.l > 0 && t.a < t.l * 0.1) items.push(['bank', 'Cash covers less than 10% of your debts', 'Consider keeping an emergency buffer.', '#accounts']);

    var att = h('article', { class: 'card insight' },
      h('div', { class: 'card-head' }, h('span', { class: 'chip-ic neutral' }, icon(items.length ? 'alert' : 'check')),
        h('div', {}, h('h2', { text: 'Worth a look' }), h('p', { class: 'hint', text: items.length ? plural(items.length, 'suggestion', 'suggestions') : 'Everything looks up to date' }))),
      items.length
        ? h('ul', { class: 'todo' }, items.map(function (x) {
            return h('li', {}, h('a', { href: x[3] }, h('span', { class: 'td-ic' }, icon(x[0])),
              h('span', { class: 'td-b' }, h('span', { class: 'td-t', text: x[1] }), h('span', { class: 'td-s', text: x[2] })), icon('arrow', 'go')));
          }))
        : h('p', { class: 'all-good' }, icon('check'), 'Your balances are fresh, rates are set and nothing needs attention.'));
    el.append(alloc, att);
  }

  function drawChart(el) {
    if (!el) return;
    el.textContent = '';
    var H = rangedHistory();
    if (H.length < 2) {
      el.append(h('div', { class: 'chart-empty' }, icon('up'), h('span', { text: S.history.length >= 2 ? 'Not enough saved days in this range. Try a longer range.' : 'Your net worth trend appears here once you have saved on two different days.' })));
      return;
    }
    var W = Math.max(260, el.clientWidth || 600), Ht = W < 520 ? 120 : 160, pl = 0, pr = 6, pt = 14, pb = 24;
    var vals = H.map(histNet);
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    if (mx === mn) { mx += Math.abs(mx) * 0.05 || 1; mn -= Math.abs(mn) * 0.05 || 1; }
    var span = mx - mn, lo = mn - span * 0.15, hi = mx + span * 0.1;
    var t0 = Date.parse(H[0].d), t1 = Date.parse(H[H.length - 1].d);
    function X(d) { return pl + (Date.parse(d) - t0) / (t1 - t0) * (W - pl - pr); }
    function Y(v) { return pt + (hi - v) / (hi - lo) * (Ht - pt - pb); }
    var s = svg('svg', { width: W, height: Ht, viewBox: '0 0 ' + W + ' ' + Ht, role: 'img', 'aria-label': 'Net worth from ' + fmtDate(H[0].d) + ' to ' + fmtDate(H[H.length - 1].d) });
    var defs = svg('defs', {}), grad = svg('linearGradient', { id: 'cg', x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(svg('stop', { offset: '0%', class: 'g0' }), svg('stop', { offset: '100%', class: 'g1' }));
    defs.append(grad);
    s.append(defs);
    [mx, mn].forEach(function (v) {
      var y = Y(v);
      s.append(svg('line', { class: 'grid', x1: 0, x2: W, y1: y, y2: y }));
      var tx = svg('text', { class: 'lbl ylbl', x: W - 2, y: y - 5, 'text-anchor': 'end' });
      tx.textContent = fmtShort(v, S.base);
      s.append(tx);
    });
    var pts = H.map(function (x, i) { return [X(x.d), Y(vals[i])]; });
    var line = 'M' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' L');
    var area = line + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (Ht - pb) + ' L' + pts[0][0].toFixed(1) + ' ' + (Ht - pb) + ' Z';
    s.append(svg('path', { class: 'area', d: area }), svg('path', { class: 'line', d: line }));
    function lab(d, x, anchor) {
      var tx = svg('text', { class: 'lbl', x: x, y: Ht - 6, 'text-anchor': anchor });
      tx.textContent = fmtDate(d);
      s.append(tx);
    }
    lab(H[0].d, 0, 'start'); lab(H[H.length - 1].d, W, 'end');
    var cross = svg('line', { class: 'cross', y1: pt, y2: Ht - pb, x1: 0, x2: 0, opacity: 0 });
    var dot = svg('circle', { class: 'dot', cx: pts[pts.length - 1][0], cy: pts[pts.length - 1][1], r: 4.5 });
    s.append(cross, dot);
    var tip = h('div', { class: 'tip', hidden: true });
    s.addEventListener('pointermove', function (ev) {
      var r = s.getBoundingClientRect(), x = (ev.clientX - r.left) * (W / r.width), best = 0;
      for (var i = 1; i < pts.length; i++) if (Math.abs(pts[i][0] - x) < Math.abs(pts[best][0] - x)) best = i;
      var p = pts[best];
      cross.setAttribute('x1', p[0]); cross.setAttribute('x2', p[0]); cross.setAttribute('opacity', 1);
      dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]);
      tip.textContent = '';
      var hh = H[best];
      tip.append(h('span', { class: 'td', text: fmtDate(hh.d) }), h('span', { class: 'tv num', text: fmt(vals[best], S.base) }),
        h('span', { class: 'tb' }, h('span', { text: 'Own ' + fmtShort(hh.a + hh.s, S.base) }), h('span', { text: 'Owe ' + fmtShort(hh.l || 0, S.base) })));
      tip.hidden = false;
      var left = p[0] / W * r.width;
      tip.style.left = Math.min(Math.max(left, 90), r.width - 90) + 'px';
    });
    s.addEventListener('pointerleave', function () {
      tip.hidden = true;
      cross.setAttribute('opacity', 0);
      var p = pts[pts.length - 1];
      dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]);
    });
    el.append(s, tip);
  }

  /* ---------- lists ---------- */
  function sortList(kind, list, m) {
    var k = K[kind], a = list.slice();
    function bv(x) { var b = toBase(Number(x[k.vkey]) || 0, x.currency); return b == null ? 0 : b; }
    if (m === 'old') a.sort(function (p, q) { return p.updated < q.updated ? -1 : p.updated > q.updated ? 1 : 0; });
    else if (m === 'rate') a.sort(function (p, q) { return (q.interest == null ? -1 : q.interest) - (p.interest == null ? -1 : p.interest) || bv(q) - bv(p); });
    else if (m === 'acq_old' || m === 'acq_new') {
      a.sort(function (p, q) {
        if (!p.acquired && !q.acquired) return bv(q) - bv(p);
        if (!p.acquired) return 1;
        if (!q.acquired) return -1;
        var c = p.acquired < q.acquired ? -1 : p.acquired > q.acquired ? 1 : 0;
        return m === 'acq_old' ? c : -c;
      });
    } else a.sort(function (p, q) { return bv(q) - bv(p); });
    return a;
  }
  function matches(x, q) {
    if (!q) return true;
    q = q.toLowerCase();
    return ['bank', 'name', 'type', 'category', 'lender', 'note', 'currency'].some(function (f) { return x[f] && String(x[f]).toLowerCase().indexOf(q) >= 0; });
  }

  function rowFor(kind, x, grouped) {
    var k = K[kind], v = Number(x[k.vkey]) || 0, b = toBase(v, x.currency), a = ago(x.updated);
    var title, sub, midA = null, midB, stale = a.stale;
    if (kind === 'account') {
      title = x.name || x.type;
      sub = grouped ? (x.name ? x.type : '') : (x.name ? x.bank + ' · ' + x.type : x.bank);
      midB = a.text;
    } else if (kind === 'asset') {
      var hd = x.acquired ? held(x.acquired) : '';
      title = x.name; sub = grouped ? '' : x.category; stale = false;
      midA = x.acquired ? fmtDate(x.acquired) : null;
      midB = x.acquired ? (hd ? 'Held ' + hd : '') : 'Acquired date not set';
    } else {
      title = x.name;
      sub = [x.lender, grouped ? '' : x.type].filter(Boolean).join(' · ');
      midA = x.interest != null ? fmtRate(x.interest) + ' a year' : null;
      midB = a.text;
    }
    var narrow = [sub, midA, midB].filter(Boolean).join(' · ');
    var hot = kind === 'debt' && x.interest != null && x.interest >= HIGH_RATE;
    return h('button', { class: 'row', type: 'button', 'aria-label': 'Edit ' + title + (kind === 'account' ? ' at ' + x.bank : ''), onclick: function (ev) { openEditor(kind, x, ev.currentTarget); } },
      h('span', { class: 'main' },
        h('span', { class: 't', text: title }),
        sub ? h('span', { class: 'm wide', text: sub }) : null,
        h('span', { class: 'm narrow' + (stale ? ' stale' : '') }, stale ? icon('alert') : null, narrow)),
      h('span', { class: 'mid' },
        midA ? h('span', { class: 'd' + (hot ? ' hot' : ''), text: midA }) : null,
        h('span', { class: 'm' + (stale ? ' stale' : '') }, stale ? icon('alert') : null, midB)),
      h('span', { class: 'amt' },
        h('span', { class: 'num' + (v < 0 ? ' neg' : '') + (kind === 'debt' ? ' owe' : ''), text: fmt(v, x.currency) }),
        x.currency !== S.base ? h('span', { class: 'eq num', text: b == null ? 'No rate set' : '≈ ' + fmt(b, S.base) }) : null));
  }

  function renderPanel(kind) {
    var k = K[kind], el = $('p-' + kind), list = S[k.list], st = view[kind];
    el.textContent = '';
    var total = sumOf(list, k.vkey);
    // Page header matches the companion app: summary line, title, primary action.
    var head = $('h-' + kind);
    head.textContent = '';
    head.append(h('div', {},
        h('p', { class: 'sub' }, phSub(kind, list) + ' · Total ', h('span', { class: 'num', text: fmt(total, S.base) })),
        h('h1', { text: k.title })),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn primary', type: 'button', title: k.add + ' (N)', onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), k.add)));
    if (!list.length) {
      el.append(h('div', { class: 'empty' },
        h('span', { class: 'chip-ic lg ' + k.cls }, icon(k.icon)),
        h('h3', { text: k.empty[0] }), h('p', { text: k.empty[1] }),
        h('button', { class: 'btn primary', type: 'button', onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), k.empty[2])));
      return;
    }
    var sel = h('select', { id: 'sort-' + kind, 'aria-label': 'Sort' }, k.sorts.map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    sel.value = st.sort;
    sel.addEventListener('change', function () { st.sort = sel.value; renderBody(kind); });
    var qIn = h('input', { type: 'search', id: 'q-' + kind, placeholder: 'Search ' + k.title.toLowerCase(), 'aria-label': 'Search ' + k.title.toLowerCase(), value: st.q, autocomplete: 'off', spellcheck: 'false' });
    qIn.addEventListener('input', function () { st.q = qIn.value.trim(); renderBody(kind); });
    qIn.addEventListener('keydown', function (e) { if (e.key === 'Escape' && qIn.value) { e.stopPropagation(); qIn.value = ''; st.q = ''; renderBody(kind); } });
    el.append(h('div', { class: 'listbar' },
      h('label', { class: 'searchbox' }, icon('search'), qIn, h('kbd', { text: '/' })),
      list.length > 1 ? h('label', { class: 'select' }, h('span', { class: 'sr', text: 'Sort' }), sel) : null));
    el.append(h('div', { class: 'ledger', id: 'body-' + kind }));
    renderBody(kind);
  }
  function phSub(kind, list) {
    var s = plural(list.length, 'entry', 'entries');
    if (kind === 'asset') { var na = list.filter(function (x) { return !x.acquired; }).length; if (na) s += ' · ' + na + ' without acquired date'; }
    if (kind === 'debt' && list.length) {
      var w = 0, tot = 0;
      list.forEach(function (x) { var b = toBase(Number(x.balance) || 0, x.currency); if (b != null && x.interest != null) { w += b * x.interest; tot += b; } });
      if (tot > 0) s += ' · average interest ' + fmtRate(Math.round(w / tot * 100) / 100);
    }
    return s;
  }
  function renderBody(kind) {
    var k = K[kind], body = $('body-' + kind), st = view[kind];
    if (!body) return;
    body.textContent = '';
    var list = S[k.list].filter(function (x) { return matches(x, st.q); });
    var total = sumOf(S[k.list], k.vkey);
    if (!list.length) {
      body.append(h('p', { class: 'no-match' }, 'Nothing matches “' + st.q + '”. ', h('button', { class: 'linkbtn', type: 'button', onclick: function () { st.q = ''; var qi = $('q-' + kind); if (qi) { qi.value = ''; qi.focus(); } renderBody(kind); }, text: 'Clear search' })));
      return;
    }
    body.append(h('div', { class: 'colhead', 'aria-hidden': 'true' },
      h('span', { text: k.one }), h('span', { text: kind === 'asset' ? 'Acquired' : kind === 'debt' ? 'Interest · updated' : 'Last updated' }),
      h('span', { text: kind === 'asset' ? 'Estimated value' : kind === 'debt' ? 'Amount owed' : 'Balance' })));
    if (st.sort !== 'group' || st.q) {
      sortList(kind, list, st.sort === 'group' ? 'val' : st.sort).forEach(function (x) { body.append(rowFor(kind, x)); });
      return;
    }
    var groups = {};
    list.forEach(function (x) { var g = k.group(x); (groups[g] = groups[g] || []).push(x); });
    Object.keys(groups).map(function (g) { var miss = {}; return { g: g, t: sumOf(groups[g], k.vkey, miss), miss: Object.keys(miss).length }; })
      .sort(function (p, q) { return q.t - p.t; })
      .forEach(function (o) {
        var items = groups[o.g];
        body.append(h('div', { class: 'group-head' }, h('h3', { text: o.g }),
          h('span', { class: 'gh-r' }, total > 0 && o.t > 0 ? h('span', { class: 'share', text: pct(o.t / total) }) : null,
            (items.length > 1 || items[0].currency !== S.base) ? h('span', { class: 'num', text: o.miss && !o.t ? 'No rate set' : fmt(o.t, S.base) }) : null)));
        sortList(kind, items, 'val').forEach(function (x) { body.append(rowFor(kind, x, true)); });
      });
  }

  /* ---------- settings ---------- */
  function sectionHead(ic, title, desc) {
    return h('div', { class: 'sec-head' }, h('span', { class: 'chip-ic neutral' }, icon(ic)),
      h('div', {}, h('h2', { text: title }), desc ? h('p', { class: 'hint', text: desc }) : null));
  }
  function segmented(label, opts, val, onPick) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(function (o) {
      return h('button', { type: 'button', 'aria-pressed': String(o[0]) === String(val) ? 'true' : 'false', text: o[1], onclick: function () { onPick(o[0]); } });
    }));
  }

  function renderAppearance() {
    var el = $('appearance');
    el.textContent = '';
    el.append(sectionHead('palette', 'Appearance & privacy', 'Stored on this device only.'),
      h('div', { class: 'set-row' }, h('span', { class: 'set-l' }, h('b', { text: 'Theme' })),
        segmented('Theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], P.theme, function (v) {
          setTheme(v);
        })),
      h('div', { class: 'set-row' },
        h('span', { class: 'set-l' }, h('b', { text: 'Hide amounts' }), h('span', { class: 'hint', text: 'Mask every number, handy in public. Also on the eye button.' })),
        h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': P.hide ? 'true' : 'false', 'aria-label': 'Hide amounts', onclick: togglePrivacy }, h('span', { class: 'knob' }))),
      h('div', { class: 'set-row' },
        h('span', { class: 'set-l' }, h('b', { text: 'Auto-lock' }), h('span', { class: 'hint', text: 'Sign out after a period without activity.' })),
        segmented('Auto-lock', [[0, 'Off'], [5, '5 min'], [15, '15 min'], [60, '1 hr']], P.lock, function (v) {
          P.lock = v; setPref('lock', String(v)); lastActive = Date.now(); renderAppearance();
        })));
  }

  function renderSettings() {
    var el = $('settings');
    el.textContent = '';
    var sel = h('select', { id: 'base-cur' }, S.currencies.map(function (c) { return h('option', { value: c, text: c }); }));
    sel.value = pendingBase || S.base;
    sel.addEventListener('change', function () {
      pendingBase = sel.value === S.base ? null : sel.value;
      renderSettings();
      var c = $(pendingBase ? 'base-confirm' : 'base-cur'); if (c) c.focus();
    });
    el.append(sectionHead('globe', 'Currency & exchange rates', 'Totals and the trend line are shown in your base currency.'),
      h('div', { class: 'set-row' }, h('label', { for: 'base-cur', class: 'set-l' }, h('b', { text: 'Base currency' })), h('span', { class: 'select' }, sel)));
    if (pendingBase) {
      el.append(h('div', { class: 'confirm', role: 'alertdialog', 'aria-label': 'Confirm base currency change' },
        icon('alert'),
        h('p', {}, 'Switch totals to ', h('strong', { text: pendingBase }), '? This clears every exchange rate and the trend history.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn danger sm', id: 'base-confirm', type: 'button', onclick: function () {
            var b = pendingBase; pendingBase = null;
            mutate(api('PUT', 'api/settings', { base: b }), 'Base currency set to ' + b);
          }, text: 'Switch to ' + pendingBase }),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: function () { pendingBase = null; renderSettings(); $('base-cur').focus(); }, text: 'Cancel' }))));
    }
    var used = {};
    S.accounts.concat(S.assets, S.liabilities).forEach(function (x) { if (x.currency !== S.base) used[x.currency] = 1; });
    var codes = Object.keys(used).sort();
    if (!codes.length) {
      el.append(h('p', { class: 'hint', text: 'Everything is in ' + S.base + '. Add a record in another currency and its exchange rate field appears here.' }));
      return;
    }
    el.append(h('div', { class: 'rates' }, codes.map(function (c) {
      var inp = h('input', { type: 'text', inputmode: 'decimal', id: 'rate-' + c, value: S.rates[c] ? String(S.rates[c]) : '', placeholder: 'Not set', autocomplete: 'off' });
      inp.addEventListener('change', function () {
        var raw = inp.value.trim();
        if (raw === '') return mutate(api('DELETE', 'api/rates/' + c), 'Exchange rate cleared');
        var v = parseNum(raw);
        // Invalid input is reported instead of silently deleting the saved rate.
        if (!(v > 0)) { banner('Enter the ' + c + ' rate as a number greater than zero, for example 16250.'); inp.focus(); return; }
        mutate(api('PUT', 'api/rates/' + c, { rate: v }), 'Exchange rate saved');
      });
      return h('div', { class: 'rate' + (S.rates[c] ? '' : ' missing') },
        h('label', { for: 'rate-' + c, class: 'num' }, h('span', { class: 'ccy', text: c }), '1 ' + c + ' ='),
        h('span', { class: 'rate-in' }, inp, h('span', { class: 'suffix num', text: S.base })));
    })));
  }

  function renderExport() {
    var el = $('export');
    el.textContent = '';
    var n = S.accounts.length + S.assets.length + S.liabilities.length;
    var file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr', id: 'restore-file', tabindex: '-1' });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024) { banner('That file is too large to be a Balance Sheet backup.'); return; }
      f.text().then(function (txt) {
        var j;
        try { j = JSON.parse(txt); } catch (e) { throw new Error('That file is not valid JSON.'); }
        if (!j || j.app !== 'balance-sheet' || !j.data) throw new Error('That file is not a Balance Sheet backup.');
        var d = j.data;
        pendingImport = { body: j, name: f.name, count: (d.accounts || []).length + (d.assets || []).length + (d.liabilities || []).length, exported: j.exported };
        banner('');
        renderExport();
        var b = $('import-confirm'); if (b) b.focus();
      }).catch(function (e) { banner(e.message); });
    });
    el.append(sectionHead('file', 'Export & backup', 'CSV files open in any spreadsheet. A backup file can restore everything later, on this or another server.'),
      h('p', { class: 'sub-l', text: 'Spreadsheets' }),
      h('div', { class: 'actions split' }, KIND_ORDER.map(function (k) {
        return h('a', { class: 'btn ghost', href: 'api/export/' + K[k].list + '.csv', download: true }, icon('download'), K[k].title);
      })),
      h('p', { class: 'sub-l', text: 'Full backup' }),
      h('div', { class: 'actions split' },
        h('a', { class: 'btn', href: 'api/export/backup.json', download: true }, icon('download'), 'Download backup'),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { file.value = ''; file.click(); } }, icon('upload'), 'Restore from backup'),
        file));
    if (pendingImport) {
      el.append(h('div', { class: 'confirm', role: 'alertdialog', 'aria-label': 'Confirm restore' },
        icon('alert'),
        h('p', {}, 'Replace your ', h('strong', { text: plural(n, 'record', 'records') }), ' with the ', h('strong', { text: plural(pendingImport.count, 'record', 'records') }),
          ' in “' + pendingImport.name + '”' + (pendingImport.exported ? ' (saved ' + fmtDate(String(pendingImport.exported).slice(0, 10)) + ')' : '') + '? Rates, base currency and trend history are replaced too. This cannot be undone.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn danger sm', id: 'import-confirm', type: 'button', onclick: function (ev) {
            var p = pendingImport; pendingImport = null; ev.currentTarget.disabled = true;
            mutate(api('POST', 'api/import', p.body), 'Backup restored');
          }, text: 'Replace everything' }),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: function () { pendingImport = null; renderExport(); }, text: 'Cancel' }))));
    }
  }

  // Rendered once per app load so typing is not wiped when other data changes.
  function renderSecurity() {
    var el = $('security');
    var cur = pinInput('pw-cur', 'current-password', 200);
    var nxt = pinInput('pw-new', 'new-password', 6);
    var nxt2 = pinInput('pw-new2', 'new-password', 6);
    var err = h('p', { class: 'warnline', 'aria-live': 'polite' });
    var btn = h('button', { class: 'btn primary', type: 'submit', text: 'Change PIN' });
    var form = h('form', { class: 'pin-form', novalidate: true },
      field('Current PIN', 'pw-cur', cur),
      field('New PIN', 'pw-new', nxt),
      field('Confirm new PIN', 'pw-new2', nxt2),
      err, h('div', { class: 'actions' }, btn));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.textContent = '';
      if (!cur.value) { err.textContent = 'Enter your current PIN.'; cur.focus(); return; }
      if (!isPin(nxt.value)) { err.textContent = 'Use a new PIN of exactly 6 digits.'; nxt.focus(); return; }
      if (nxt.value !== nxt2.value) { err.textContent = 'The two new PINs do not match.'; nxt2.focus(); return; }
      btn.disabled = true;
      api('POST', 'api/auth/pin', { current: cur.value, next: nxt.value }).then(function () {
        cur.value = ''; nxt.value = ''; nxt2.value = ''; btn.disabled = false;
        toast('PIN changed. Other devices were signed out.', true);
        loadDevices();
      }, function (e) {
        if (e.status === 401) return sessionExpired();
        err.textContent = e.message; btn.disabled = false;
      });
    });
    var dev = h('div', { class: 'set-row', id: 'devices' });
    el.append(sectionHead('lock', 'Security', 'Your PIN protects every device signed in to this server.'), form, dev);
    loadDevices();
  }
  function loadDevices() {
    var el = $('devices');
    if (!el) return;
    api('GET', 'api/me').then(function (me) {
      el.textContent = '';
      var n = me.otherSessions || 0;
      var b = h('button', { class: 'btn ghost sm', type: 'button', disabled: !n, text: 'Sign out others' });
      b.addEventListener('click', function () {
        b.disabled = true;
        api('POST', 'api/auth/logout-others', {}).then(function (r) {
          toast(plural(r.signedOut, 'device', 'devices') + ' signed out', true); loadDevices();
        }, function (e) { if (e.status === 401) return sessionExpired(); banner(e.message); b.disabled = false; });
      });
      el.append(h('span', { class: 'set-l' }, h('b', {}, icon('devices'), 'Other devices'),
        h('span', { class: 'hint', text: n ? plural(n, 'other device is', 'other devices are') + ' signed in.' : 'Only this device is signed in.' })), b);
    }, function (e) { if (e.status === 401) sessionExpired(); });
  }

  /* ---------- editor dialog ---------- */
  function closeEditor(noFocus) {
    var layer = $('layer');
    if (layer) layer.textContent = '';
    document.removeEventListener('keydown', onKey);
    document.querySelectorAll('.shell > aside, .shell > main, .shell > nav').forEach(function (n) { n.removeAttribute('inert'); });
    document.body.classList.remove('modal-open');
    if (!noFocus && opener && document.body.contains(opener)) opener.focus();
    opener = null;
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closeEditor(); return; }
    if (e.key !== 'Tab') return;
    // Keep keyboard focus inside the dialog.
    var sheet = document.querySelector('#layer .sheet');
    if (!sheet) return;
    var f = sheet.querySelectorAll('button:not([disabled]), input, select, textarea, a[href]');
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function field(label, id, control, full, hint) {
    return h('div', { class: 'field' + (full ? ' ' + (full === true ? 'full' : full) : '') }, h('label', { for: id, text: label }), control, hint ? h('p', { class: 'hint sm', text: hint }) : null);
  }
  function selectOf(id, opts, val) {
    var s = h('select', { id: id }, opts.map(function (o) { return h('option', { value: o, text: o }); }));
    s.value = val;
    return h('span', { class: 'select' }, s);
  }

  function openEditor(kind, item, from) {
    var k = K[kind], isA = kind === 'account', isS = kind === 'asset', isD = kind === 'debt';
    opener = from;
    var d = item || { currency: S.base };
    var err = h('p', { class: 'err', 'aria-live': 'polite' });
    var f = {};
    var types = S[k.typesKey];
    // Limits match the server so nothing is silently cut off.
    f.bank = h('input', { type: 'text', id: 'f-bank', list: 'dl-names', value: d.bank || '', autocomplete: 'off', maxlength: 80, placeholder: 'e.g. BCA, Mandiri' });
    f.lender = h('input', { type: 'text', id: 'f-lender', list: 'dl-names', value: d.lender || '', autocomplete: 'off', maxlength: 80, placeholder: 'e.g. BCA (optional)' });
    f.name = h('input', { type: 'text', id: 'f-name', value: d.name || '', autocomplete: 'off', maxlength: isA ? 80 : 120,
      placeholder: isA ? 'e.g. Payroll (optional)' : isD ? 'e.g. Home loan, Visa card' : 'e.g. Apartment, Honda Civic' });
    var typeWrap = selectOf('f-type', types, d[k.typeField] || types[0]);
    var curWrap = selectOf('f-cur', S.currencies, d.currency || S.base);
    f.type = typeWrap.firstChild; f.cur = curWrap.firstChild;
    f.val = h('input', { type: 'text', id: 'f-val', class: 'num big-in', inputmode: 'decimal', value: item ? String(d[k.vkey]) : '', autocomplete: 'off', placeholder: '0' });
    f.acq = h('input', { type: 'date', id: 'f-acq', value: d.acquired || '', max: today() });
    f.rate = h('input', { type: 'text', id: 'f-rate', inputmode: 'decimal', value: d.interest != null ? String(d.interest) : '', autocomplete: 'off', placeholder: 'e.g. 6.5 (optional)' });
    f.note = h('textarea', { id: 'f-note', maxlength: 500, rows: 2, placeholder: 'Optional' });
    f.note.value = d.note || '';

    var names = {};
    S.accounts.forEach(function (x) { if (x.bank) names[x.bank] = 1; });
    S.liabilities.forEach(function (x) { if (x.lender) names[x.lender] = 1; });
    var dl = h('datalist', { id: 'dl-names' }, Object.keys(names).sort().map(function (b) { return h('option', { value: b }); }));

    var fields = isA
      ? [field('Bank or wallet', 'f-bank', f.bank, 'half'), field('Account name', 'f-name', f.name, 'half'),
         field('Type', 'f-type', typeWrap, 'wide'), field('Currency', 'f-cur', curWrap, 'narrow'),
         field('Current balance', 'f-val', f.val, 'full'), field('Note', 'f-note', f.note, 'full')]
      : isS
        ? [field('Name', 'f-name', f.name, 'full'), field('Category', 'f-type', typeWrap, 'wide'), field('Currency', 'f-cur', curWrap, 'narrow'),
           field('Estimated value', 'f-val', f.val, 'half'), field('Acquired date', 'f-acq', f.acq, 'half'),
           field('Note', 'f-note', f.note, 'full')]
        : [field('Name', 'f-name', f.name, 'half'), field('Lender', 'f-lender', f.lender, 'half'),
           field('Type', 'f-type', typeWrap, 'wide'), field('Currency', 'f-cur', curWrap, 'narrow'),
           field('Amount owed', 'f-val', f.val, 'half'), field('Interest % per year', 'f-rate', f.rate, 'half'),
           field('Note', 'f-note', f.note, 'full')];

    var saveBtn = h('button', { class: 'btn primary', type: 'submit', text: item ? 'Save changes' : k.add });
    var delBtn = null, delTimer = null;
    function fail(e) {
      if (e.status === 401) return sessionExpired();
      err.textContent = e.message; saveBtn.disabled = false; if (delBtn) delBtn.disabled = false;
    }
    function done(st, msg) { S = st; closeEditor(); render(); if (msg) toast(msg, true); }

    if (item) {
      delBtn = h('button', { class: 'btn quiet-danger', type: 'button', text: 'Delete' });
      delBtn.addEventListener('click', function () {
        if (!delBtn.getAttribute('data-arm')) {
          delBtn.setAttribute('data-arm', '1');
          delBtn.className = 'btn danger';
          delBtn.textContent = 'Confirm delete';
          delTimer = setTimeout(function () {
            delBtn.removeAttribute('data-arm');
            delBtn.className = 'btn quiet-danger';
            delBtn.textContent = 'Delete';
          }, 4000);
          return;
        }
        clearTimeout(delTimer);
        saveBtn.disabled = true; delBtn.disabled = true;
        api('DELETE', k.api + '/' + item.id).then(function (st) { opener = null; done(st, k.one + ' deleted'); }, fail);
      });
    }

    var title = (item ? 'Edit ' : 'New ') + (isA ? 'bank balance' : isS ? 'asset' : 'debt');
    var form = h('form', { novalidate: true },
      h('header', { class: 'sheet-head' },
        h('span', { class: 'chip-ic ' + k.cls }, icon(k.icon)),
        h('div', {}, h('h2', { id: 'sheet-title', text: title }),
          item && item.updated ? h('p', { class: 'hint', text: ago(item.updated).text }) : null),
        h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: function () { closeEditor(); } }, icon('close'))),
      h('div', { class: 'fields' }, fields), err,
      h('footer', { class: 'actions' },
        delBtn, h('span', { class: 'grow' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { closeEditor(); }, text: 'Cancel' }),
        saveBtn));

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      var v = parseNum(f.val.value);
      if (isA && !f.bank.value.trim()) { err.textContent = 'Enter the bank or wallet name.'; f.bank.focus(); return; }
      if (!isA && !f.name.value.trim()) { err.textContent = isD ? 'Enter a name for this debt.' : 'Enter a name for this asset.'; f.name.focus(); return; }
      if (isNaN(v)) { err.textContent = 'Enter the amount as a number, for example 2500000 or 1250.50.'; f.val.focus(); return; }
      if (Math.abs(v) >= 1e13) { err.textContent = 'That amount is too large.'; f.val.focus(); return; }
      if (isD && v < 0) { err.textContent = 'Enter the amount you owe as a positive number.'; f.val.focus(); return; }
      if (isS && f.acq.value && f.acq.value > today()) { err.textContent = 'The acquired date cannot be in the future.'; f.acq.focus(); return; }
      var rate = null;
      if (isD && f.rate.value.trim()) {
        rate = parseNum(f.rate.value.replace('%', ''));
        if (isNaN(rate) || rate < 0 || rate > 100) { err.textContent = 'Enter the interest rate as a percentage between 0 and 100.'; f.rate.focus(); return; }
      }
      var body = isA
        ? { bank: f.bank.value, name: f.name.value, type: f.type.value, currency: f.cur.value, balance: v, note: f.note.value }
        : isS
          ? { name: f.name.value, category: f.type.value, currency: f.cur.value, value: v, acquired: f.acq.value, note: f.note.value }
          : { name: f.name.value, lender: f.lender.value, type: f.type.value, currency: f.cur.value, balance: v, interest: rate, note: f.note.value };
      saveBtn.disabled = true;
      api(item ? 'PUT' : 'POST', item ? k.api + '/' + item.id : k.api, body).then(function (st) {
        done(st, k.one + (item ? ' updated' : ' added'));
      }, fail);
    });

    var sheet = h('div', { class: 'sheet ' + k.cls, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' }, form, dl);
    var scrim = h('div', { class: 'scrim' }, sheet);
    scrim.addEventListener('mousedown', function (e) { if (e.target === scrim) closeEditor(); });
    var layer = $('layer');
    layer.textContent = '';
    layer.append(scrim);
    document.querySelectorAll('.shell > aside, .shell > main, .shell > nav').forEach(function (n) { n.setAttribute('inert', ''); });
    document.body.classList.add('modal-open');
    document.removeEventListener('keydown', onKey);
    document.addEventListener('keydown', onKey);
    (item ? f.val : (isA ? f.bank : f.name)).focus();
  }

  boot();
})();
