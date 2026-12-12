'use strict';
// Backup + restore round trip on a throwaway database. Run: npm test
const os = require('node:os'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { backupNow, listBackups } = require('../backup');
const { restore } = require('../restore');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-backup-'));
const dbFile = path.join(dir, 'balance-sheet.db'), bdir = path.join(dir, 'backups');
let db = new DatabaseSync(dbFile);
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE users (id INTEGER PRIMARY KEY); CREATE TABLE cards (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (1); INSERT INTO cards (name) VALUES ('BCA Visa');");

const file = backupNow(db, { dir: bdir, prefix: 'balance-sheet', keep: 3 });
assert.ok(fs.existsSync(file) && !fs.existsSync(file + '.partial'));
db.exec("DELETE FROM cards; INSERT INTO cards (name) VALUES ('after backup');");

// Restoring while the database is open is refused.
assert.throws(() => restore(file, dbFile), /Stop the app first/);
db.close();
// Damaged or unrelated files are rejected and the live database is left alone.
fs.writeFileSync(path.join(dir, 'junk.db'), 'not a database');
assert.throws(() => restore(path.join(dir, 'junk.db'), dbFile));

const { saved } = restore(file, dbFile);
db = new DatabaseSync(dbFile);
assert.deepEqual(db.prepare('SELECT name FROM cards').all().map((r) => r.name), ['BCA Visa']);
assert.equal(new DatabaseSync(saved).prepare('SELECT name FROM cards').get().name, 'after backup');

// Retention keeps only the newest N backups.
for (let i = 0; i < 4; i++) backupNow(db, { dir: bdir, prefix: 'balance-sheet', keep: 3 });
assert.equal(listBackups(bdir, 'balance-sheet').length, 3);
db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('Backup and restore tests passed');
