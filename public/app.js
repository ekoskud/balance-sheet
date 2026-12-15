(function () {
  'use strict';
  var root = document.getElementById('app');
  var STALE_DAYS = 45;
  var HIGH_RATE = 15;
  var NODEC = { IDR: 1, JPY: 1, KRW: 1 };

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
      typesKey: 'accountTypes', typeField: 'type',
      group: function (x) { return x.bank || tv('Other'); },
      sorts: ['group', 'val', 'old']
    },
    asset: {
      list: 'assets', api: 'api/assets', vkey: 'value', route: 'assets', icon: 'gem', cls: 'k-s',
      typesKey: 'assetCategories', typeField: 'category',
      group: function (x) { return tv(x.category || 'Other'); },
      sorts: ['group', 'val', 'acq_old', 'acq_new']
    },
    debt: {
      list: 'liabilities', api: 'api/liabilities', vkey: 'balance', route: 'debts', icon: 'card', cls: 'k-d',
      typesKey: 'liabilityTypes', typeField: 'type',
      group: function (x) { return tv(x.type || 'Other'); },
      sorts: ['group', 'val', 'rate', 'old']
    }
  };
  var KIND_ORDER = ['account', 'asset', 'debt'];
  // Kind strings live in strings.js as kind.<kind>.<name>; K[kind].title etc. read the current language.
  KIND_ORDER.forEach(function (kind) {
    ['title', 'one', 'add'].forEach(function (n) {
      Object.defineProperty(K[kind], n, { get: function () { return t('kind.' + kind + '.' + n); } });
    });
  });

  /* ---------- language (shared suite setting, see i18n.js) ---------- */
  var t = I18N.t;
  // Display name of a fixed type/category value from the server (stored in English).
  function tv(v) { var k = 'val.' + v, s = t(k); return s === k ? v : s; }
  // Like t(), but placeholders may be DOM nodes; returns a list for h()/add().
  function rich(key, vars) {
    var out = [], tokens = {}, plain = {};
    for (var k in vars) { if (vars[k] && vars[k].nodeType) tokens[k] = vars[k]; else plain[k] = vars[k]; }
    for (var j in tokens) plain[j] = '\u0000' + j + '\u0000';
    t(key, plain).split('\u0000').forEach(function (part, i) { if (i % 2) out.push(tokens[part]); else if (part) out.push(part); });
    return out;
  }
  function langBtn() {
    return h('button', { class: 'iconbtn lang-btn', type: 'button', 'data-lang-toggle': true, title: t('lang.label'), 'aria-label': t('lang.label'), text: I18N.code });
  }

  /* ---------- preferences (stored on this device only) ---------- */
  function pref(k, d) { try { var v = localStorage.getItem('bs.' + k); return v == null ? d : v; } catch (e) { return d; } }
  function setPref(k, v) { try { localStorage.setItem('bs.' + k, v); } catch (e) {} }
  var P = { lock: Number(pref('lock', '0')) || 0 };
  // Theme is a suite-wide setting (theme.js, localStorage "suite-theme"), applied before first paint and synced across tabs/apps.
  var THEMES = SuiteTheme.list;
  function setTheme(v) { SuiteTheme.set(v); }
  SuiteTheme.onChange(function () {
    var had = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('theme-btn');
    document.querySelectorAll('.theme-btn').forEach(function (b) { b.replaceWith(themeBtn()); });
    if (had) { var tb = document.querySelector('.theme-btn'); if (tb) tb.focus(); }
    if (S && $('nav')) { renderAppearance(); var c = $('chart'); if (c && route() === 'overview') drawChart(c); }
  });
  // Cycles System → Light → Dark, matching the companion app.
  function themeBtn() {
    var cur = SuiteTheme.value, next = SuiteTheme.next;
    var name = I18N.t('theme.' + cur);
    return h('button', { class: 'iconbtn theme-btn', type: 'button', title: I18N.t('theme.title', { name: name }), 'aria-label': I18N.t('theme.aria', { name: name, next: I18N.t('theme.next.' + next) }),
      onclick: function () { setTheme(next); var b = document.querySelector('.theme-btn'); if (b) b.focus(); } },
      icon(cur === 'system' ? 'monitor' : cur === 'light' ? 'sun' : 'moon'));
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
    sort: 'M7 4.5v15M3.5 16 7 19.5l3.5-3.5M17 19.5v-15M13.5 8 17 4.5 20.5 8',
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
      return res.text().then(function (txt) {
        var j = null;
        try { j = JSON.parse(txt); } catch (e) {}
        if (res.ok) return j;
        var err = new Error(j && j.error ? I18N.srv(j.error) : t('err.request', { status: res.status }));
        err.status = res.status;
        throw err;
      });
    }, function () {
      var err = new Error(t('err.offline'));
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
    if (SuitePrivacy.hidden && !force) return SuitePrivacy.MASK;
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: NODEC[cur] ? 0 : 2, minimumFractionDigits: NODEC[cur] ? 0 : 2 }).format(n);
    } catch (e) { return cur + ' ' + n; }
  }
  function fmtShort(n, cur) {
    if (SuitePrivacy.hidden) return SuitePrivacy.MASK;
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 1 }).format(n);
    } catch (e) { return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
  }
  function pct(n) { return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(n); }
  function fmtRate(r) { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(r) + '%'; }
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
    if (d <= 0) return { text: t('ago.today'), stale: false };
    if (d === 1) return { text: t('ago.yesterday'), stale: false };
    return { text: t('ago.days', { count: d }), stale: d > STALE_DAYS };
  }
  function fmtDate(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString(I18N.locale, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function held(iso) {
    var a = new Date(iso + 'T00:00:00'), b = new Date(today() + 'T00:00:00');
    if (b < a) return '';
    var m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
    if (b.getDate() < a.getDate()) m -= 1;
    if (m < 1) {
      var d = Math.round((b - a) / 86400000);
      return t('held.days', { count: d });
    }
    var y = Math.floor(m / 12), mo = m % 12, out = [];
    if (y) out.push(t('held.years', { count: y }));
    if (mo) out.push(t('held.months', { count: mo }));
    return out.join(' ');
  }
  function greeting() {
    var hr = new Date().getHours();
    // Indonesian splits the afternoon into siang (until 15:00) and sore.
    return t(hr < 5 ? 'greet.evening' : hr < 12 ? 'greet.morning' : hr < 15 ? 'greet.afternoon' : hr < 18 ? 'greet.late' : 'greet.evening');
  }

  /* ---------- boot & auth ---------- */
  // Optional link back to the dashboard this app is served from (HUB_URL on the server).
  // Same markup in every suite app: labelled pill on wide screens, icon-only button on phones (see shared.css).
  var HUB = null;
  function hubLink() {
    return HUB ? h('a', { class: 'iconbtn hublink', href: HUB, title: t('hub'), 'aria-label': t('hub') }, icon('grid'), h('span', { class: 'hublink-l', text: t('hub') })) : null;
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
        h('div', { class: 'art-card a1' }), h('div', { class: 'art-card a2', 'data-label': t('ov.netWorth') }),
        h('div', { class: 'art-copy' }, h('p', { class: 'eyebrow', text: t('auth.eyebrow') }),
          h('p', { class: 'art-title' }, h('span', { text: t('auth.tag1') }), h('span', { text: t('auth.tag2') })))),
      h('main', { class: 'auth-pane' },
        h('div', { class: 'auth-top' },
          h('div', { class: 'brand' }, mark(), h('span', { class: 'wordmark' }, 'Balance', h('em', { text: 'Sheet' }))),
          h('div', { class: 'auth-tools' }, hubLink(), themeBtn(), langBtn())),
        card,
        h('p', { class: 'auth-foot' }, icon('lock'), t('auth.foot')))));
    return card;
  }
  function showFatal(e) {
    redraw = function () { showFatal(e); };
    var card = authShell();
    card.append(h('div', { class: 'auth-head' }, h('h1', { text: t('fatal.title') }), h('p', { class: 'warnline', text: e.message })),
      h('button', { class: 'btn primary block', type: 'button', onclick: boot, text: t('fatal.retry') }));
  }
  function sessionExpired() {
    S = null;
    showAuth(t('session.ended'));
  }

  // Numeric keypad on phones; digits only are accepted for new PINs (sign-in also takes a legacy password).
  function pinInput(id, ac, max, big) {
    return h('input', { type: 'password', id: id, class: big ? 'pin' : null, placeholder: big ? '••••••' : null, inputmode: 'numeric', autocomplete: ac, maxlength: max, required: true, spellcheck: 'false' });
  }
  function isPin(v) { return /^\d{6}$/.test(v); }

  // Shown once for accounts created before PIN sign-in: choose a PIN, then continue.
  function showSetPin(oldCred) {
    redraw = function () { showSetPin(oldCred); };
    var err = h('p', { class: 'warnline', 'aria-live': 'polite' });
    var cur = oldCred === null ? h('input', { type: 'password', id: 'sp-cur', autocomplete: 'current-password', required: true }) : null;
    var n1 = pinInput('sp-new', 'new-password', 6, true), n2 = pinInput('sp-new2', 'new-password', 6, true);
    var btn = h('button', { class: 'btn primary block', type: 'submit' }, t('pin.save'), icon('arrow'));
    var form = h('form', { class: 'stack', novalidate: true },
      cur ? field(t('pin.oldPassword'), 'sp-cur', cur) : null,
      field(t('pin.new'), 'sp-new', n1),
      field(t('pin.confirm'), 'sp-new2', n2),
      err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.textContent = '';
      if (!isPin(n1.value)) { err.textContent = t('pin.invalid'); n1.focus(); return; }
      if (n1.value !== n2.value) { err.textContent = t('pin.mismatch'); n2.focus(); return; }
      btn.disabled = true;
      api('POST', 'api/auth/pin', { current: cur ? cur.value : oldCred, next: n1.value })
        .then(function () { return loadState(); }).then(showApp)
        .catch(function (e) { err.textContent = e.message; btn.disabled = false; });
    });
    var card = authShell();
    card.append(h('div', { class: 'auth-head' }, h('h1', { text: t('pin.choose.title') }),
      h('p', { class: 'hint', text: t('pin.choose.hint') })), form);
    (cur || n1).focus();
  }

  function showAuth(note) {
    redraw = function () { showAuth(note); };
    api('GET', 'api/auth/status').then(function (st) {
      var isReg = !st.hasUsers;
      var err = h('p', { class: 'warnline', 'aria-live': 'polite' });
      var pw = pinInput('auth-pw', isReg ? 'new-password' : 'current-password', isReg ? 6 : 200, true);
      var pw2 = isReg ? pinInput('auth-pw2', 'new-password', 6, true) : null;
      var btn = h('button', { class: 'btn primary block', type: 'submit' }, t(isReg ? 'pin.save' : 'auth.unlock'), icon('arrow'));
      var form = h('form', { class: 'stack', novalidate: true },
        field(t(isReg ? 'pin.new' : 'pin.label'), 'auth-pw', pw),
        isReg ? field(t('pin.confirm'), 'auth-pw2', pw2) : null,
        err, btn);
      // Sign in as soon as six digits are typed.
      if (!isReg) pw.addEventListener('input', function () { if (isPin(pw.value) && !btn.disabled) form.requestSubmit(); });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        err.textContent = '';
        if (isReg && !isPin(pw.value)) { err.textContent = t('pin.invalid'); pw.focus(); return; }
        if (isReg && pw.value !== pw2.value) { err.textContent = t('pin.mismatch'); pw2.focus(); return; }
        if (!pw.value) { err.textContent = t('pin.enter'); pw.focus(); return; }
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
          h('h1', { text: t(isReg ? 'auth.create.title' : 'auth.welcome') }),
          h('p', { class: 'hint', text: t(isReg ? 'auth.create.hint' : 'auth.welcome.hint') })),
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
    if (Date.now() - lastActive > P.lock * 60000) signOut(t('lock.idle', { count: P.lock }));
  }
  setInterval(checkIdle, 15000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkIdle(); });

  /* ---------- app shell ---------- */
  var ROUTES = [
    { id: 'overview', icon: 'home' },
    { id: 'accounts', long: true, icon: 'bank', kind: 'account' },
    { id: 'assets', long: true, icon: 'gem', kind: 'asset' },
    { id: 'debts', icon: 'card', kind: 'debt' },
    { id: 'settings', icon: 'sliders' }
  ];
  function navLabel(r, long) { return t('nav.' + r.id + (long && r.long ? '.long' : '')); }

  function showApp() {
    redraw = showApp;
    closeEditor(true);
    root.textContent = '';
    var privacyBtn = function () {
      return h('button', { class: 'iconbtn privacy-btn', type: 'button', onclick: SuitePrivacy.toggle, 'aria-pressed': SuitePrivacy.hidden ? 'true' : 'false', title: t(SuitePrivacy.hidden ? 'privacy.show' : 'privacy.hide'), 'aria-label': t('privacy.hide') }, icon(SuitePrivacy.hidden ? 'eyeoff' : 'eye'));
    };
    root.append(h('div', { class: 'shell' + (SuitePrivacy.hidden ? ' is-private' : '') },
      h('aside', { class: 'side' },
        h('a', { class: 'brand', href: '#overview', 'aria-label': t('brand.aria') }, mark(), h('span', { class: 'wordmark' }, 'Balance', h('em', { text: 'Sheet' }))),
        h('nav', { class: 'navlist', id: 'nav', 'aria-label': t('nav.aria') }),
        h('div', { class: 'tools' },
          hubLink(),
          themeBtn(),
          langBtn(),
          privacyBtn(),
          h('button', { class: 'iconbtn', type: 'button', onclick: function () { signOut(''); }, title: t('lock.title'), 'aria-label': t('lock.aria') }, icon('lock')))),
      h('main', { class: 'content' },
        h('div', { class: 'banner', id: 'banner', role: 'alert', hidden: true }),
        h('div', { class: 'view', id: 'v-overview' },
          h('header', { class: 'pagehead' }, h('div', {}, h('p', { class: 'sub', id: 'greet' }), h('h1', { text: t('nav.overview') }))),
          h('section', { class: 'hero', id: 'summary', 'aria-label': t('ov.netWorth') }),
          h('p', { class: 'notice-bar', id: 'ov-note', role: 'status', hidden: true }),
          h('div', { class: 'cards', id: 'cards' }),
          h('div', { class: 'insights', id: 'insights' })),
        h('div', { class: 'view', id: 'v-accounts', hidden: true }, h('header', { class: 'pagehead solo', id: 'h-account' }), h('div', { class: 'totcard k-a', id: 't-account' }), h('section', { class: 'panel k-a', id: 'p-account' })),
        h('div', { class: 'view', id: 'v-assets', hidden: true }, h('header', { class: 'pagehead solo', id: 'h-asset' }), h('div', { class: 'totcard k-s', id: 't-asset' }), h('section', { class: 'panel k-s', id: 'p-asset' })),
        h('div', { class: 'view', id: 'v-debts', hidden: true }, h('header', { class: 'pagehead solo', id: 'h-debt' }), h('div', { class: 'totcard k-d', id: 't-debt' }), h('section', { class: 'panel k-d', id: 'p-debt' })),
        h('div', { class: 'view', id: 'v-settings', hidden: true },
          h('header', { class: 'pagehead' }, h('div', {}, h('p', { class: 'sub', text: t('settings.sub') }), h('h1', { text: t('nav.settings') }))),
          h('div', { class: 'settings' }, ['set-appearance', 'set-currency', 'set-security', 'set-data', 'set-about'].map(function (id) {
            return h('section', { class: 'set-section', id: id, 'aria-labelledby': id + '-h' });
          })))),
      h('nav', { class: 'bottom', id: 'nav-b', 'aria-label': t('nav.aria') }),
      h('div', { id: 'layer' })));
    lastActive = Date.now();
    renderSecurity();
    render();
  }

  // Hide amounts is a suite-wide setting (privacy.js, localStorage "suite-hide"), synced across tabs/apps.
  // Only the parts that show amounts are redrawn, so a change from another tab never touches an open editor, the search
  // box or unsaved settings. The redraw keeps the same controls in the same order, so focus and the editor's opener
  // are found again by position.
  function controlsIn(box) { return [].slice.call(box.querySelectorAll('button, a')); }
  function placeOf(el) {
    var box = el && el.closest && el.closest('#summary, #ov-note, #cards, #insights, [id^="h-"], [id^="body-"], #set-appearance');
    return box ? { id: box.id, i: controlsIn(box).indexOf(el) } : null;
  }
  function atPlace(p) { return controlsIn($(p.id))[p.i] || null; }
  SuitePrivacy.onChange(function (hidden) {
    if (!S || !$('nav')) return;
    var focused = placeOf(document.activeElement), from = placeOf(opener);
    document.querySelectorAll('.privacy-btn').forEach(function (b) {
      b.setAttribute('aria-pressed', hidden ? 'true' : 'false');
      b.title = t(hidden ? 'privacy.show' : 'privacy.hide');
      b.textContent = '';
      b.append(icon(hidden ? 'eyeoff' : 'eye'));
    });
    document.querySelector('.shell').classList.toggle('is-private', hidden);
    renderSummary(); renderCards(); renderInsights();
    KIND_ORDER.forEach(function (kind) { renderHead(kind); renderBody(kind); });
    renderAppearance();
    if (route() === 'overview') drawChart($('chart'));
    if (from) opener = atPlace(from);
    var f = focused && atPlace(focused);
    if (f) f.focus({ preventScroll: true });
  });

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
    var cur = ROUTES.filter(function (x) { return x.id === r; })[0];
    document.title = (cur && r !== 'overview' ? navLabel(cur, true) + ' · ' : '') + t('app.name');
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
  // Phone layout: same breakpoint as the bottom navigation in shared.css. Most of it is CSS (end of app.css);
  // the overview cards are built differently. An open editor is left alone.
  var phoneMq = window.matchMedia('(max-width: 899px)');
  phoneMq.addEventListener('change', function () { if (S && $('nav')) renderCards(); });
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
    renderAppearance(); renderSettings(); renderExport(); renderAbout();
    applyRoute();
  }

  function renderNav() {
    var r = route();
    [['nav', true], ['nav-b', false]].forEach(function (n) {
      var el = $(n[0]);
      el.textContent = '';
      ROUTES.forEach(function (x) {
        var count = x.kind ? S[K[x.kind].list].length : 0;
        el.append(h('a', { href: '#' + x.id, 'aria-current': r === x.id ? 'page' : null },
          icon(x.icon), h('span', { class: 'lbl', text: navLabel(x, n[1]) }),
          n[1] && count ? h('span', { class: 'n', text: String(count) }) : null));
      });
    });
  }

  /* ---------- overview ---------- */
  var RANGES = [['1m', 31], ['3m', 92], ['1y', 366], ['all', 0]];
  function rangedHistory() {
    var days = RANGES.filter(function (x) { return x[0] === range; })[0][1];
    if (!days) return S.history;
    var from = new Date(Date.parse(today() + 'T00:00:00') - days * 86400000).toLocaleDateString('en-CA');
    return S.history.filter(function (x) { return x.d >= from; });
  }

  function renderSummary() {
    var el = $('summary'), tt = totals();
    el.textContent = '';
    $('greet').textContent = greeting() + ' · ' + new Date().toLocaleDateString(I18N.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var H = rangedHistory(), delta;
    if (H.length >= 2) {
      var first = histNet(H[0]), d = tt.net - first;
      delta = h('p', { class: 'delta ' + (d >= 0 ? 'up' : 'dn') }, icon(d >= 0 ? 'up' : 'down'),
        h('span', { class: 'num', text: (d >= 0 && !SuitePrivacy.hidden ? '+' : '') + fmt(d, S.base) }),
        first && !SuitePrivacy.hidden ? h('span', { class: 'pc', text: '(' + (d >= 0 ? '+' : '') + pct(d / Math.abs(first)) + ')' }) : null,
        h('span', { class: 'since', text: t('ov.since', { date: fmtDate(H[0].d) }) }));
    } else {
      delta = h('p', { class: 'delta flat' }, h('span', { class: 'since', text: t(S.history.length >= 2 ? 'ov.notEnoughRange' : 'ov.needTwoDays') }));
    }
    var seg = h('div', { class: 'range', role: 'group', 'aria-label': t('ov.range') }, RANGES.map(function (x) {
      return h('button', { type: 'button', 'aria-pressed': range === x[0] ? 'true' : 'false', onclick: function () { range = x[0]; renderSummary(); drawChart($('chart')); var b = document.querySelector('.range [aria-pressed="true"]'); if (b) b.focus(); }, text: t('range.' + x[0]) });
    }));
    el.append(
      h('div', { class: 'hero-top' },
        h('div', { class: 'hero-main' },
          h('p', { class: 'eyebrow', text: t('ov.netWorthBase', { base: S.base }) }),
          h('p', { class: 'net num', text: fmt(tt.net, S.base) }),
          delta),
        S.history.length >= 2 ? seg : null),
      h('div', { class: 'chart', id: 'chart' }));

    // What you own vs what you owe.
    var scale = Math.max(tt.own, tt.l, 0);
    function bar(parts) {
      var b = h('div', { class: 'bar' });
      parts.forEach(function (p) { var sp = h('span', { class: p[0] }); sp.style.width = (scale > 0 ? Math.max(0, p[1]) / scale * 100 : 0) + '%'; b.append(sp); });
      return b;
    }
    function stat(cls, label, v, sub) {
      return h('div', { class: 'stat' }, h('span', { class: 'k' }, h('i', { class: cls }), label), h('span', { class: 'v num', text: fmt(v, S.base) }), sub ? h('span', { class: 's', text: sub }) : null);
    }
    var ownSafe = Math.max(0, tt.a) + Math.max(0, tt.s);
    el.append(h('div', { class: 'sheet-split' },
      h('div', { class: 'side-col' },
        h('div', { class: 'col-head' }, h('span', { text: t('ov.own') }), h('span', { class: 'num', text: fmt(tt.own, S.base) })),
        bar([['a', tt.a], ['s', tt.s]]),
        h('div', { class: 'stats' },
          stat('a', t('ov.cash'), tt.a, ownSafe > 0 ? pct(Math.max(0, tt.a) / ownSafe) : null),
          stat('s', t('ov.assets'), tt.s, ownSafe > 0 ? pct(Math.max(0, tt.s) / ownSafe) : null))),
      h('div', { class: 'side-col' },
        h('div', { class: 'col-head' }, h('span', { text: t('ov.owe') }), h('span', { class: 'num', text: fmt(tt.l, S.base) })),
        bar([['l', tt.l]]),
        h('div', { class: 'stats' },
          stat('l', t('ov.debts'), tt.l, tt.own > 0 && tt.l > 0 ? t('ov.ofOwn', { pct: pct(tt.l / tt.own) }) : tt.l > 0 ? null : t('ov.debtFree'))))));

    var note = $('ov-note');
    note.textContent = '';
    note.hidden = !tt.miss.length;
    if (tt.miss.length) {
      note.append(icon('alert'),
        h('span', {}, rich('ov.noRate', { codes: tt.miss.join(', '), link: h('a', { href: '#settings', text: t('ov.setRates') }) })));
    }
  }

  function renderCards() {
    var el = $('cards');
    el.textContent = '';
    el.classList.toggle('compact', phoneMq.matches);
    var tt = totals();
    el.append(
      overviewCard('account', tt.a, function () {
        var banks = {}, stale = 0;
        S.accounts.forEach(function (x) { banks[x.bank] = 1; if (ago(x.updated).stale) stale++; });
        return [S.accounts.length ? t('card.accountsAtBanks', { accounts: t('card.accounts', { count: S.accounts.length }), banks: t('card.banks', { count: Object.keys(banks).length }) }) : t('card.noAccounts'),
          stale ? t('card.stale', { count: stale, days: STALE_DAYS }) : null];
      }),
      overviewCard('asset', tt.s, function () {
        var noAcq = S.assets.filter(function (x) { return !x.acquired; }).length;
        return [S.assets.length ? t('card.assets', { count: S.assets.length }) : t('card.noAssets'), noAcq ? t('card.noAcq', { count: noAcq }) : null];
      }),
      overviewCard('debt', tt.l, function () {
        var hi = S.liabilities.filter(function (x) { return x.interest != null && x.interest >= HIGH_RATE; }).length;
        return [S.liabilities.length ? t('card.debts', { count: S.liabilities.length }) : t('card.nothingOwed'), hi ? t('card.hiRate', { count: hi, rate: HIGH_RATE }) : null];
      }));
  }
  function overviewCard(kind, total, info) {
    var k = K[kind], list = S[k.list], meta = info();
    if (phoneMq.matches) {
      return h('a', { class: 'ovrow ' + k.cls, href: '#' + k.route },
        h('span', { class: 'chip-ic' }, icon(k.icon)),
        h('span', { class: 'ov-main' },
          h('span', { class: 'ov-l' }, h('span', { class: 'ov-t', text: navLabel(ROUTES.filter(function (x) { return x.kind === kind; })[0]) }), h('span', { class: 'ov-v num', text: fmt(total, S.base) })),
          h('span', { class: 'ov-s', text: meta[0] }),
          meta[1] ? h('span', { class: 'ov-s warn' }, icon('alert'), meta[1]) : null));
    }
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
        : h('p', { class: 'empty-note', text: t('kind.' + kind + '.cardEmpty') }),
      h('div', { class: 'card-foot' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), k.add),
        list.length ? h('a', { class: 'textlink', href: '#' + k.route }, t('card.viewAll'), icon('arrow')) : null));
  }

  function renderInsights() {
    var el = $('insights');
    el.textContent = '';
    var tt = totals();

    // Allocation of what you own: cash plus each asset category.
    var groups = [];
    if (tt.a > 0) groups.push({ g: t('ov.cash'), v: tt.a, c: 'a' });
    var cat = {};
    S.assets.forEach(function (x) { var b = toBase(Number(x.value) || 0, x.currency); if (b != null && b > 0) cat[x.category] = (cat[x.category] || 0) + b; });
    Object.keys(cat).forEach(function (c) { groups.push({ g: tv(c), v: cat[c], c: 's' }); });
    groups.sort(function (p, q) { return q.v - p.v; });
    var gt = groups.reduce(function (s, x) { return s + x.v; }, 0);
    var alloc = h('article', { class: 'card insight' },
      h('div', { class: 'card-head' }, h('span', { class: 'chip-ic neutral' }, icon('pie')),
        h('div', {}, h('h2', { text: t('ins.alloc.title') }), h('p', { class: 'hint', text: t('ins.alloc.hint') }))),
      groups.length
        ? h('ul', { class: 'alloc-list' }, groups.slice(0, 7).map(function (x) {
            var fill = h('span', { class: 'fill ' + x.c });
            fill.style.width = (x.v / gt * 100) + '%';
            return h('li', {},
              h('div', { class: 'al-row' }, h('span', { class: 'al-t', text: x.g }), h('span', { class: 'al-v num' }, h('span', { text: fmtShort(x.v, S.base) }), h('b', { text: pct(x.v / gt) }))),
              h('span', { class: 'track' }, fill));
          }))
        : h('p', { class: 'empty-note', text: t('ins.alloc.empty') }));

    // Things worth a look.
    var items = [];
    var stale = S.accounts.concat(S.liabilities).filter(function (x) { return ago(x.updated).stale; }).length;
    if (tt.miss.length) items.push(['globe', t('ins.rates.t', { codes: tt.miss.join(', ') }), t('ins.rates.s'), '#settings']);
    if (stale) items.push(['alert', t('ins.stale.t', { count: stale, days: STALE_DAYS }), t('ins.stale.s'), '#accounts']);
    var hi = S.liabilities.filter(function (x) { return x.interest != null && x.interest >= HIGH_RATE; });
    if (hi.length) items.push(['card', t('ins.hi.t', { count: hi.length, rate: HIGH_RATE }), t('ins.hi.s'), '#debts']);
    var noAcq = S.assets.filter(function (x) { return !x.acquired; }).length;
    if (noAcq) items.push(['gem', t('ins.acq.t', { count: noAcq }), t('ins.acq.s'), '#assets']);
    if (tt.a > 0 && tt.l > 0 && tt.a < tt.l * 0.1) items.push(['bank', t('ins.cash.t'), t('ins.cash.s'), '#accounts']);

    var att = h('article', { class: 'card insight' },
      h('div', { class: 'card-head' }, h('span', { class: 'chip-ic neutral' }, icon(items.length ? 'alert' : 'check')),
        h('div', {}, h('h2', { text: t('ins.look.title') }), h('p', { class: 'hint', text: items.length ? t('ins.look.count', { count: items.length }) : t('ins.look.none') }))),
      items.length
        ? h('ul', { class: 'todo' }, items.map(function (x) {
            return h('li', {}, h('a', { href: x[3] }, h('span', { class: 'td-ic' }, icon(x[0])),
              h('span', { class: 'td-b' }, h('span', { class: 'td-t', text: x[1] }), h('span', { class: 'td-s', text: x[2] })), icon('arrow', 'go')));
          }))
        : h('p', { class: 'all-good' }, icon('check'), t('ins.allGood')));
    el.append(alloc, att);
  }

  function drawChart(el) {
    if (!el) return;
    el.textContent = '';
    var H = rangedHistory();
    if (H.length < 2) {
      el.append(h('div', { class: 'chart-empty' }, icon('up'), h('span', { text: t(S.history.length >= 2 ? 'chart.emptyRange' : 'chart.empty') })));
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
    var s = svg('svg', { width: W, height: Ht, viewBox: '0 0 ' + W + ' ' + Ht, role: 'img', 'aria-label': t('chart.aria', { from: fmtDate(H[0].d), to: fmtDate(H[H.length - 1].d) }) });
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
        h('span', { class: 'tb' }, h('span', { text: t('chart.own', { v: fmtShort(hh.a + hh.s, S.base) }) }), h('span', { text: t('chart.owe', { v: fmtShort(hh.l || 0, S.base) }) })));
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
      title = x.name || tv(x.type);
      sub = grouped ? (x.name ? tv(x.type) : '') : (x.name ? x.bank + ' · ' + tv(x.type) : x.bank);
      midB = a.text;
    } else if (kind === 'asset') {
      var hd = x.acquired ? held(x.acquired) : '';
      title = x.name; sub = grouped ? '' : tv(x.category); stale = false;
      midA = x.acquired ? fmtDate(x.acquired) : null;
      midB = x.acquired ? (hd ? t('row.held', { d: hd }) : '') : t('row.noAcq');
    } else {
      title = x.name;
      sub = [x.lender, grouped ? '' : tv(x.type)].filter(Boolean).join(' · ');
      midA = x.interest != null ? t('row.perYear', { rate: fmtRate(x.interest) }) : null;
      midB = a.text;
    }
    var hot = kind === 'debt' && x.interest != null && x.interest >= HIGH_RATE;
    var narrow = h('span', {});
    [sub, midA, midB].filter(Boolean).forEach(function (part, i) {
      add(narrow, [i ? ' · ' : null, hot && part === midA ? h('span', { class: 'hot', text: part }) : part]);
    });
    return h('button', { class: 'row' + (x.currency !== S.base ? ' fx' : ''), type: 'button', 'aria-label': kind === 'account' ? t('row.editAt', { title: title, bank: x.bank }) : t('row.edit', { title: title }), onclick: function (ev) { openEditor(kind, x, ev.currentTarget); } },
      h('span', { class: 'main' },
        h('span', { class: 't', text: title }),
        sub ? h('span', { class: 'm wide', text: sub }) : null,
        h('span', { class: 'm narrow' + (stale ? ' stale' : '') }, stale ? icon('alert') : null, narrow)),
      h('span', { class: 'mid' },
        midA ? h('span', { class: 'd' + (hot ? ' hot' : ''), text: midA }) : null,
        h('span', { class: 'm' + (stale ? ' stale' : '') }, stale ? icon('alert') : null, midB)),
      h('span', { class: 'amt' },
        h('span', { class: 'num' + (v < 0 ? ' neg' : '') + (kind === 'debt' ? ' owe' : ''), text: fmt(v, x.currency) }),
        x.currency !== S.base ? h('span', { class: 'eq num', text: b == null ? t('row.noRate') : (SuitePrivacy.hidden ? '' : '≈ ') + fmt(b, S.base) }) : null));
  }

  function renderHead(kind) {
    var k = K[kind], list = S[k.list], total = sumOf(list, k.vkey);
    // Page header matches the companion app: summary line, title, primary action.
    var head = $('h-' + kind);
    head.textContent = '';
    head.append(h('div', {},
        h('p', { class: 'sub wide' }, rich('panel.total', { summary: phSub(kind, list), amount: h('span', { class: 'num', text: fmt(total, S.base) }) })),
        h('p', { class: 'sub narrow', text: phSub(kind, list) }),
        h('h1', { text: k.title })),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn primary', type: 'button', title: t('shortcut', { label: k.add }), onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), h('span', { class: 'btn-l', text: k.add }))));
    renderTotal(kind, total);
  }
  // Groups of a list with their totals in the base currency, largest first.
  function groupsOf(kind, list) {
    var k = K[kind], groups = {};
    list.forEach(function (x) { var g = k.group(x); (groups[g] = groups[g] || []).push(x); });
    return Object.keys(groups).map(function (g) { var miss = {}; return { g: g, items: groups[g], t: sumOf(groups[g], k.vkey, miss), miss: Object.keys(miss).length }; })
      .sort(function (p, q) { return q.t - p.t; });
  }
  // Shade of the n-th largest group: the same color marks it in the bar and in its heading.
  function shade(el, i) { el.style.setProperty('--mix', Math.max(22, 100 - i * 20) + '%'); return el; }
  // Phones only: the total gets its own card, with a bar that shows how it is split over the groups.
  function renderTotal(kind, total) {
    var k = K[kind], el = $('t-' + kind), list = S[k.list];
    el.textContent = '';
    el.hidden = !list.length;
    var parts = groupsOf(kind, list).filter(function (g) { return g.t > 0; }), sum = parts.reduce(function (n, g) { return n + g.t; }, 0);
    add(el, [h('span', { class: 'eyebrow', text: t('panel.totalIn', { base: S.base }) }), h('span', { class: 'tot-v num', text: fmt(total, S.base) }),
      parts.length > 1 ? h('span', { class: 'tot-bar', 'aria-hidden': 'true' }, parts.map(function (g, i) {
        var s = shade(h('span', {}), i); s.style.width = g.t / sum * 100 + '%'; return s;
      })) : null]);
  }
  function renderPanel(kind) {
    var k = K[kind], el = $('p-' + kind), list = S[k.list], st = view[kind];
    el.textContent = '';
    renderHead(kind);
    if (!list.length) {
      el.append(h('div', { class: 'empty' },
        h('span', { class: 'chip-ic lg ' + k.cls }, icon(k.icon)),
        h('h3', { text: t('kind.' + kind + '.empty.title') }), h('p', { text: t('kind.' + kind + '.empty.text') }),
        h('button', { class: 'btn primary', type: 'button', onclick: function (ev) { openEditor(kind, null, ev.currentTarget); } }, icon('plus'), t('kind.' + kind + '.empty.cta'))));
      return;
    }
    var sel = h('select', { id: 'sort-' + kind, 'aria-label': t('list.sort') }, k.sorts.map(function (o) { return h('option', { value: o, text: t('kind.' + kind + '.sort.' + o) }); }));
    sel.value = st.sort;
    sel.addEventListener('change', function () { st.sort = sel.value; $('sortbox-' + kind).classList.toggle('on', st.sort !== 'group'); renderBody(kind); });
    var qIn = h('input', { type: 'search', id: 'q-' + kind, placeholder: t('kind.' + kind + '.search'), 'aria-label': t('kind.' + kind + '.search'), value: st.q, autocomplete: 'off', spellcheck: 'false' });
    qIn.addEventListener('input', function () { st.q = qIn.value.trim(); renderBody(kind); });
    qIn.addEventListener('keydown', function (e) { if (e.key === 'Escape' && qIn.value) { e.stopPropagation(); qIn.value = ''; st.q = ''; renderBody(kind); } });
    el.append(h('div', { class: 'listbar' },
      h('label', { class: 'searchbox' }, icon('search'), qIn, h('kbd', { text: '/' })),
      list.length > 1 ? h('label', { class: 'select' + (st.sort === 'group' ? '' : ' on'), id: 'sortbox-' + kind }, icon('sort'), h('span', { class: 'sr', text: t('list.sort') }), sel) : null));
    el.append(h('div', { class: 'ledger', id: 'body-' + kind }));
    renderBody(kind);
  }
  function phSub(kind, list) {
    var s = t('panel.entries', { count: list.length });
    if (kind === 'asset') { var na = list.filter(function (x) { return !x.acquired; }).length; if (na) s += ' · ' + t('panel.noAcq', { count: na }); }
    if (kind === 'debt' && list.length) {
      var w = 0, tot = 0;
      list.forEach(function (x) { var b = toBase(Number(x.balance) || 0, x.currency); if (b != null && x.interest != null) { w += b * x.interest; tot += b; } });
      if (tot > 0) s += ' · ' + t('panel.avgRate', { rate: fmtRate(Math.round(w / tot * 100) / 100) });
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
      body.append(h('p', { class: 'no-match' }, t('list.noMatch', { q: st.q }), h('button', { class: 'linkbtn', type: 'button', onclick: function () { st.q = ''; var qi = $('q-' + kind); if (qi) { qi.value = ''; qi.focus(); } renderBody(kind); }, text: t('list.clear') })));
      return;
    }
    body.append(h('div', { class: 'colhead', 'aria-hidden': 'true' },
      h('span', { text: k.one }), h('span', { text: t(kind === 'asset' ? 'col.acquired' : kind === 'debt' ? 'col.interestUpdated' : 'col.lastUpdated') }),
      h('span', { text: t(kind === 'asset' ? 'col.estValue' : kind === 'debt' ? 'col.owed' : 'col.balance') })));
    if (st.sort !== 'group' || st.q) {
      var by = st.sort === 'group' ? 'val' : st.sort;
      body.append(h('div', { class: 'grp' },
        h('div', { class: 'group-head flat' }, h('h3', { text: t('kind.' + kind + '.sort.' + by) }), h('span', { class: 'gh-r', text: t('panel.entries', { count: list.length }) })),
        sortList(kind, list, by).map(function (x) { return rowFor(kind, x); })));
      return;
    }
    groupsOf(kind, list).forEach(function (o, i) {
      body.append(h('div', { class: 'grp' }, shade(h('div', { class: 'group-head' }, h('h3', { text: o.g }),
        h('span', { class: 'gh-r' }, total > 0 && o.t > 0 ? h('span', { class: 'share', text: pct(o.t / total) }) : null,
          (o.items.length > 1 || o.items[0].currency !== S.base) ? h('span', { class: 'num', text: o.miss && !o.t ? t('row.noRate') : fmt(o.t, S.base) }) : null)), i),
        sortList(kind, o.items, 'val').map(function (x) { return rowFor(kind, x, true); })));
    });
  }

  /* ---------- settings (Ledger Suite settings pattern, see .settings in shared.css) ---------- */
  function setHead(id, title, desc) {
    return h('div', { class: 'set-head' }, h('h2', { id: id + '-h', text: title }), desc ? h('p', { text: desc }) : null);
  }
  // Refills one of the section shells created in showApp().
  function setSection(id, title, desc, rows) {
    var el = $(id);
    if (!el) return null;
    el.textContent = '';
    el.append(setHead(id, title, desc));
    add(el, rows);
    return el;
  }
  // opts: layout ('block' | 'inline'), labelFor (when the control is one input/select), labelId, icon, id,
  // extra (appended after the control, e.g. a confirm strip).
  function setRow(label, desc, ctrl, opts) {
    var o = opts || {};
    var lab = o.labelFor
      ? h('label', { class: 'set-label', for: o.labelFor }, o.icon ? icon(o.icon) : null, label)
      : h('span', { class: 'set-label', id: o.labelId }, o.icon ? icon(o.icon) : null, label);
    return h('div', { class: 'set-row' + (o.layout ? ' is-' + o.layout : ''), id: o.id },
      label != null ? h('div', { class: 'set-row-text' }, lab, desc ? h('span', { class: 'set-desc' }, desc) : null) : null,
      ctrl ? h('div', { class: 'set-row-ctrl' }, ctrl) : null,
      o.extra || null);
  }
  // Segmented control: opts are [value, label, lang?]. Focus stays on the picked option after the re-render.
  function segmented(labelId, opts, val, onPick) {
    var gid = labelId + '-seg';
    return h('div', { class: 'seg', role: 'group', id: gid, 'aria-labelledby': labelId }, opts.map(function (o) {
      var v = String(o[0]);
      return h('button', { type: 'button', lang: o[2], 'data-v': v, 'aria-pressed': v === String(val) ? 'true' : 'false', text: o[1], onclick: function () {
        onPick(o[0]);
        var b = document.querySelector('#' + gid + ' [data-v="' + v + '"]'); if (b) b.focus();
      } });
    }));
  }
  // Inline confirmation strip for a destructive action. onConfirm gets the confirm button (it disables itself while
  // the request runs); Cancel and Escape call onCancel, which returns focus to the trigger.
  function setConfirm(id, msg, confirmLabel, onConfirm, onCancel) {
    var yes = h('button', { class: 'btn danger sm', id: id, type: 'button', text: confirmLabel });
    yes.addEventListener('click', function () { onConfirm(yes); });
    var strip = h('div', { class: 'set-confirm', role: 'alertdialog', 'aria-labelledby': id + '-msg' },
      icon('alert'), h('p', { id: id + '-msg' }, msg),
      h('div', { class: 'set-confirm-actions' }, yes, h('button', { class: 'btn ghost sm', type: 'button', onclick: onCancel, text: t('cancel') })));
    strip.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } });
    return strip;
  }
  // Settings changes: success re-renders and toasts; errors toast and leave the page (and any confirm strip) as it is.
  function setMutate(p, okMsg, btn, onOk) {
    if (btn) btn.disabled = true;
    return p.then(function (st) {
      if (onOk) onOk();
      S = st;
      render();
      if (okMsg) toast(okMsg, true);
    }, function (e) {
      if (e.status === 401) return sessionExpired();
      toast(e.message);
      if (btn) btn.disabled = false;
    });
  }

  function renderAppearance() {
    setSection('set-appearance', t('settings.appearance'), t('settings.appearanceDesc'), [
      setRow(t('settings.theme'), null,
        segmented('set-theme-l', THEMES.map(function (x) { return [x, t('theme.' + x)]; }), SuiteTheme.value, setTheme),
        { labelId: 'set-theme-l' }),
      // Language names are endonyms and never translated.
      setRow(t('lang.label'), null,
        segmented('set-lang-l', [['en', 'English', 'en'], ['id', 'Bahasa Indonesia', 'id']], I18N.lang, function (v) { I18N.set(v); }),
        { labelId: 'set-lang-l' }),
      setRow(t('privacy.hide'), t('set.hide.hint'),
        h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': SuitePrivacy.hidden ? 'true' : 'false', 'aria-labelledby': 'set-hide-l', onclick: SuitePrivacy.toggle }, h('span', { class: 'knob' })),
        { labelId: 'set-hide-l', layout: 'inline' })
    ]);
  }

  function renderSettings() {
    var sel = h('select', { id: 'base-cur' }, S.currencies.map(function (c) { return h('option', { value: c, text: c }); }));
    sel.value = pendingBase || S.base;
    sel.addEventListener('change', function () {
      pendingBase = sel.value === S.base ? null : sel.value;
      renderSettings();
      var c = $(pendingBase ? 'base-confirm' : 'base-cur'); if (c) c.focus();
    });
    var confirm = pendingBase ? setConfirm('base-confirm', rich('cur.confirm', { code: h('strong', { text: pendingBase }) }), t('cur.switch', { code: pendingBase }),
      function (btn) {
        var b = pendingBase;
        setMutate(api('PUT', 'api/settings', { base: b }), t('cur.set', { code: b }), btn, function () { pendingBase = null; })
          .then(function () { var c = $('base-cur'); if (c && !pendingBase) c.focus(); });
      },
      function () { pendingBase = null; renderSettings(); $('base-cur').focus(); }) : null;

    var used = {};
    S.accounts.concat(S.assets, S.liabilities).forEach(function (x) { if (x.currency !== S.base) used[x.currency] = 1; });
    var codes = Object.keys(used).sort();
    var rates = codes.length ? h('div', { class: 'rates' }, codes.map(function (c) {
      var inp = h('input', { type: 'text', inputmode: 'decimal', id: 'rate-' + c, value: S.rates[c] ? String(S.rates[c]) : '', placeholder: t('rate.notSet'), autocomplete: 'off' });
      inp.addEventListener('change', function () {
        var raw = inp.value.trim();
        if (raw === '') return setMutate(api('DELETE', 'api/rates/' + c), t('rate.cleared'));
        var v = parseNum(raw);
        // Invalid input is reported instead of silently deleting the saved rate.
        if (!(v > 0)) { toast(t('rate.invalid', { code: c })); inp.focus(); return; }
        setMutate(api('PUT', 'api/rates/' + c, { rate: v }), t('rate.saved'));
      });
      return h('div', { class: 'rate' + (S.rates[c] ? '' : ' missing') },
        h('label', { for: 'rate-' + c, class: 'num' }, h('span', { class: 'ccy', text: c }), '1 ' + c + ' ='),
        h('span', { class: 'rate-in' }, inp, h('span', { class: 'suffix num', text: S.base })));
    })) : null;

    setSection('set-currency', t('cur.title'), t('cur.desc'), [
      setRow(t('cur.base'), null, h('span', { class: 'select' }, sel), { labelFor: 'base-cur', extra: confirm }),
      setRow(t('cur.rates'), codes.length ? t('cur.ratesDesc', { base: S.base }) : t('cur.allIn', { base: S.base }), rates, { layout: 'block' })
    ]);
  }

  function renderExport() {
    var n = S.accounts.length + S.assets.length + S.liabilities.length;
    var file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr', id: 'restore-file', tabindex: '-1' });
    var restoreBtn = h('button', { class: 'btn ghost', type: 'button', id: 'restore-btn', onclick: function () { file.value = ''; file.click(); } }, icon('upload'), t('exp.restore'));
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) { toast(t('exp.tooLarge')); return; }
      f.text().then(function (txt) {
        var j;
        try { j = JSON.parse(txt); } catch (e) { throw new Error(t('exp.notJson')); }
        if (!j || j.app !== 'balance-sheet' || !j.data) throw new Error(t('exp.notBackup'));
        var d = j.data;
        pendingImport = { body: j, name: f.name, count: (d.accounts || []).length + (d.assets || []).length + (d.liabilities || []).length, exported: j.exported };
        renderExport();
        var b = $('import-confirm'); if (b) b.focus();
      }).catch(function (e) { toast(e.message); });
    });
    var busy = false;
    function setBusy(on) {
      busy = on;
      [].forEach.call($('set-data').querySelectorAll('button'), function (b) { b.disabled = on; });
    }
    var confirm = pendingImport ? setConfirm('import-confirm', rich('exp.confirm', {
      cur: h('strong', { text: t('exp.records', { count: n }) }), inc: h('strong', { text: t('exp.records', { count: pendingImport.count }) }),
      file: pendingImport.name, saved: pendingImport.exported ? t('exp.saved', { date: fmtDate(String(pendingImport.exported).slice(0, 10)) }) : '' }), t('exp.replace'),
      function (btn) {
        setBusy(true);
        setMutate(api('POST', 'api/import', pendingImport.body), t('exp.restored'), btn, function () { pendingImport = null; })
          .then(function () { setBusy(false); var r = $(pendingImport ? 'import-confirm' : 'restore-btn'); if (r) r.focus(); });
      },
      function () { if (busy) return; pendingImport = null; renderExport(); var r = $('restore-btn'); if (r) r.focus(); }) : null;

    setSection('set-data', t('settings.data'), t('exp.desc'), [
      setRow(t('exp.full'), t('exp.fullDesc'), [
        h('div', { class: 'set-actions' },
          h('a', { class: 'btn ghost', id: 'backup-download', href: 'api/export/backup.json', download: true }, icon('download'), t('exp.download')),
          restoreBtn),
        file
      ], { layout: 'block', extra: confirm }),
      setRow(t('exp.sheets'), t('exp.sheetsDesc'), h('div', { class: 'set-actions' }, KIND_ORDER.map(function (k) {
        // CSV column headers follow the language; the data itself stays as stored.
        return h('a', { class: 'btn ghost', href: 'api/export/' + K[k].list + '.csv' + (I18N.lang === 'en' ? '' : '?lang=' + I18N.lang), download: true }, icon('download'), K[k].title);
      })), { layout: 'block' })
    ]);
  }

  function renderAbout() {
    setSection('set-about', t('settings.about'), null, [
      setRow(t('app.name'), t('settings.aboutDesc'), HUB ? h('a', { class: 'btn ghost', href: HUB }, icon('grid'), t('hub')) : null)
    ]);
  }

  function renderAutoLock() {
    var row = $('set-autolock');
    if (!row) return;
    row.replaceWith(setRow(t('set.lock'), t('set.lock.hint'),
      segmented('set-lock-l', [[0, t('set.off')], [5, t('set.min', { count: 5 })], [15, t('set.min', { count: 15 })], [60, t('set.hr', { count: 1 })]], P.lock, function (v) {
        P.lock = v; setPref('lock', String(v)); lastActive = Date.now(); renderAutoLock();
      }), { labelId: 'set-lock-l', id: 'set-autolock' }));
  }

  // Rendered once per app load so typing is not wiped when other data changes.
  function renderSecurity() {
    var cur = pinInput('pw-cur', 'current-password', 200, true);
    var nxt = pinInput('pw-new', 'new-password', 6, true);
    var nxt2 = pinInput('pw-new2', 'new-password', 6, true);
    var err = h('p', { class: 'set-error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', type: 'submit', text: t('sec.change') });
    var form = h('form', { class: 'set-form', novalidate: true },
      field(t('sec.current'), 'pw-cur', cur, 'set-form-full'),
      field(t('pin.new'), 'pw-new', nxt),
      field(t('sec.confirmNew'), 'pw-new2', nxt2),
      err, h('div', { class: 'set-form-actions' }, btn));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.textContent = '';
      if (!cur.value) { err.textContent = t('sec.enterCurrent'); cur.focus(); return; }
      if (!isPin(nxt.value)) { err.textContent = t('sec.invalidNew'); nxt.focus(); return; }
      if (nxt.value !== nxt2.value) { err.textContent = t('sec.mismatch'); nxt2.focus(); return; }
      btn.disabled = true;
      api('POST', 'api/auth/pin', { current: cur.value, next: nxt.value }).then(function () {
        cur.value = ''; nxt.value = ''; nxt2.value = ''; btn.disabled = false;
        toast(t('sec.changed'), true);
        loadDevices();
      }, function (e) {
        if (e.status === 401) return sessionExpired();
        err.textContent = e.message; btn.disabled = false;
      });
    });
    setSection('set-security', t('settings.security'), t('sec.desc'), [
      setRow(t('sec.change'), null, form, { layout: 'block' }),
      h('div', { class: 'set-row', id: 'set-autolock' }),
      setRow(t('dev.title'), null, null, { icon: 'devices', id: 'devices' }),
      setRow(t('settings.lockNow'), t('settings.lockNowDesc'),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { signOut(''); } }, icon('lock'), t('settings.lockNow')))
    ]);
    renderAutoLock();
    loadDevices();
  }
  function loadDevices() {
    if (!$('devices')) return;
    api('GET', 'api/me').then(function (me) {
      var el = $('devices');
      if (!el) return;
      var n = me.otherSessions || 0;
      var b = h('button', { class: 'btn ghost', type: 'button', disabled: !n, text: t('dev.signOutOthers') });
      b.addEventListener('click', function () {
        b.disabled = true;
        api('POST', 'api/auth/logout-others', {}).then(function (r) {
          toast(t('dev.signedOut', { count: r.signedOut }), true); loadDevices();
        }, function (e) { if (e.status === 401) return sessionExpired(); toast(e.message); b.disabled = false; });
      });
      el.replaceWith(setRow(t('dev.title'), n ? t('dev.count', { count: n }) : t('dev.none'), b, { icon: 'devices', id: 'devices' }));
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
  function selectOf(id, opts, val, label) {
    var s = h('select', { id: id }, opts.map(function (o) { return h('option', { value: o, text: label ? label(o) : o }); }));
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
    f.bank = h('input', { type: 'text', id: 'f-bank', list: 'dl-names', value: d.bank || '', autocomplete: 'off', maxlength: 80, placeholder: t('ph.bank') });
    f.lender = h('input', { type: 'text', id: 'f-lender', list: 'dl-names', value: d.lender || '', autocomplete: 'off', maxlength: 80, placeholder: t('ph.lender') });
    f.name = h('input', { type: 'text', id: 'f-name', value: d.name || '', autocomplete: 'off', maxlength: isA ? 80 : 120,
      placeholder: t(isA ? 'ph.accName' : isD ? 'ph.debtName' : 'ph.assetName') });
    var typeWrap = selectOf('f-type', types, d[k.typeField] || types[0], tv);
    var curWrap = selectOf('f-cur', S.currencies, d.currency || S.base);
    f.type = typeWrap.firstChild; f.cur = curWrap.firstChild;
    f.val = h('input', { type: 'text', id: 'f-val', class: 'num big-in', inputmode: 'decimal', value: item ? String(d[k.vkey]) : '', autocomplete: 'off', placeholder: '0' });
    f.acq = h('input', { type: 'date', id: 'f-acq', value: d.acquired || '', max: today() });
    f.rate = h('input', { type: 'text', id: 'f-rate', inputmode: 'decimal', value: d.interest != null ? String(d.interest) : '', autocomplete: 'off', placeholder: t('ph.rate') });
    f.note = h('textarea', { id: 'f-note', maxlength: 500, rows: 2, placeholder: t('ph.optional') });
    f.note.value = d.note || '';

    var names = {};
    S.accounts.forEach(function (x) { if (x.bank) names[x.bank] = 1; });
    S.liabilities.forEach(function (x) { if (x.lender) names[x.lender] = 1; });
    var dl = h('datalist', { id: 'dl-names' }, Object.keys(names).sort().map(function (b) { return h('option', { value: b }); }));

    var fields = isA
      ? [field(t('f.bank'), 'f-bank', f.bank, 'half'), field(t('f.accName'), 'f-name', f.name, 'half'),
         field(t('f.type'), 'f-type', typeWrap, 'wide'), field(t('f.currency'), 'f-cur', curWrap, 'narrow'),
         field(t('f.curBal'), 'f-val', f.val, 'full'), field(t('f.note'), 'f-note', f.note, 'full')]
      : isS
        ? [field(t('f.name'), 'f-name', f.name, 'full'), field(t('f.category'), 'f-type', typeWrap, 'wide'), field(t('f.currency'), 'f-cur', curWrap, 'narrow'),
           field(t('f.estValue'), 'f-val', f.val, 'half'), field(t('f.acqDate'), 'f-acq', f.acq, 'half'),
           field(t('f.note'), 'f-note', f.note, 'full')]
        : [field(t('f.name'), 'f-name', f.name, 'half'), field(t('f.lender'), 'f-lender', f.lender, 'half'),
           field(t('f.type'), 'f-type', typeWrap, 'wide'), field(t('f.currency'), 'f-cur', curWrap, 'narrow'),
           field(t('f.owed'), 'f-val', f.val, 'half'), field(t('f.rate'), 'f-rate', f.rate, 'half'),
           field(t('f.note'), 'f-note', f.note, 'full')];

    var saveBtn = h('button', { class: 'btn primary', type: 'submit', text: item ? t('ed.save') : k.add });
    var delBtn = null, delTimer = null;
    function fail(e) {
      if (e.status === 401) return sessionExpired();
      err.textContent = e.message; saveBtn.disabled = false; if (delBtn) delBtn.disabled = false;
    }
    function done(st, msg) { S = st; closeEditor(); render(); if (msg) toast(msg, true); }

    if (item) {
      delBtn = h('button', { class: 'btn quiet-danger', type: 'button', text: t('ed.delete') });
      delBtn.addEventListener('click', function () {
        if (!delBtn.getAttribute('data-arm')) {
          delBtn.setAttribute('data-arm', '1');
          delBtn.className = 'btn danger';
          delBtn.textContent = t('ed.confirmDelete');
          delTimer = setTimeout(function () {
            delBtn.removeAttribute('data-arm');
            delBtn.className = 'btn quiet-danger';
            delBtn.textContent = t('ed.delete');
          }, 4000);
          return;
        }
        clearTimeout(delTimer);
        saveBtn.disabled = true; delBtn.disabled = true;
        api('DELETE', k.api + '/' + item.id).then(function (st) { opener = null; done(st, t('kind.' + kind + '.deleted')); }, fail);
      });
    }

    var title = t('kind.' + kind + (item ? '.edit' : '.new'));
    var form = h('form', { novalidate: true },
      h('header', { class: 'sheet-head' },
        h('span', { class: 'chip-ic ' + k.cls }, icon(k.icon)),
        h('div', {}, h('h2', { id: 'sheet-title', text: title }),
          item && item.updated ? h('p', { class: 'hint', text: ago(item.updated).text }) : null),
        h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': t('ed.close'), onclick: function () { closeEditor(); } }, icon('close'))),
      h('div', { class: 'fields' }, fields), err,
      h('footer', { class: 'actions' },
        delBtn, h('span', { class: 'grow' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { closeEditor(); }, text: t('cancel') }),
        saveBtn));

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      var v = parseNum(f.val.value);
      if (isA && !f.bank.value.trim()) { err.textContent = t('v.bank'); f.bank.focus(); return; }
      if (!isA && !f.name.value.trim()) { err.textContent = t(isD ? 'v.debtName' : 'v.assetName'); f.name.focus(); return; }
      if (isNaN(v)) { err.textContent = t('v.amount'); f.val.focus(); return; }
      if (Math.abs(v) >= 1e13) { err.textContent = t('v.tooLarge'); f.val.focus(); return; }
      if (isD && v < 0) { err.textContent = t('v.debtPositive'); f.val.focus(); return; }
      if (isS && f.acq.value && f.acq.value > today()) { err.textContent = t('v.acqFuture'); f.acq.focus(); return; }
      var rate = null;
      if (isD && f.rate.value.trim()) {
        rate = parseNum(f.rate.value.replace('%', ''));
        if (isNaN(rate) || rate < 0 || rate > 100) { err.textContent = t('v.rate'); f.rate.focus(); return; }
      }
      var body = isA
        ? { bank: f.bank.value, name: f.name.value, type: f.type.value, currency: f.cur.value, balance: v, note: f.note.value }
        : isS
          ? { name: f.name.value, category: f.type.value, currency: f.cur.value, value: v, acquired: f.acq.value, note: f.note.value }
          : { name: f.name.value, lender: f.lender.value, type: f.type.value, currency: f.cur.value, balance: v, interest: rate, note: f.note.value };
      saveBtn.disabled = true;
      api(item ? 'PUT' : 'POST', item ? k.api + '/' + item.id : k.api, body).then(function (st) {
        done(st, t('kind.' + kind + (item ? '.updated' : '.added')));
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

  // Language switch: redraw whatever screen is showing (the app keeps its route; an open editor closes).
  var redraw = null;
  I18N.onChange(function () {
    if (!redraw) return;
    redraw();
    var b = document.querySelector('[data-lang-toggle]'); if (b) b.focus();
  });

  boot();
})();
