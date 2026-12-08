# Railway Ticket Booking System (Bangladesh)

Portfolio project: full-stack railway ticket booking with **simulated** trains, fares, and seat inventory.
Not affiliated with Bangladesh Railway; no real integrations (payments, NID, SMS) by design.

**Status:** functional MVP — client UI pages + API business modules (`search`, `stations`, `auth`, `admin` dashboard, `payments` simulated, `bookings`) are implemented; tests cover all of them.

**Stack:** Next.js + React + Tailwind CSS + DaisyUI (`railway-client/`) · Express (`railway-server/`) · MongoDB Atlas (Mongoose) · **JavaScript/JSX only — no TypeScript**.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — design source of truth (modules, auth, booking/payment flow, errors, security, external boundaries)
- [`docs/PRD.md`](docs/PRD.md) · [`docs/SRS.md`](docs/SRS.md) · [`docs/DATABASE.md`](docs/DATABASE.md) · [`docs/UI-UX.md`](docs/UI-UX.md)
- [`AGENTS.md`](AGENTS.md) — binding product constraints and MVP scope

## Project structure

```
railway-client/   Next.js frontend (JSX, Tailwind CSS, DaisyUI)
railway-server/   Express API (JavaScript, modular monolith)
docs/             product and architecture documentation
```

## Run instructions

```bash
# API — needs .env with MONGODB_URI (see railway-server/.env.example)
cd railway-server && npm install && cp .env.example .env && npm run dev    # :4000

# Seed the admin account (idempotent; admin@railsathi.local / admin12345 by default)
cd railway-server && npm run seed:admin

# Web client (in a second shell)
cd railway-client && npm install && npm run dev                             # :3000

# Or, once both are installed, run API + client together from the repo root
npm run dev                                                                # :4000 + :3000 (Ctrl+C stops both)
```

## Verification

```bash
cd railway-client && npm run build && npm run lint    # client build + lint (React Compiler rules)
cd railway-server && npm test                          # 664 checks across 6 suites
```

Server tests boot an in-memory MongoDB (replica set where transactions are required) — no `.env` needed.
