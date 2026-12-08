# railway-server — RailSathi API

Express API (modular monolith) for the **Railway Ticket Booking System (Bangladesh)** —
a portfolio project with simulated railway data. JavaScript only (ESM), no TypeScript.

> Design: [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) · Data model: [`../docs/DATABASE.md`](../docs/DATABASE.md) · Constraints: [`../AGENTS.md`](../AGENTS.md)

## Stack

- **Node.js ≥ 20** (ESM — `"type": "module"`)
- **Express 5** with a strict **CORS allowlist**, 100 kb JSON body cap, request logging,
  JSON 404 handler, and a central error handler (`{ "error": "…" }` contract)
- **MongoDB** (local replica set via `npm run db`, or Atlas) via **Mongoose** — connection lifecycle, fail-fast startup
- **dotenv** for `.env` loading; every value validated once in `src/config/env.js`

## Setup

```bash
npm install
npm run db       # local option: single-node MongoDB replica set on 127.0.0.1:27017
cp .env.example .env    # .env.example already points at that local replica set;
                        # for Atlas, set MONGODB_URI to your connection string instead
```

`npm run db` reuses the `mongod` binary `mongodb-memory-server` downloads for the tests, so no
MongoDB install is needed. Keep it running in its own terminal while the API is up — transactions
require a replica set (`docs/DATABASE.md`), which a plain local `mongod` does not give you.

## Scripts

| Command | What it does |
|---|---|
| `npm run db` | Start the local MongoDB **replica set** (`127.0.0.1:27017`, data in `.data/db`); Ctrl+C stops it, data survives |
| `npm run dev` | Start with auto-restart on file changes (`node --watch`) |
| `npm run start` | Start once, no watch |
| `npm test` | Foundation + search + concurrency + admin + payments + bookings suites (664 checks) against in-memory MongoDB replica sets; no `.env` needed |

## Environment (`.env`)

| Variable | Required | Purpose | Default |
|---|---|---|---|
| `MONGODB_URI` | **yes** | Local: `mongodb://127.0.0.1:27017/railway_ticket?replicaSet=rs0` (`npm run db`). Atlas: `mongodb+srv://…` | — |
| `PORT` | no | HTTP port | `4000` |
| `CORS_ORIGIN` | no | Comma-separated origin allowlist (never `*`) | `http://localhost:3000` |
| `NODE_ENV` | no | `development` \| `test` \| `production` | `development` |

Startup **fails fast** with a readable list of problems if the environment is invalid, and aborts
if MongoDB is unreachable — the process never serves traffic it cannot back.

## Structure

```
src/
├── config/
│   ├── env.js          # dotenv + validation — import { env }, never process.env elsewhere
│   └── db.js           # Mongoose connect/disconnect, redacted logging, live dbState()
├── middleware/
│   ├── requestLogger.js
│   ├── notFound.js     # unmatched paths → JSON 404
│   └── errorHandler.js # central { error } contract (ARCHITECTURE §6)
├── routes/
│   ├── index.js        # all API routes mount here, under /api
│   └── health.js       # GET /api/health → 200 (db connected) / 503
├── utils/logger.js
├── app.js              # createApp() — built separately from listening (test-friendly)
└── server.js           # entry: validate env → connect DB → listen → graceful shutdown
```

## Health check

```bash
curl http://localhost:4000/api/health
# 200 { "status": "ok", …, "database": { "state": "connected", "connected": true } }
# 503 { "status": "unavailable", … } when the DB is down
```

**Not implemented yet:** domain modules (auth, stations, trains, schedules, search, bookings,
payments, admin) and the seed script — see the module table in `../docs/ARCHITECTURE.md` §2.
One router line per future module goes in `src/routes/index.js`.
