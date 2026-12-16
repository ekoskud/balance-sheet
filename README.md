# My Balance Sheet

[![CI](https://github.com/ekoskud/balance-sheet/actions/workflows/ci.yml/badge.svg)](https://github.com/ekoskud/balance-sheet/actions/workflows/ci.yml)

A small self-hosted web app to record the **current balance of each bank account** (no transactions), your **personal assets** (with acquired date and estimated value) and your **debts** (loans, credit cards, mortgages, with optional interest rate). Your data lives in a SQLite file on your own server. Part of the Ledger Suite, together with Kartu Kredit Tracker and Garasi.

## Features

- Single-user, PIN-only sign-in: a 6-digit PIN (hashed with bcrypt, sessions in the database; 5 wrong PINs lock sign-in for 15 minutes)
- Separate pages for bank balances, personal assets and debts, each with search and sorting
- An overview with net worth (what you own minus what you owe), a trend chart with 1M / 3M / 1Y / All ranges, where your money is, and suggestions worth a look (stale balances, missing rates, high-interest debts)
- Multiple currencies with exchange rates you set yourself
- CSV export of every list, plus a full JSON backup you can restore on this or another server
- Automatic daily SQLite backups on the server
- English and Indonesian interface
- Privacy mode that hides every amount (eye button or Settings, shared with the other suite apps), light / dark / system theme, and optional auto-lock after inactivity
- Keyboard shortcuts on list pages: `n` adds a record, `/` searches
- No third-party requests: no CDN, no analytics, self-hosted fonts

## Quick start

Requires **Node.js 22.13 or newer** (built-in `node:sqlite`; Node 24 works). The app listens on http://localhost:5000; open it and choose your PIN.

### Local (Node.js)

```bash
npm ci
npm start
```

The database is created at `./data/balance-sheet.db`. To use a settings file: `cp .env.example .env`, edit it, then `node --env-file=.env server.js`.

### Windows

Install [Node.js](https://nodejs.org) 22.13 or newer, then double-click `start.bat`. The first run installs dependencies; after that it starts the server and opens http://localhost:5000 in your browser. Data is kept in the `data` folder next to the file. By default only this computer can reach it; edit `HOST` in `start.bat` to `0.0.0.0` to allow other devices on your network.

### Docker

```bash
docker compose up -d --build
```

The database is kept in the `balance-sheet-data` Docker volume (`/data` in the container) and the port is published on `127.0.0.1:5000` only. The image runs as the unprivileged `node` user and has a health check on `/api/health`. `docker-compose.yml` sets `COOKIE_SECURE=false` and `TRUST_PROXY=0`; change them when the app is served over HTTPS behind a proxy.

## Configuration

Environment variables; all are optional. [`.env.example`](.env.example) lists them with their defaults.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5000` | Port to listen on |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Address to bind to |
| `DATA_DIR` | `./data` (`/data` in Docker) | Folder for the SQLite database |
| `COOKIE_SECURE` | `true` | The session cookie is `Secure` unless this is `false` or `0`. Browsers accept Secure cookies on `http://localhost`; set `false` only for plain-http access from another device |
| `TRUST_PROXY` | (empty: none) | Number of reverse proxies in front of the app, for example `1` |
| `ALLOWED_HOSTS` | (none) | Comma-separated host names the app answers to besides localhost (required behind a proxy, for example `balance.example.com`) |
| `HUB_URL` | (none) | Optional link back to a dashboard (a path such as `/` or an `http(s)://` URL); when set, a "Dashboard" button appears in the sidebar, mobile top bar and sign-in screen |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Folder for automatic backups |
| `BACKUP_KEEP` | `14` | Number of automatic backups to keep |
| `BACKUP_INTERVAL_HOURS` | `24` | Hours between automatic backups; `0` turns them off |

## Running behind a reverse proxy or a path prefix

The app is meant to sit behind a reverse proxy that provides HTTPS (Caddy, nginx, Traefik, Cloudflare Tunnel). Set `TRUST_PROXY=1` and add the public host name to `ALLOWED_HOSTS`; requests for any other host are refused (`421`). Keep the proxy's `Host` header as is (Caddy and nginx `proxy_set_header Host $host` do). Example Caddyfile:

```
balance.example.com {
  reverse_proxy localhost:5000
}
```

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

Without HTTPS, PINs and sessions travel unencrypted, so use plain http only on a trusted home network. A 6-digit PIN is much easier to guess than a password: keep the app on a trusted network or behind HTTPS and a reverse proxy.

## Language

The interface is available in English (default) and Indonesian. The **EN / ID** button in the sidebar and on the sign-in screen switches it. The choice is stored in the browser under the `suite-lang` key, shared by every Ledger Suite app on the same origin and synced across open tabs; it is never guessed from the browser language. CSV headers follow the interface language. Wording follows [docs/i18n-glossary.md](docs/i18n-glossary.md).

## Hide amounts

The eye button in the sidebar and the switch in Settings → Appearance mask every amount on screen. The choice is stored in the browser under the `suite-hide` key (`1` / `0`), shared by every suite app on the same origin and synced across open tabs; the old `bs.hide` setting is carried over once. Percentages, counts, dates, the values in edit forms, exports and backups are not masked.

## Backup and restore

- **From the app:** Settings → Data & backup → **Download backup** saves one JSON file with all your records, exchange rates, base currency and trend history. It never contains your PIN. **Restore from backup** in the same place checks the whole file first, then replaces everything; you stay signed in and your PIN does not change. Files can be up to 20 MB.
- **CSV files** are for viewing in a spreadsheet app and cannot be restored.
- **Automatic:** the server writes a consistent copy of the database (`VACUUM INTO`, safe while running) to `data/backups/` every 24 hours and keeps the last 14 (see `BACKUP_*` above).
- **Restore a database backup:** stop the app, then run `node restore.js data/backups/<file>.db`. It checks the file first and keeps the current database as `balance-sheet.db.before-restore-<time>`. With Docker:

  ```bash
  docker compose stop balance-sheet
  docker compose run --rm balance-sheet node restore.js /data/backups/<file>.db
  docker compose start balance-sheet
  ```

- **Manual copy:** copy `data/balance-sheet.db` while the app is stopped.

### Forgot your PIN, or upgrading an older account

Accounts created before PIN sign-in sign in once with their old password (type it into the PIN box) and are then asked to choose a PIN. If you forget a PIN, set a new one from the command line (this also signs out all devices):

```bash
node reset-pin.js          # prompts for the new PIN, so it stays out of shell history
# Docker:
docker compose exec -it balance-sheet node reset-pin.js
```

Passing the PIN as an argument (`node reset-pin.js 123456`) still works for scripts.

## Development

```bash
npm ci
npm test                   # API tests against an in-memory database
```

The tests cover sign-in and PIN lockout, data isolation between users, validation, rates and snapshots, CSV export, rate limiting, backup/restore, and the shared hide-amounts setting.

[GitHub Actions](.github/workflows/ci.yml) runs on every push and pull request to `main`: a syntax check of every JavaScript file (`node --check`), the tests on the Node.js version in [`.nvmrc`](.nvmrc), and a Docker build for `linux/amd64` and `linux/arm64` (not pushed). [Dependabot](.github/dependabot.yml) proposes weekly npm, Docker and GitHub Actions updates.

### How it works

- `server.js` starts the server; `app.js` holds the API; `db.js` holds the schema and migrations; `backup.js` and `restore.js` handle backups.
- `public/` is the browser app (vanilla JavaScript, no build step); `public/strings.js` holds the English and Indonesian texts. `theme.js`, `privacy.js` and `i18n.js` hold the settings shared with the other suite apps; `update.js` offers a reload when a newer release is live.
- Amounts are stored as whole minor units (cents, or whole rupiah/yen/won) so sums do not drift.
- The trend line stores one snapshot per day of your totals in your base currency. It starts once you have saved on two different days.
- Changing the base currency clears exchange rates and the trend, because old numbers would no longer match.
- "Updated" dates on a balance move only when the amount or currency changes, not when you edit the note.

### API

All data routes need the session cookie. JSON in, JSON out. Each change returns the full current state.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Health check (used by the Docker image) |
| `GET /api/version` | Build id of the front end, no sign-in needed (used by the update prompt) |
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
| `GET /api/export/backup.json`, `POST /api/import` | Full backup and restore (restore replaces everything; body up to 20 MB) |
| `POST /api/auth/logout-others` | Sign out every other device |

## License

No license has been chosen for this project yet. The bundled Geist fonts are under the SIL Open Font License ([public/fonts/OFL.txt](public/fonts/OFL.txt)).
