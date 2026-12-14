/*
 * Ledger Suite theme core, shared by the vanilla apps (Balance Sheet, Kartu Kredit). Keep this file byte-identical in both.
 *
 * - Choices: "system" (default, follows prefers-color-scheme), "light" and "dark". Stored in localStorage under
 *   "suite-theme", shared by every app on the same origin and synced across open tabs, like "suite-lang" in i18n.js.
 * - Load it from <head> as a blocking script: it sets <html data-theme> before the first paint.
 * - One-time migration: if "suite-theme" is unset, the app's old per-app key (picked by <html data-app>) is copied over.
 *   Only "suite-theme" is written afterwards.
 * - Apps read SuiteTheme.value, change it with SuiteTheme.set(v) / SuiteTheme.cycle() and re-render via SuiteTheme.onChange(fn).
 */
(function () {
  'use strict';
  var KEY = 'suite-theme';
  var THEMES = ['system', 'light', 'dark'];
  var LEGACY = { balance: 'bs.theme', kartu: 'kk-theme', garasi: 'garasi-theme' };
  var root = document.documentElement;
  var subs = [];

  function valid(v) { return THEMES.indexOf(v) >= 0; }
  function read() {
    try { var v = localStorage.getItem(KEY); return valid(v) ? v : 'system'; } catch (e) { return 'system'; }
  }
  (function migrate() {
    try {
      if (localStorage.getItem(KEY) != null) return;
      var old = LEGACY[root.getAttribute('data-app')];
      var v = old ? localStorage.getItem(old) : null;
      if (valid(v)) localStorage.setItem(KEY, v);
    } catch (e) {}
  })();
  var theme = read();

  function apply() {
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    else root.removeAttribute('data-theme');
  }
  function emit() {
    apply();
    for (var i = 0; i < subs.length; i++) { try { subs[i](theme); } catch (e) { setTimeout(function () { throw e; }); } }
  }
  function set(v) {
    if (!valid(v) || v === theme) return;
    theme = v;
    try { localStorage.setItem(KEY, v); } catch (e) {}
    emit();
  }

  window.SuiteTheme = {
    list: THEMES.slice(),
    get value() { return theme; },
    // The choice after the current one (System -> Light -> Dark -> System), used by the sidebar toggle.
    get next() { return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]; },
    set: set,
    cycle: function () { set(this.next); },
    onChange: function (fn) { subs.push(fn); }
  };

  // Another tab (or another app on this origin) changed the theme.
  window.addEventListener('storage', function (e) {
    if (e.key !== KEY && e.key !== null) return;
    var v = read();
    if (v !== theme) { theme = v; emit(); }
  });
  apply();
})();
