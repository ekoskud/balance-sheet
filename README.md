# My Balance Sheet

A small self-hosted web app to record the **current balance of each bank account** (no transactions), your **personal assets** (with acquired date and estimated value) and your **debts** (loans, credit cards, mortgages, with optional interest rate). Your data lives in a SQLite file on your own server.

- Single-user, PIN-only sign-in: a 6-digit PIN (hashed with bcrypt, sessions in the database; 5 wrong PINs lock sign-in for 15 minutes)
- Separate pages for bank balances, personal assets and debts, each with search and sorting
- An overview with net worth (what you own minus what you owe), a trend chart with 1M / 3M / 1Y / All ranges, where your money is, and suggestions worth a look (stale balances, missing rates, high-interest debts)
- Multiple currencies with exchange rates you set yourself
- CSV export of every list, plus a full JSON backup you can restore on this or another server
- Privacy mode that hides every amount, light / dark / system theme, and optional auto-lock after inactivity
- Keyboard shortcuts on list pages: `n` adds a record, `/` searches
- No third-party requests: no CDN, no analytics, system fonts only

## Run it

### With Docker (recommended)

```bash
docker compose up -d --build
```

Open http://localhost:5000 and choose your PIN. The database is kept in the `balance-sheet-data` Docker volume.

### On Windows

Install [Node.js](https://nodejs.org) 22.13 or newer, then double-click `start.bat`. The first run installs dependencies; after that it starts the server and opens http://localhost:5000 in your browser. Data is kept in the `data` folder next to the file. By default only this computer can reach it; edit `HOST` in `start.bat` to `0.0.0.0` to allow other devices on your network.

### With Node.js 22.13 or newer (Node 24 works)

```bash
npm install
npm start
```

Open http://localhost:5000. The database is created at `./data/balance-sheet.db`.

## Settings

Environment variables (see `.env.example`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5000` | Port to listen on |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Address to bind to |
| `DATA_DIR` | `./data` (`/data` in Docker) | Folder for the SQLite database |
| `COOKIE_SECURE` | `false` | Set to `true` when served over HTTPS |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front of the app |
| `ALLOWED_HOSTS` | (none) | Comma-separated host names the app answers to besides localhost (required behind a proxy, for example `balance.example.com`) |
| `HUB_URL` | (none) | Optional link back to a dashboard; when set, a "Dashboard" button appears in the sidebar, mobile top bar and sign-in screen |

## Putting it on the internet

The app is meant to sit behind a reverse proxy that provides HTTPS (Caddy, nginx, Traefik). Then set `COOKIE_SECURE=true` and `TRUST_PROXY=1`. Example Caddyfile:

```
balance.example.com {
  reverse_proxy localhost:5000
}
```

Add the public host name to `ALLOWED_HOSTS`; requests for any other host are refused (`421`). Keep the proxy's `Host` header as is (Caddy and nginx `proxy_set_header Host $host` do).

### Under a path prefix

Every URL in the browser app is relative, so it can also be served under a sub-path, with the proxy stripping the prefix. Example for `https://example.com/balance/`:

```
example.com {
  redir /balance /balance/ 308
  handle_path /balance/* {
    reverse_proxy localhost:5000
  }
}
```

The page must be opened with the trailing slash (`/balance/`), hence the redirect. Set `ALLOWED_HOSTS=example.com`, and optionally `HUB_URL=/` to link back to the site's dashboard.

Without HTTPS, PINs and sessions travel unencrypted, so use it only on a trusted home network.

## Forgot your PIN, or upgrading an older account

Accounts created before PIN sign-in sign in once with their old password (type it into the PIN box) and are then asked to choose a PIN. If you forget a PIN, set a new one from the command line (this also signs out all devices):

```bash
node reset-pin.js          # prompts for the new PIN, so it stays out of shell history
# Docker:
docker compose exec -it balance-sheet node reset-pin.js
```

Passing the PIN as an argument (`node reset-pin.js 123456`) still works for scripts.

A 6-digit PIN is much easier to guess than a password. Keep the app on a trusted network or behind HTTPS and a reverse proxy.

## Backups

The easiest way: **Settings → Export & backup → Download backup**. Restore it from the same place.

Everything is also in one SQLite file. With Docker:

```bash
docker compose exec balance-sheet node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/balance-sheet.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose cp balance-sheet:/data/backup.db ./backup.db
```

Without Docker, copy `data/balance-sheet.db` while the app is stopped.

## How it works

- `server.js` starts the server; `app.js` holds the API; `db.js` holds the schema and migrations.
- Amounts are stored as whole minor units (cents, or whole rupiah/yen/won) so sums do not drift.
- The trend line stores one snapshot per day of your totals in your base currency. It starts once you have saved on two different days.
- Changing the base currency clears exchange rates and the trend, because old numbers would no longer match.
- "Updated" dates on a balance move only when the amount or currency changes, not when you edit the note.

## Tests

```bash
npm test
```

Runs API tests against an in-memory database: sign-in and PIN lockout, data isolation between users, validation, rates and snapshots, CSV export, rate limiting.

## API

All data routes need the session cookie. JSON in, JSON out. Each change returns the full current state.

| Route | Purpose |
| --- | --- |
| `GET /api/config` | Client settings (`hubUrl`) |
| `GET /api/auth/status` | Whether any user exists and whether registration is open |
| `POST /api/auth/register`, `/login`, `/logout`, `/pin` | Account handling |
| `GET /api/state` | Everything for the signed-in user |
| `POST /api/accounts`, `PUT/DELETE /api/accounts/:id` | Bank balances |
| `POST /api/assets`, `PUT/DELETE /api/assets/:id` | Personal assets |
| `POST /api/liabilities`, `PUT/DELETE /api/liabilities/:id` | Debts |
| `PUT /api/settings` | Base currency |
| `PUT/DELETE /api/rates/:currency` | Exchange rates |
| `GET /api/export/accounts.csv`, `/assets.csv`, `/liabilities.csv` | CSV export |
| `GET /api/export/backup.json`, `POST /api/import` | Full backup and restore (restore replaces everything) |
| `POST /api/auth/logout-others` | Sign out every other device |
