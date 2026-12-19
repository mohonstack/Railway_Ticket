# AGENTS.md

Binding constraints for agent sessions. **Read `docs/ARCHITECTURE.md` before adding endpoints, modules, auth, or booking flows; `docs/DATABASE.md` governs persistence.** Do not duplicate the PRD/SRS here — see `docs/`.

## Project overview

Portfolio project: **Railway Ticket Booking System for Bangladesh** — search → book (auto seat assignment) → pay (SSLCommerz hosted checkout in sandbox, or the simulated mock provider) → printable e-ticket → tiered-refund cancel; plus auth and an admin dashboard (stats, trains, stations, routes, schedules, bookings, users). All timetable, fare, and seat-inventory data is **simulated**; this scope is implemented and tested.

- **Payment gateways:** the only permitted real gateway is **SSLCommerz hosted checkout** (`PAYMENT_PROVIDER=sslcommerz`, sandbox-first; live only with explicit real credentials in env). The in-process **mock sandbox** (`PAYMENT_PROVIDER=mock-sandbox`: `bkash_test` / `card_test` + simulation) stays available and is what the default test suites use. **Never** integrate bKash/Nagad directly, collect or store card/bank data, or integrate real Bangladesh Railway APIs, NID verification, SMS/OTP, or email. Payment outcomes are confirmed server-side only (mock verify / signed mock webhook / SSLCommerz validator API).
- Train names/fares/timetable may loosely mirror real BR routes but are **not official** — prefer fictional names when ambiguous.
- **Do not expand scope without asking.** Postponed: round-trip search, live SSLCommerz store credentials / live mode, direct bKash/Nagad integrations, waitlist/RAC/quotas, seat-map selection, Bangla i18n, refunds to original payment method, live tracking, chatbot.

## Technology stack

- Frontend: **Next.js (App Router) + React + Tailwind CSS + DaisyUI** — `client/` (:3000)
- Backend: **Express + Mongoose** — `server/` (:4000); business logic lives here, never in Next.js route handlers
- Database: **MongoDB replica set** (transactions required)
- One API process, one database, modular monolith, local dev only.

## JavaScript-only requirement

**JS/JSX everywhere — no TypeScript.** No `.ts`/`.tsx` files, no `tsconfig.json`. Any leftover TS scaffold is superseded — do not build on it.

## Project folder structure

```
Railway_Ticket/
├── AGENTS.md · README.md
├── docs/               ARCHITECTURE (design truth) · DATABASE (persistence truth) · PRD · SRS · UI-UX
├── client/             Next.js frontend
│   └── src/app/        route pages; `/pay` checkout + `/payment/{success,fail,cancel}` gateway return pages (plus `/payment/result` for unknown outcomes); admin/* = admin dashboard (layout.jsx = sidebar tabs)
│       └── components/ui/   shared Alert/PageHeader/EmptyState/Skeleton/Chip/Table/ConfirmDialog/Field/FormPanel — reuse, never rebuild
│       └── components/shadcn/  shadcn/ui JSX ports (button, card, table, dialog, …) — used by /dashboard, /login, /register; separate dir because Windows filenames are case-insensitive (`Alert.jsx` vs `alert.jsx`)
│       └── lib/        api.js (fetch wrapper + session) · hooks.js (useFetch/useSession) · format.js
└── server/             Express API (modular monolith)
    └── src/modules/<name>/{model.js, routes.js, service.js}
    └── src/modules/payments/provider/   provider seam: mockSandbox.js (sync) · sslcommerz.js (hosted redirect)
    └── src/routes/index.js        all mounts under /api
    └── src/{config, middleware, models, utils}
    └── test/*.test.js · scripts/{seed-admin,seed-trips}.js
```

## Coding conventions

- **Server layering:** `routes` (transport + input checks) → `services` (business rules) → `models`. Services never touch `req`/`res`; routes hold no business rules.
- **Client is presentation only:** no fare/inventory/cutoff logic in components — client validation is advisory, the server is always authoritative.
- **React Compiler rules:** never call `setState` synchronously inside an effect — use `useFetch`/`useSession` from `src/lib/hooks.js` or derive state at render time.
- Reuse `components/ui/` and existing CSS-class patterns (header/alert/panel/table) — don't rebuild shared components.
- Field naming: camelCase; whole BDT as integers; `YYYY-MM-DD` strings for calendar dates; instants stored UTC, displayed Asia/Dhaka.
- Shell: the working directory path contains a **space** — quote paths. Never guess commands; verified ones are listed under Testing.
- Expect parallel sessions — re-read a file immediately before editing it.

## Architecture rules

- **Modular monolith:** modules communicate via in-process service calls only — no inter-module HTTP, events, queues, or webhooks.
- **Dependency direction (no cycles):** search → schedules/trains/stations/inventory; bookings → inventory/schedules/…; payments → bookings *only via a bookings service method* (never mutates Booking docs itself); admin is read-only.
- **Data ownership:** only the owning module's service writes its collection (`bookings` status, `payments` status, `inventory` → `seat_reservations`).
- **Transactions:** cross-document invariants run in ONE transaction coordinated by the service; no external I/O inside transactions (gateway session init / charge / validator API calls happen *before* the confirmation transaction).
- **Auth:** Better Auth session tokens (issued via `/api/better-auth`, carried as `Authorization: Bearer`, validated by `auth.api.getSession`) are the client's credential; the legacy JWT (HS256, 7 d, `{sub, role}`) is still accepted as fallback; middleware `optionalAuth`/`requireAuth`/`requireAdmin`; role never read from the request body; every admin route re-checks server-side (UI guards are cosmetic).
- Physical **train ≠ trip**: inventory and bookings hang off a trip (route × train × date), never off a train.

## Database rules

`docs/DATABASE.md` is authoritative. The critical ones:

- Inventory is **trip-scoped and segment-aware**; exclusivity is enforced by the **partial unique index** `{tripId, seatId, segments}` on `active: true` — *the index is the serialization point*. `E11000` → HTTP 409 (after lazy reclaim of stale holds).
- `seat_reservations.active` only goes `true → false`; `tripId`/`seatId`/`segments` are immutable after insert.
- Holds: `HELD` (15 min, `expiresAt`) → `CONFIRMED` on payment; expiry via lazy reclaim + sweeps — correctness never depends on TTL timing.
- Replica set required; use `withTransaction` for multi-document writes; keep transactions short.
- Unique business keys: `stations.code`, `trains.number`, `routes.code`, `bookings.pnr`, trips `(routeId, serviceDate, trainId)`.
- Embed what's read together (passengers in bookings, stops in routes); **trip stops are a snapshot** — editing a route never rewrites existing trips.
- No DB cascades: delete guards are app-side (in-use station, trip-backed train/route → 409; deactivate instead).

## API response conventions

- Everything under `/api`, REST/JSON. Errors are always `{"error": "human-readable message"}` — never stack traces or internal details.
- Status map: 400 validation/business · 401 unauthenticated · 403 forbidden · 404 unknown · 409 conflict (`E11000`, duplicates, in-use) · 500 generic (logged server-side).
- Success shapes: single `{train}`/`{route}`/`{trip}`/`{user}`/`{station}`; lists `{trains}`/`{routes}`/`{trips}`/`{stations}`/`{users}`/`{bookings}`; actions `{ok: true, …}`.
- Payment failures are **not** HTTP errors: a simulated decline or gateway session-init failure returns `200` with `payment.status: "FAILED"` (booking + hold untouched; retry allowed). A validator outage leaves the payment `PENDING` (`lastError` explains); invalid/unknown callbacks never settle.
- Unknown API routes → JSON 404. 4xx messages are shown verbatim in the UI — write actionable text.

## Security requirements

- Server-authoritative validation on every request (format + business rules + enum/range allowlists), Mongoose schema validation as second layer; queries go through Mongoose only (no raw/aggregation input interpolation).
- Passwords: bcrypt cost 10 — never returned or logged. `JWT_SECRET`/`MONGODB_URI` from env only; start fails fast without them; `.env` gitignored, `.env.example` committed.
- CORS = explicit allowlist (never `*` with credentials); helmet; JSON body cap 100 kb; login/register rate-limited.
- `requireAdmin` server-side on **every** admin endpoint; no account enumeration on login/register.
- No `dangerouslySetInnerHTML`; tokens live in `localStorage` + header (no cookies → no CSRF surface).
- Payments: the mock provider accepts only test tokens (`bkash_test`, `card_test`); SSLCommerz hosts its own payment page, so card/bank data never reaches this server or database — only test tokens or gateway transaction references (`tran_id`, bank transaction id). Store credentials come from env (never committed/returned); `SSLCOMMERZ_BASE_URL` override is rejected in production. PII limited to name/age/gender/phone/optional email.

## Testing requirements

Verified commands (re-verify if tooling changes — never guess):

- **Client:** `cd client && npm run build` and `npm run lint` (flat-config ESLint, `eslint-config-next/core-web-vitals`).
- **Server:** `cd server && npm test` — seven suites: foundation (56), search (73), concurrency (124), admin (224), payments (127), sslcommerz (96), bookings (116) = **816 checks**; boots in-memory MongoDB (replica set where transactions are needed), no `.env` required. The default suites pin `PAYMENT_PROVIDER=mock-sandbox`; the SSLCommerz suite sets `sslcommerz` + a local fake gateway via `SSLCOMMERZ_BASE_URL`.
- **Server boot:** `cd server && npm run start` — needs `.env` with `MONGODB_URI`; without it, fails fast with a readable config error (expected behavior).
- **Admin seed:** `cd server && npm run seed:admin` — idempotent (`admin@railsathi.local` / `admin12345`).
- Any new endpoint or changed business rule **needs test coverage** in the matching suite.

## Important business rules

- Booking window: journey date today … +30 days; **cutoff 2 h** before departure; bookable only on the route's operating days; both stations must be stops in travel order (origin ≠ destination).
- 1–4 passengers per booking; seats **auto-assigned** (no seat map); one booking = one trip + one segment + one class; passenger = name + age (0–120) + gender (M/F/O), no identity documents.
- Fare = `round5(segment km × per-km rate[class]) × passengers` — server-authoritative (seed configuration, not official fares).
- Unpaid bookings hold seats **15 minutes**, then expire and release them.
- Refund tiers (strict): **>48 h → 90 %, >12 h → 50 %, ≤12 h → 0 %**; refunds are recorded, never transferred.
- State machine: `PENDING_PAYMENT → BOOKED | CANCELLED | EXPIRED`; `BOOKED → REFUNDED | CANCELLED`; illegal transitions → 400.
- Guest booking allowed — **phone required**; guest payment, lookup and cancellation use **PNR + matching phone** (or a signed-in owner/admin token). Missing ownership proof → 401, wrong phone → 403 (no booking data leaked).
- Admin: deactivate-not-delete (in-use station, trip-backed train/route → 409); self-lockout refused; trip cancel releases all active reservations in one transaction; `delayMinutes` 0–1440. `npm run seed:trips` (from `server/`) idempotently schedules daily trips for the next 30 days.
- Seat inventory decrements atomically — double-booking is impossible (database-enforced; see Database rules).
- Payment providers (`PAYMENT_PROVIDER`): `mock-sandbox` (default; sync; `bkash_test`/`card_test`; optional `simulation: "failure"|"pending"`; signed webhook only) or `sslcommerz` (`PAYMENT_MODE=sandbox` default — or `SSLCOMMERZ_IS_SANDBOX=true|false` when `PAYMENT_MODE` is unset → shared `testbox`/`qwerty` store / `sandbox.sslcommerz.com`; `live` requires explicit `SSLCOMMERZ_STORE_ID`/`SSLCOMMERZ_STORE_PASSWORD` / `securepay.sslcommerz.com`). `GET /api/payments/config` drives the client UI. Hosted checkout: pay returns `PENDING` + `redirectUrl` (reused while unexpired; replaced after timeout); success/IPN settles only after validator API confirms `VALID`/`VALIDATED` + matching `tran_id`/amount/currency; fail/cancel/validation failure sets payment `FAILED` while booking stays `PENDING_PAYMENT` with seats held (retry allowed); settled payments are never rewritten. Callbacks: `GET+POST /api/payments/sslcommerz/{success,fail,cancel}` → 303 to `${corsOrigins[0]}/payment/{success,fail,cancel}?pnr=…&phone=…` (unknown outcomes → `/payment/result?status=…`); `POST /api/payments/sslcommerz/ipn` → JSON.

---

*Update this file only when an important architectural decision changes — not for routine code changes.*
