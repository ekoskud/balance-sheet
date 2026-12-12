'use strict';
// Set a new 6-digit PIN for an account (forgotten PIN, or moving an old account to PIN sign-in).
// Usage:  node reset-pin.js            (prompts, so the PIN stays out of shell history)
//         node reset-pin.js <6-digit PIN>
// Docker: docker compose exec balance-sheet node reset-pin.js
const path = require('path');
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { openDb } = require('./db');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Hide typed characters when running in a real terminal.
  rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); }));
}

async function main() {
  let pin = process.argv[2];
  if (!pin) {
    pin = await ask('New 6-digit PIN: ');
    if (pin !== (await ask('Repeat PIN: '))) { console.error('The two PINs do not match.'); process.exit(1); }
  }
  if (!/^\d{6}$/.test(pin || '')) {
    console.error('Use a PIN of exactly 6 digits. Usage: node reset-pin.js [6-digit PIN]');
    process.exit(1);
  }
  const db = openDb(path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'balance-sheet.db'));
  const user = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
  if (!user) { console.error('Nothing to reset: no PIN has been set up yet.'); process.exit(1); }
  db.prepare('UPDATE users SET password_hash = ?, pin_set = 1 WHERE id = ?').run(bcrypt.hashSync(pin, 12), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  console.log('PIN updated. All devices were signed out.');
  db.close();
}
main();
