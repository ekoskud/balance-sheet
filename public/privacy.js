/*
 * Ledger Suite "hide amounts" core, shared by the vanilla apps (Balance Sheet, Kartu Kredit). Keep this file byte-identical in both.
 *
 * - Stored in localStorage under "suite-hide" ("1" / "0", default "0"), shared by every app on the same origin and synced
 *   across open tabs, like "suite-theme" in theme.js and "suite-lang" in i18n.js.
 * - One-time migration: if "suite-hide" is unset, Balance Sheet's old "bs.hide" is copied over. Only "suite-hide" is written afterwards.
 * - Apps read SuitePrivacy.hidden in their money formatters (returning SuitePrivacy.MASK), change it with
 *   SuitePrivacy.set(bool) / SuitePrivacy.toggle() and re-render via SuitePrivacy.onChange(fn).
 */
(function () {
  'use strict';
  var KEY = 'suite-hide';
  var LEGACY = 'bs.hide';
  var subs = [];

  function read() { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } }
  (function migrate() {
    try {
      if (localStorage.getItem(KEY) != null) return;
      var old = localStorage.getItem(LEGACY);
      if (old === '1' || old === '0') localStorage.setItem(KEY, old);
    } catch (e) {}
  })();
  var hidden = read();

  function emit() {
    for (var i = 0; i < subs.length; i++) { try { subs[i](hidden); } catch (e) { setTimeout(function () { throw e; }); } }
  }
  function set(v) {
    v = !!v;
    if (v === hidden) return;
    hidden = v;
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {}
    emit();
  }

  window.SuitePrivacy = {
    MASK: '••••••',
    get hidden() { return hidden; },
    set: set,
    toggle: function () { set(!hidden); },
    onChange: function (fn) { subs.push(fn); }
  };

  function recheck() {
    var v = read();
    if (v !== hidden) { hidden = v; emit(); }
  }
  // Another tab (or another app on this origin) changed the setting.
  window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) recheck(); });
  // A page restored by the Back button (back/forward cache) missed the events sent while it was frozen.
  window.addEventListener('pageshow', function (e) { if (e.persisted) recheck(); });
})();
