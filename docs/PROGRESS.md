# Progress — Railway Ticket Booking System

> Last updated: **2026-12-07**

## 1. Completed stage

**Admin dashboard (backend + frontend + tests)** — the final MVP feature stage.
All 7 tabs are live: Dashboard, Trains, Stations, Routes, Schedules, Bookings,
Users; every admin endpoint is enforced server-side with `requireAdmin`.

## 2. Implemented features

- **Schedule (trips) admin API** (this stage's backend work):
  - `GET /admin/trips` — list with `date` / `status` / `train` / `routeCode` / `limit` filters (unknown train/route → 404, malformed → 400).
  - `POST /admin/trips` — instantiate route × train × date; validates real/not-past date, operating day, active train/route; snapshots stops; duplicate or train-already-used-that-day → 409.
  - `PATCH /admin/trips/:id` — delay 0–1440 min on SCHEDULED trips only.
  - `POST /admin/trips/:id/cancel` — SCHEDULED → CANCELLED + release all active seat claims **in one transaction**; returns `{trip, released}`; second cancel → 409.
  - `DELETE /admin/trips/:id` — only with zero bookings (else 409, "cancel instead").
- **Admin dashboard pages** (all connect to the live API, with loading/error/empty states and server messages shown verbatim): dashboard stats + recent bookings, booking overview with status filter, station CRUD, train CRUD (coach layout), route CRUD (operating days + stop editor, layout locked once trips exist), schedule management (filters, create trip, delay, cancel-with-reason dialogs), user management (promote/demote, enable/disable, self-lockout guarded).
- **Shared UI components** (`railway-client/src/components/ui/`): `Table`, `ConfirmDialog`, `Field`, `FormPanel` — adopted by **all 7 admin pages**; every `window.confirm`/`window.prompt` in the admin area replaced by `ConfirmDialog` (409 errors surface inline and are retryable).

## 3. Files created or modified

**Created**
- `railway-server/src/modules/trips/service.js`, `railway-server/src/modules/trips/routes.js`
- `railway-client/src/components/ui/{Table,ConfirmDialog,Field,FormPanel}.jsx`
- `railway-client/src/app/admin/{routes,schedules,users}/page.jsx` (parallel session; integrated onto shared components here)
- `docs/PROGRESS.md` (this file)

**Modified**
- `railway-server/src/routes/index.js` — mounts `/admin/trips`
- `railway-server/test/admin.test.js` — Section 9 (parallel session) + additive authz/delete checks → 194 checks
- `railway-client/src/app/admin/{page,stations/page,bookings/page,trains/page,routes/page,schedules/page,users/page}.jsx` — refactored onto shared components; fixed stations notice-clearing bug (`startCreate()` order)
- `AGENTS.md` — `components/ui/` inventory line updated

## 4. Tests executed and results

| Command | Result |
|---|---|
| `cd railway-server && npm test` | **664 checks, 0 failed** — foundation 53 · search 73 · concurrency 124 · **admin 194** · payments 118 · bookings 102 |
| `cd railway-client && npm run lint` | pass (flat-config ESLint) |
| `cd railway-client && npm run build` | pass — 20 routes prerendered, Next.js 16.5 |

## 5. Known bugs

- No open bugs in the admin scope; all suites green.
- Pre-existing, untouched: duplicate `Trip` model definitions (`src/models/trip.js` vs `src/modules/trips/model.js`) — Mongoose registers only the first-loaded schema; cosmetic doc drift, not a runtime defect.
- `window.confirm` remains on the passenger ticket-cancel page (`app/ticket/TicketClient.jsx`) — outside admin scope.
- No client-side test suite (client is verified by lint + build only).

## 6. Pending tasks

- Manual end-to-end smoke of all 7 admin tabs + the booking flow against a seeded database (`npm run seed:admin`, seed script).
- Optional polish: ticket page → `ConfirmDialog`; trip-status entries in `format.js` badge maps.
- **Postponed per `AGENTS.md` (not scheduled, needs explicit sign-off):** round-trip search, real payment gateways, waitlist/RAC/quotas, seat-map selection, Bangla i18n, refunds to original payment method, live tracking, chatbot.

## 7. Important technical decisions

- **Trips contract defined by tests first** (parallel session's Section 9): flat list fields with full stop snapshots, separate `POST /:id/cancel`, `?train=` filter → 404, delay ≤ 24 h, non-idempotent cancel — implementation aligned to that contract.
- **Time convention:** Bangladesh fixed UTC+6; `originDepartureAt = serviceDate wall clock − 6 h` (e.g. `06:30` → `00:30Z`); Dhaka wall clock exposed as `originDepartureHhMm` so the client never depends on browser timezone.
- **Cancel is one transaction** (status flip + seat release) so a crash can never leave a cancelled trip holding active seats; `released` count returned to the UI.
- **One route per train per day** (409) — a physical train cannot run two routes on one date.
- **Shared components own the shell, pages own the logic:** `Table`/`FormPanel`/`Field`/`ConfirmDialog` handle markup, loading/empty states and dialog plumbing; validation and API calls stay in the page; server is always authoritative (client validation advisory only).

## 8. Exact next development stage

**End-to-end acceptance pass:** seed the database, run server (`npm run start`, `.env` with `MONGODB_URI`) + client (`npm run dev`), and manually exercise every admin tab and the full passenger journey (search → book → pay → e-ticket → cancel/refund) against `docs/UI-UX.md`; fix any discrepancies found. Beyond that, only the AGENTS.md-postponed scope remains, which requires explicit approval before expanding.
