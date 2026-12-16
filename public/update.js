/*
 * NyuciYuk Suite update prompt, shared by the vanilla apps (Balance Sheet, Kartu Kredit). Keep this file byte-identical in both.
 *
 * - The installed app resumes from memory, so after a release it can keep running old code for days. This compares the
 *   build id in <meta name="suite-build"> with the live one from ./api/version and offers a reload when they differ.
 * - Checks when the page becomes visible again, when it comes back online and every 15 minutes while visible: one request
 *   at a time, at most one per 30 seconds. Without the meta tag, or when a check fails, nothing happens.
 * - Never reloads by itself: someone may be typing. "Not now" hides the banner until the page becomes visible again at
 *   least 30 minutes later.
 * - Load it after i18n.js (it registers its own strings). The styles are in shared.css.
 */
(function () {
  'use strict';
  var EVERY = 15 * 60 * 1000;
  var MIN_GAP = 30 * 1000;
  var TIMEOUT = 15 * 1000;
  var SNOOZE = 30 * 60 * 1000;
  var BUILD = /^[0-9a-f]{10}$/;

  I18N.add({
    en: { 'update.text': 'A new version is available.', 'update.reload': 'Update', 'update.later': 'Not now' },
    id: { 'update.text': 'Versi baru sudah tersedia.', 'update.reload': 'Perbarui', 'update.later': 'Nanti saja' }
  });

  var meta = document.querySelector('meta[name="suite-build"]');
  var own = meta ? meta.getAttribute('content') : '';
  if (!BUILD.test(own)) return;

  var found = false, busy = false, last = 0, later = 0, snoozed = 0, every = 0;
  var bar = null;

  function visible() { return document.visibilityState === 'visible'; }

  /* ---------- check ---------- */
  function check() {
    if (found || busy || later || !visible()) return;
    // Too soon after the previous check: run once the gap is over instead of dropping it. A phone that wakes up
    // often fails its first request and comes online a moment later.
    var wait = last + MIN_GAP - Date.now();
    if (wait > 0) { later = setTimeout(function () { later = 0; check(); }, wait); return; }
    busy = true;
    last = Date.now();
    // A request that hangs (the phone went to sleep) must not block later checks.
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, TIMEOUT);
    fetch('./api/version', { cache: 'no-store', signal: ctl.signal }).then(function (r) {
      return r.status === 200 ? r.json() : null;
    }).then(function (j) {
      if (!j || typeof j.build !== 'string' || !BUILD.test(j.build) || j.build === own) return;
      found = true;
      clearInterval(every);
      show();
    }).catch(function () {}).then(function () { clearTimeout(timer); busy = false; });
  }

  /* ---------- banner ---------- */
  function label() {
    if (!bar) return;
    bar.querySelector('.update-text').textContent = I18N.t('update.text');
    bar.querySelector('[data-update="reload"]').textContent = I18N.t('update.reload');
    var x = bar.querySelector('[data-update="later"]');
    x.title = I18N.t('update.later');
    x.setAttribute('aria-label', I18N.t('update.later'));
  }
  function show() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'update-banner';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<span class="update-text"></span>' +
      '<button type="button" class="btn primary" data-update="reload"></button>' +
      '<button type="button" class="update-x" data-update="later"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>';
    bar.querySelector('[data-update="reload"]').addEventListener('click', function () { this.disabled = true; location.reload(); });
    bar.querySelector('[data-update="later"]').addEventListener('click', function () { snoozed = Date.now(); bar.remove(); bar = null; });
    document.body.appendChild(bar);
    label();
  }

  function resume() {
    if (!visible()) return;
    if (!found) check();
    else if (Date.now() - snoozed >= SNOOZE) show();
  }

  I18N.onChange(label);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', function (e) { if (e.persisted) resume(); });
  window.addEventListener('online', check);
  every = setInterval(check, EVERY);
})();
