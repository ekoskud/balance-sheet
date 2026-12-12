'use strict';
// Restore a backup made by backup.js. Stop the app first.
// Usage: node restore.js <backup-file> [--force]
// Docker: see README ("Backups").
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function restore(backupFile, dbFile, { force = false } = {}) {
  if (!fs.existsSync(backupFile)) throw new Error(`Backup not found: ${backupFile}`);
  // Reject damaged or unrelated files before touching the live database.
  const check = new DatabaseSync(backupFile, { readOnly: true });
  try {
    const ok = check.prepare('PRAGMA integrity_check').get();
    if (Object.values(ok)[0] !== 'ok') throw new Error('The backup file is damaged.');
    if (!check.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()) throw new Error('This file is not a backup of this app.');
  } finally { check.close(); }

  // A -wal/-shm file next to the database means it is open (or was not closed cleanly).
  if (!force && (fs.existsSync(dbFile + '-wal') || fs.existsSync(dbFile + '-shm'))) {
    throw new Error('The database looks open. Stop the app first (or pass --force if it crashed).');
  }
  let saved = null;
  if (fs.existsSync(dbFile)) {
    saved = `${dbFile}.before-restore-${Date.now()}`;
    const cur = new DatabaseSync(dbFile);
    try { cur.exec(`VACUUM INTO '${saved.replace(/'/g, "''")}'`); } finally { cur.close(); }
  }
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  for (const f of [dbFile + '-wal', dbFile + '-shm', dbFile]) fs.rmSync(f, { force: true });
  fs.copyFileSync(backupFile, dbFile);
  return { saved };
}

module.exports = { restore };

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('Usage: node restore.js <backup-file> [--force]'); process.exit(1); }
  const db = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'balance-sheet.db');
  try {
    const { saved } = restore(path.resolve(file), db, { force: args.includes('--force') });
    console.log(`Restored ${file} to ${db}.` + (saved ? ` The previous database was kept as ${saved}.` : ''));
  } catch (e) { console.error(e.message); process.exit(1); }
}
