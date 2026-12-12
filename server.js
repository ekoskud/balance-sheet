'use strict';
const path = require('path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { scheduleBackups } = require('./backup');

const port = Number(process.env.PORT || 5000);
// Localhost only by default. Docker sets HOST=0.0.0.0 inside the container; compose publishes on 127.0.0.1.
const host = process.env.HOST || '127.0.0.1';
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');

const db = openDb(path.join(dataDir, 'balance-sheet.db'));
// Figma Make shows the dev server inside a cross-site iframe, so only there the app may be
// framed by Figma and its session cookie must be partitioned (SameSite=None; Secure).
const inFigma = !!process.env.FIGMA;
// Link back to a hub/dashboard; only http(s) URLs or same-origin paths are accepted.
const hubUrl = /^(https?:\/\/|\/(?![/\\]))/i.test(process.env.HUB_URL || '') ? process.env.HUB_URL : null;
const app = createApp({
  db,
  // Browsers accept Secure cookies on http://localhost, so Secure is on unless explicitly disabled
  // (needed only for plain-http access from another device).
  cookieSecure: inFigma || !/^(false|0)$/i.test(process.env.COOKIE_SECURE || ''),
  allowedHosts: (process.env.ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean),
  allowAnyHost: inFigma,
  trustProxy: process.env.TRUST_PROXY || '',
  hubUrl,
  ...(inFigma && {
    cookieSameSite: 'none',
    cookiePartitioned: true,
    frameAncestors: "'self' https://www.figma.com https://*.figma.com https://*.figma.site",
  }),
});

app.pruneSessions();
const backups = scheduleBackups(db, {
  dir: process.env.BACKUP_DIR || path.join(dataDir, 'backups'),
  prefix: 'balance-sheet',
  keep: Number(process.env.BACKUP_KEEP) || 14,
  intervalHours: process.env.BACKUP_INTERVAL_HOURS === undefined ? 24 : Number(process.env.BACKUP_INTERVAL_HOURS),
});
const prune = setInterval(() => app.pruneSessions(), 3600 * 1000);
prune.unref();

const server = app.listen(port, host, () => {
  console.log(`Balance sheet running on http://${host}:${port} (data in ${dataDir})`);
});

function shutdown() {
  if (backups) backups.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
