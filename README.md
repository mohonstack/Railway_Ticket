# Railway Ticket Booking System (Bangladesh)

Portfolio project: full-stack railway ticket booking with **simulated** trains, fares, and seat inventory.
Not affiliated with Bangladesh Railway. The only real external integration is optional **SSLCommerz hosted checkout** (sandbox by default); no NID, SMS, or email integrations.

**Status:** functional MVP — client UI pages + API business modules (`search`, `stations`, `auth`, `admin` dashboard, `payments` mock sandbox + SSLCommerz hosted checkout, `bookings`) are implemented; tests cover all of them.

**Stack:** Next.js + React + Tailwind CSS + DaisyUI (`client/`) · Express (`server/`) · MongoDB Atlas (Mongoose) · **JavaScript/JSX only — no TypeScript**.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — design source of truth (modules, auth, booking/payment flow, errors, security, external boundaries)
- [`docs/PRD.md`](docs/PRD.md) · [`docs/SRS.md`](docs/SRS.md) · [`docs/DATABASE.md`](docs/DATABASE.md) · [`docs/UI-UX.md`](docs/UI-UX.md)
- [`AGENTS.md`](AGENTS.md) — binding product constraints and MVP scope

## Project structure

```
client/           Next.js frontend (JSX, Tailwind CSS, DaisyUI)
server/           Express API (JavaScript, modular monolith)
docs/             product and architecture documentation
```

## Run instructions

```bash
# API — needs .env with MONGODB_URI (see server/.env.example)
cd server && npm install && cp .env.example .env && npm run dev    # :4000

# Seed the admin account (idempotent; admin@railsathi.local / admin12345 by default)
cd server && npm run seed:admin

# Optional: schedule daily trips for the next 30 days across active routes/trains (idempotent)
cd server && npm run seed:trips

# Web client (in a second shell)
cd client && npm install && npm run dev                             # :3000

# Or, once both are installed, run API + client together from the repo root
npm run dev                                                                # :4000 + :3000 (Ctrl+C stops both)
```

### Payments (mock sandbox or SSLCommerz)

- `PAYMENT_PROVIDER=mock-sandbox` (default in `.env.example`): simulated in-process checkout with `bkash_test` / `card_test` methods and a "Simulate failed payment" toggle — no network calls.
- `PAYMENT_PROVIDER=sslcommerz` + `PAYMENT_MODE=sandbox` (or `SSLCOMMERZ_IS_SANDBOX=true`): real SSLCommerz hosted checkout in sandbox, using SSLCommerz's official shared `testbox` / `qwerty` store unless `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD` are set. The browser is redirected to SSLCommerz's hosted payment page and returns to `/payment/{success,fail,cancel}` (one landing page per outcome); settlement happens only after server-side validator API verification (`VALID`/`VALIDATED`, matching tran_id, amount, currency).
- Live mode: `PAYMENT_MODE=live` requires real store credentials from the environment (never committed) and `BETTER_AUTH_URL` set to the API's externally reachable origin, because SSLCommerz callback URLs are `<BETTER_AUTH_URL>/api/payments/sslcommerz/{success,fail,cancel,ipn}`. `SSLCOMMERZ_BASE_URL` is a non-production-only override (used by tests with a local fake gateway).
- The checkout UI adapts via `GET /api/payments/config`; switching providers only needs env changes + a server restart (including `npm run stack:restart`).
- Guest payment uses the same ownership rule as lookup/cancel: the booking phone (PNR + matching phone), carried from `/book` to `/pay?pnr=…&phone=…` and sent with the payment request. Signed-in booking owners and admins can pay with their token instead; missing proof returns 401 and a mismatched phone returns 403.
- If `sandbox.sslcommerz.com` is unreachable from your network, the pay page shows a retryable gateway failure (`payment.status: "FAILED"`, seats still held) — set `PAYMENT_PROVIDER=mock-sandbox` to demo payments offline.

### Keep the stack always on (Windows)

`scripts/stack.mjs` runs the API and a **production** client (`next build` + `next start`) under a detached supervisor that health-checks both every 10 s, auto-restarts crashed or unresponsive processes, and survives terminal/agent sessions:

```bash
npm run stack:start      # start supervisor (detached) and wait until API :4000 + client :3000 are healthy
npm run stack:status     # supervisor + service health, pids, restart counts
npm run stack:restart    # stop + start
npm run stack:stop       # stop supervisor and both services
npm run stack:build      # rebuild the client after frontend edits, then restart it
npm run stack:install    # auto-start at Windows logon (HKCU Run entry + hidden VBS launcher)
npm run stack:uninstall  # remove the logon auto-start
```

- Logs: `%LOCALAPPDATA%\RailwayTicketStack\logs\{supervisor,server,client}.log` (rotated at 5 MB).
- Loopback control API: `http://127.0.0.1:41234/status` (`POST /restart?service=client|server`, `POST /shutdown`).
- The supervisor serves the production build: run `npm run stack:build` after frontend edits. For hot-reload development, `npm run stack:stop` first and then `npm run dev` — never run both at once.

## Verification

```bash
cd client && npm run build && npm run lint    # client build + lint (React Compiler rules)
cd server && npm test                          # 816 checks across 7 suites
```

Server tests boot an in-memory MongoDB (replica set where transactions are required) — no `.env` needed.
