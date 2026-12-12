'use strict';
// Automatic SQLite backups: a consistent copy via VACUUM INTO (safe while the app is running),
// written to a temp name and renamed so a half-written file never looks like a backup.
const fs = require('node:fs');
const path = require('node:path');

function stamp(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function listBackups(dir, prefix) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.startsWith(prefix + '-') && f.endsWith('.db'))
    .sort()
    .map((f) => path.join(dir, f));
}

/** db: any object with exec(sql) on the live database. Returns the new backup file path. */
function backupNow(db, { dir, prefix, keep = 14 }) {
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, `${prefix}-${stamp()}.db`);
  for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${prefix}-${stamp()}-${i}.db`);
  const tmp = file + '.partial';
  fs.rmSync(tmp, { force: true });
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  fs.renameSync(tmp, file);
  const all = listBackups(dir, prefix);
  for (const old of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(old, { force: true });
  return file;
}

/** Backs up now if the newest backup is older than the interval, then every interval. */
function scheduleBackups(db, { dir, prefix, keep, intervalHours = 24, log = console }) {
  if (!(intervalHours > 0)) return null;
  const every = intervalHours * 3600e3;
  let timer = null;
  const run = () => {
    try { log.log(`Backup written: ${backupNow(db, { dir, prefix, keep })}`); }
    catch (e) { log.error(`Backup failed: ${e.message}`); }
    timer = setTimeout(run, every);
    timer.unref();
  };
  const newest = listBackups(dir, prefix).pop();
  const age = newest ? Date.now() - fs.statSync(newest).mtimeMs : Infinity;
  timer = setTimeout(run, Math.max(5e3, every - age));
  timer.unref();
  return { stop: () => clearTimeout(timer) };
}

module.exports = { backupNow, scheduleBackups, listBackups };
