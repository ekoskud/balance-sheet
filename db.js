'use strict';
// Uses Node's built-in SQLite (node:sqlite, Node 22.13+), so nothing needs compiling.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const MIGRATIONS = [
  // 1: initial schema
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    base_currency TEXT NOT NULL DEFAULT 'IDR',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- Amounts are stored as integer minor units (e.g. cents) to avoid float drift.
  CREATE TABLE accounts (
    id            TEXT PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank          TEXT NOT NULL,
    name          TEXT NOT NULL DEFAULT '',
    type          TEXT NOT NULL,
    currency      TEXT NOT NULL,
    balance_minor INTEGER NOT NULL,
    note          TEXT NOT NULL DEFAULT '',
    updated_on    TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX accounts_user ON accounts(user_id);

  CREATE TABLE assets (
    id             TEXT PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    category       TEXT NOT NULL,
    currency       TEXT NOT NULL,
    value_minor    INTEGER NOT NULL,
    acquired_on    TEXT NOT NULL DEFAULT '',
    note           TEXT NOT NULL DEFAULT '',
    updated_on     TEXT NOT NULL,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX assets_user ON assets(user_id);

  -- Exchange rate: how many base-currency units equal 1 unit of "currency".
  CREATE TABLE rates (
    user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    currency TEXT NOT NULL,
    rate     REAL NOT NULL,
    PRIMARY KEY (user_id, currency)
  );

  -- One row per user per day, in the user's base currency, for the trend line.
  CREATE TABLE snapshots (
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day            TEXT NOT NULL,
    accounts_total REAL NOT NULL,
    assets_total   REAL NOT NULL,
    PRIMARY KEY (user_id, day)
  );
  `,
  // 2: sign in with a username instead of an email address
  `ALTER TABLE users RENAME COLUMN email TO username;`,
  // 3: sign in with a 6-digit PIN. Existing accounts keep their old password
  // (pin_set = 0) until they sign in once and choose a PIN. password_hash now holds the PIN hash.
  `ALTER TABLE users ADD COLUMN pin_set INTEGER NOT NULL DEFAULT 0;`,
  // 4: debts (loans, credit cards, mortgages) so the balance sheet has both sides.
  // balance_minor is the amount owed (a positive number); interest_rate is an optional yearly %.
  `
  CREATE TABLE liabilities (
    id            TEXT PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    lender        TEXT NOT NULL DEFAULT '',
    type          TEXT NOT NULL,
    currency      TEXT NOT NULL,
    balance_minor INTEGER NOT NULL,
    interest_rate REAL,
    note          TEXT NOT NULL DEFAULT '',
    updated_on    TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX liabilities_user ON liabilities(user_id);
  ALTER TABLE snapshots ADD COLUMN liabilities_total REAL NOT NULL DEFAULT 0;
  `,
];

function migrate(raw) {
  const current = raw.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    raw.exec('BEGIN');
    try {
      raw.exec(MIGRATIONS[v]);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
      raw.exec('COMMIT');
    } catch (e) {
      raw.exec('ROLLBACK');
      throw e;
    }
  }
}

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA foreign_keys = ON');
  migrate(raw);

  let depth = 0;
  return {
    prepare: (sql) => raw.prepare(sql),
    exec: (sql) => raw.exec(sql),
    // db.transaction(fn) returns a function that runs fn inside BEGIN/COMMIT (ROLLBACK on error).
    transaction(fn) {
      return (...args) => {
        if (depth > 0) return fn(...args);
        raw.exec('BEGIN');
        depth++;
        try {
          const out = fn(...args);
          raw.exec('COMMIT');
          return out;
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        } finally {
          depth--;
        }
      };
    },
    close: () => raw.close(),
  };
}

module.exports = { openDb };
