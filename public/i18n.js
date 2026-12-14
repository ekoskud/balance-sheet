/*
 * Ledger Suite i18n core, shared by every app in the suite (hub, Balance Sheet, Kartu Kredit, Garasi).
 * Keep this file byte-identical in all apps; app strings live in strings.js and are registered with I18N.add().
 *
 * - Languages: "en" (default) and "id". Never auto-detected; the user's choice is stored in localStorage
 *   under "suite-lang", shared by every app on the same origin, and synced across open tabs.
 * - t(key, vars): "{name}" placeholders are filled from vars. A value may be an object of plural forms
 *   ({ one, other }) picked with Intl.PluralRules from vars.count.
 * - Any element with [data-lang-toggle] switches the language on click; [data-i18n="key"] elements get
 *   their text replaced on load and on every change. Apps re-render via I18N.onChange(fn).
 */
(function () {
  'use strict';
  var KEY = 'suite-lang';
  var LANGS = ['en', 'id'];
  var LOCALES = { en: 'en-US', id: 'id-ID' };
  var dict = { en: { 'lang.label': 'Language' }, id: { 'lang.label': 'Bahasa' } };
  var server = { en: [], id: [] };
  var subs = [];

  function read() {
    try { var v = localStorage.getItem(KEY); return LANGS.indexOf(v) >= 0 ? v : 'en'; } catch (e) { return 'en'; }
  }
  var lang = read();

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function fill(s, vars) {
    return vars ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; }) : String(s);
  }
  function pick(forms, n) {
    var cat;
    try { cat = new Intl.PluralRules(LOCALES[lang]).select(Number(n)); } catch (e) { cat = Number(n) === 1 ? 'one' : 'other'; }
    return has(forms, cat) ? forms[cat] : forms.other;
  }
  function t(key, vars) {
    var s = has(dict[lang], key) ? dict[lang][key] : has(dict.en, key) ? dict.en[key] : key;
    if (s && typeof s === 'object') s = pick(s, vars && vars.count);
    return fill(s, vars);
  }
  // Server messages stay English in the API; known ones are mapped here. A rule is [exact string or RegExp, template],
  // where a RegExp template is either a string using "$1".. for captured groups or a function(match, ...groups).
  function srv(msg) {
    var m = String(msg == null ? '' : msg), rules = server[lang] || [];
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i][0], to = rules[i][1];
      if (typeof r === 'string') { if (r === m) return to; continue; }
      var g = m.match(r);
      if (g) return typeof to === 'function' ? to.apply(null, g) : m.replace(r, to);
    }
    return m;
  }
  function apply() {
    document.documentElement.lang = lang;
    var els = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-i18n');
      if (has(dict[lang], k) || has(dict.en, k)) els[i].textContent = t(k);
    }
  }
  function emit() {
    apply();
    for (var i = 0; i < subs.length; i++) { try { subs[i](lang); } catch (e) { setTimeout(function () { throw e; }); } }
  }
  function set(l) {
    if (LANGS.indexOf(l) < 0 || l === lang) return;
    lang = l;
    try { localStorage.setItem(KEY, l); } catch (e) {}
    emit();
  }

  window.I18N = {
    t: t,
    srv: srv,
    set: set,
    get lang() { return lang; },
    get locale() { return LOCALES[lang]; },
    get next() { return LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]; },
    // Short code shown on the toggle ("EN" / "ID").
    get code() { return lang.toUpperCase(); },
    toggle: function () { set(this.next); },
    add: function (d, rules) {
      for (var l in d) { if (!dict[l]) dict[l] = {}; for (var k in d[l]) dict[l][k] = d[l][k]; }
      for (var r in rules || {}) server[r] = (server[r] || []).concat(rules[r]);
      apply();
    },
    onChange: function (fn) { subs.push(fn); }
  };

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-lang-toggle]');
    if (b) { e.preventDefault(); window.I18N.toggle(); }
  });
  // Another tab (or another app on this origin) changed the language.
  window.addEventListener('storage', function (e) {
    if (e.key !== KEY && e.key !== null) return;
    var l = read();
    if (l !== lang) { lang = l; emit(); }
  });
  apply();
})();
