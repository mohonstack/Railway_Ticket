# Architecture — Railway Ticket Booking System (Bangladesh)

> **Type:** Portfolio-scale **modular monolith**. Simulated railway data; no official Bangladesh Railway integration.
> **Companion files:** `AGENTS.md` (binding product constraints) · `docs/DATABASE.md` (authoritative persistence model) · `README.md` (run instructions once scaffolded).
> **Stack rule:** JavaScript/JSX only — **no TypeScript** anywhere in this project.
> **Scope rule:** this document defines *structure and flow*; where persistence mechanics differ, **`docs/DATABASE.md` governs** (notably seat inventory, §5 below).

---

## 0. Stack and ground rules

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router), React, **JavaScript/JSX**, **Tailwind CSS + DaisyUI** |
| Backend | Node.js, **Express.js** (JavaScript), Mongoose ODM |
| Database | MongoDB (Atlas, replica set — transactions are required) |
| Process model | **One** API process, **one** database — no microservices, no message queues, no event bus |
| Language | JS/JSX only — no `.ts`/`.tsx`, no `tsconfig.json` |
| Local dev | `client` on :3000, `server` on :4000, separate origins |

Non-goals: microservice extraction, direct bKash/Nagad integrations, live payment credentials by default, real BR integration, i18n, mobile apps. Payment integration is confined to the provider seam in `payments/provider/`: the in-process mock sandbox and SSLCommerz hosted checkout (sandbox-first).
Modules are separated for clarity and testability, **not** for independent deployment — deployment is a single unit.

---

## High-level view

```mermaid
flowchart TB
    subgraph Browser["Browser - passenger and admin"]
        direction TB
        WEB["Next.js web app<br/>React + JSX + Tailwind CSS + DaisyUI<br/>pages, forms, route guards, API client"]
    end

    subgraph API["Express API - modular monolith - single process - /api"]
        direction TB
        EDGE["Cross-cutting HTTP layer<br/>CORS allowlist, JSON body limit, helmet<br/>optionalAuth / requireAuth / requireAdmin<br/>central error handler"]
        subgraph MODS["Domain modules - routes then services"]
            direction TB
            AUTH["auth<br/>register, login, me"]
            STATIONS["stations<br/>public list, admin CRUD"]
            TRAINS["trains<br/>physical stock: trains, coaches, seats"]
            SCHEDULES["schedules<br/>routes and trips, admin CRUD, trip cancel"]
            SEARCH["search<br/>segment match, fare, availability"]
            BOOKINGS["bookings<br/>PNR, state machine, cancel, refund"]
            PAYMENTS["payments<br/>mock sandbox + SSLCommerz hosted checkout"]
            ADMIN["admin<br/>stats, booking oversight"]
        end
        INV["inventory service<br/>segment-aware seat_reservations<br/>hold / confirm / release - no HTTP surface"]
        MODELS["Mongoose models<br/>User, Station, Train, Coach, Seat,<br/>Route, Trip, Booking, Payment, SeatReservation"]
    end

    DB[("MongoDB Atlas - replica set<br/>seeded simulated timetable and inventory")]

    WEB -- "REST / JSON over HTTP with Bearer token" --> EDGE
    EDGE --> AUTH & STATIONS & TRAINS & SCHEDULES & SEARCH & BOOKINGS & PAYMENTS & ADMIN
    SEARCH --> SCHEDULES
    SEARCH --> TRAINS
    SEARCH --> STATIONS
    SEARCH --> INV
    BOOKINGS --> INV
    BOOKINGS --> SCHEDULES
    SCHEDULES --> TRAINS
    SCHEDULES --> STATIONS
    PAYMENTS --> BOOKINGS
    ADMIN --> BOOKINGS
    AUTH & STATIONS & TRAINS & SCHEDULES & BOOKINGS & PAYMENTS & ADMIN --> MODELS
    MODELS --> DB
```

Everything inside the `Express API` box lives in one Node process and shares one MongoDB.
There are **no network calls between modules** — only in-process function calls.

---

## 1. Frontend and backend responsibilities

### Frontend (`client/`)

- **Presentation only:** renders pages with Tailwind utilities and DaisyUI components (`navbar`, `card`, `alert`, `table`, `badge`, `modal`, `btn`).
- **Client-side form UX:** required-field hints, date `min`/`max` (today … +30 days), disabled/loading states. Client validation is advisory; **the server is always authoritative**.
- **API client layer:** one fetch wrapper reading `NEXT_PUBLIC_API_URL`, attaches `Authorization: Bearer <token>`, normalizes the server's `{ error }` body into thrown `Error`s.
- **Auth state:** token + user in `localStorage`; route guards (login required, `/admin/*` requires `role === "admin"`). Guards are UX only — every protected action is re-checked server-side.
- **Booking flow UX:** search → trip/class select → passenger form (1–4) → payment (mock test methods or SSLCommerz hosted redirect, returning to `/payment/{success,fail,cancel}`) → printable e-ticket (`@media print` styles).
- **Does NOT:** compute authoritative fares, decide seat availability, enforce cutoffs/refunds, hold business state, or touch the database. No business logic in Next.js route handlers — the API server owns it.

### Backend (`server/`)

- **REST API** under `/api`: validation (format **and** business rules), authentication, authorization.
- **Domain logic:** trip/segment search matching, fare calculation, segment-aware seat inventory, PNR generation, booking state machine, tiered refunds, hold expiry.
- **Persistence** via Mongoose inside explicit transactions where invariants span documents; **seed script** loads simulated stations/trains/routes/trips/users.
- **Uniform errors** and server-side logging.
- **Does NOT:** render HTML, hold UI state, or call external services other than the active payments provider (mock stays in-process; SSLCommerz session-init + validator API calls only when `PAYMENT_PROVIDER=sslcommerz`).

---

## 2. Backend modules

Each module follows the same internal layering:

```
routes (transport + input checks)  →  services (business rules)  →  models (persistence)
```

Services never touch `req`/`res`. Routes never hold business rules beyond input shaping.

| Module | Owns (collections) | Responsibility | Endpoints (all `/api`) |
|---|---|---|---|
| **auth** | `users` | Register/login/me, bcrypt hashing, JWT issuance | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| **stations** | `stations` | Public list; admin CRUD with "in use" delete guard and soft-disable (`active`) | `GET /stations`, `GET /admin/stations`, `POST/PATCH/DELETE /admin/stations` |
| **trains** | `trains`, `coaches`, `seats` | Physical rolling stock and seat layout; deactivate-not-delete rule | `POST/PATCH/DELETE /admin/trains` |
| **schedules** | `routes`, `trips` | Timetable corridors (stops, operating days) and scheduled runs; admin CRUD; trip cancellation (forces seat release) | `GET /routes`, `POST/PATCH/DELETE /admin/routes`, `POST/PATCH/DELETE /admin/trips` |
| **search** | *(read-only)* | Validate params, match trips by date + station order, fare snapshot, availability snapshot | `GET /search`, `GET /trips/:id/availability` |
| **bookings** | `bookings` | Create with seat hold, PNR, lookup by PNR+phone, cancel + refund, my-bookings, hold-expiry sweep | `POST /bookings`, `GET /bookings/:pnr`, `POST /bookings/:pnr/cancel`, `GET /me/bookings` |
| **payments** | `payments` | Provider seam (`provider/`: `mock-sandbox` sync simulator + `sslcommerz` hosted redirect); verifies results server-side (mock verify, signed webhook, SSLCommerz validator API); transitions payment + booking via bookings service; public provider config; ownership by signed-in token or PNR + booking phone (guest) | `POST /bookings/:pnr/pay`, `GET /bookings/:pnr/payment`, `GET /payments/config`, `POST /payments/webhook` (mock only), `GET+POST /payments/sslcommerz/{success,fail,cancel}`, `POST /payments/sslcommerz/ipn` |
| **admin** | *(read-only)* | Aggregated stats (from `GET /admin/stats?range=today\|7d\|30d`: all-time counters + range-scoped period metrics with previous-period deltas, status breakdown, snapshot, attention lists) + full booking oversight | `GET /admin/stats`, `GET /admin/bookings` |
| **inventory** *(domain service, no HTTP surface)* | `seat_reservations` | Segment-aware `hold` / `confirm` / `release` / expiry of seat claims — the **only** writer of reservations | internal only |
| **seed** *(script, not a runtime module)* | all | Idempotent fixture load: stations, trains, coaches, seats, routes, trips, demo + admin users | `npm run seed` |

**Cross-cutting (shared):** `config` (env loading), `middleware` (auth trio, error handler), `models` (Mongoose schemas — shared because `Booking` references `Trip`, `Payment`, and `User`; splitting schemas per module would be premature at this scale), `utils` (time, fare, ids, constants).

---

## 3. Module communication

**Outside the API — REST/JSON only**

- Browser ⇄ API over HTTP; single origin enforced by a CORS allowlist (env-configured), credentials via `Authorization` header (no cookies).

**Inside the API — synchronous in-process calls**

- Modules call each other's **service functions** directly. No events, no queues, no webhooks, no inter-module HTTP — one process makes these free and testable.
- **Dependency direction (one-way, no cycles):**

```
search      → schedules, trains, stations, inventory(read)
bookings    → inventory, schedules, trains, stations, users
payments    → bookings          (ONLY via a bookings service method — never mutates Booking docs itself)
schedules   → trains, stations  (trip cancel → inventory.release)
admin       → read-only across modules
stations / trains / auth → own models only
```

- **Data ownership rule:** *writes* go through the owning module's service — only `bookings` changes a booking's status, only `payments` changes a payment's status, only `inventory` changes `seat_reservations`. *Reads* may query shared models directly when composing a response (e.g., `search` reading reservations for availability) — acceptable and deliberate at portfolio scale.
- **Transaction rule:** any operation that must preserve a cross-collection invariant (booking + payment + reservations flipping together) is wrapped in **one MongoDB transaction by the coordinating service** (see `DATABASE.md` §8). Every external gateway call (mock charge, SSLCommerz session init, validator verification) happens **before** the confirmation transaction — no external I/O inside a transaction.

---

## 4. Authentication architecture

- **Credentials:** email + password (min 6 chars), verified by **Better Auth** (`emailAndPassword`, min 6 chars). Passwords are never returned or logged; the RailSathi `users` profile keeps a bcrypt mirror (cost ≥ 10) so seeded accounts can still log in and the legacy endpoints stay self-contained.
- **Sessions (Better Auth):** the auth instance lives in `src/config/betterAuth.js` (MongoDB adapter over the live client, secret `BETTER_AUTH_SECRET`) and is mounted at `/api/better-auth` (`toNodeHandler`) with the **bearer** plugin. `POST /auth/register` and `POST /auth/login` wrap `signUpEmail` / `signInEmail` and respond `{ token, user, betterAuthToken }`; they also create/link the `users` profile (`betterAuthUserId`).
- **Token:** the client stores the **Better Auth session token** (`betterAuthToken`). Server middleware resolves it via `auth.api.getSession` and maps it to the `users` profile (`betterAuthUserId`, `email` as fallback link) to get `{ userId, role, phone }`; sign-out revokes it (`POST /api/better-auth/sign-out`). A legacy **JWT** (HS256, payload `{ sub: userId, role, phone? }`, secret `JWT_SECRET`, expiry **7 days**) is still issued and accepted as a fallback, so existing sessions, fixtures, and tests are unaffected.
  - *Accepted tradeoff:* long-lived token, **no refresh token** — appropriate for a portfolio; the upgrade path (short access + refresh token) is intentionally postponed.
- **Roles:** `user` | `admin`. Admin is created by the seed script (documented credentials in `README.md`).
- **Server middleware:** `optionalAuth` (attach identity if present), `requireAuth` (401), `requireAdmin` (401/403). Every protected route re-verifies — UI guards are cosmetic.
- **Guest booking:** allowed without login but **phone is required**; ownership of a booking is proven by **PNR + phone match** (or a signed-in owner/admin token) for lookup, cancellation, payment initiation and payment-status polling. Missing proof → 401; wrong phone → 403 without leaking booking state. The client carries the phone from `/book` to `/pay?pnr=…&phone=…` and sends it in the pay POST body (query `?phone=` for `GET /bookings/:pnr/payment`).
- **Client side:** session token + user in `localStorage`; attach on every request; on 401 clear session and redirect to login; sign-out clears locally and best-effort revokes the Better Auth session server-side.
- **Explicitly out of scope:** OTP/SMS, email verification, password reset, social login, refresh tokens (constraint from `AGENTS.md`).

---

## 5. Booking and payment flow

### Happy path

1. **Search** (`GET /search`) — read-only; nothing is held. Server validates the date window (today … +30 days), finds **trips** whose route stops include both stations **in order** on an operating day, and returns per-class fare (from `kmFromOrigin` × per-km rate) + availability (computed against active `seat_reservations`).
2. **Create booking** (`POST /bookings`) — server re-validates everything (window, **2-hour cutoff**, operating day, 1–4 passengers, class, segment order), computes journey + fare authoritatively, then in **one transaction** inserts the booking as `PENDING_PAYMENT` (PNR, e.g. `RTB-K7Q2M9`, `expiresAt = now + 15 min`) plus N `HELD` seat reservations. A partial-index conflict (`E11000`) triggers lazy reclamation of stale holds and a bounded retry; otherwise **409 "seats taken"** aborts the whole group.
3. **Hold expiry** — unpaid holds last **15 minutes**. Three complementary mechanisms (authority order in `DATABASE.md` §6): lazy reclamation on conflict (correctness backstop), a booking-level interval sweep (primary trigger), and a reservation-level sweep (safety net).
4. **Pay** (`POST /bookings/:pnr/pay`) — ownership is proven by the signed-in owner/admin token or, for guests, the booking's phone in the request body (`{"method": …, "phone": "…"}`), matching the lookup/cancel rule; `GET /bookings/:pnr/payment?phone=…` follows the same rule. Provider chosen by `PAYMENT_PROVIDER` (client UI driven by `GET /payments/config`):
   - **`mock-sandbox` (sync):** simulated gateway runs **outside** any transaction. Success → one transaction sets booking `BOOKED`, payment `PAID` (transaction id `TEST-…`), all reservations `CONFIRMED`. Simulated failure → payment `FAILED` (attempt recorded), booking **stays** `PENDING_PAYMENT` (seats still held; retry allowed until TTL or cutoff).
   - **`sslcommerz` (hosted redirect, sandbox by default):** session init returns `PENDING` + `redirectUrl` (`GatewayPageURL` validated to SSLCommerz's domain; `tran_id` stored as `payment.providerRef`, URL persisted and reused while pending). The browser pays on SSLCommerz's page and returns via `success` / `fail` / `cancel` (plus server-to-server `ipn`). `success`/`ipn` settle only after the validator API confirms status `VALID`/`VALIDATED` and matching `tran_id`, amount and currency; `fail`/`cancel`/validation failure record payment `FAILED` with booking + holds untouched (retryable once a new `tran_id` session replaces the pending attempt); a validator outage leaves the payment `PENDING`; duplicate/late callbacks never rewrite a settled payment. Browser callbacks `303` to the matching outcome landing page (`/payment/{success,fail,cancel}`); IPN answers JSON.
   - Gateway failures are domain outcomes, **not** HTTP errors (`200` with `payment.status: "FAILED"` or `PENDING`). Client polling uses `GET /bookings/:pnr/payment`.
5. **Ticket** (`GET /bookings/:pnr?phone=…`) — full e-ticket: PNR, passenger seats, journey times, fare/payment status; printable.
6. **Cancel** (`POST /bookings/:pnr/cancel`) — server computes hours-to-departure and applies refund tiers: **>48 h → 90 %, >12 h → 50 %, ≤12 h → 0 %**; in one transaction releases reservations (`RELEASED`, `active: false`), records the audited refund on booking + payment, and sets `REFUNDED` or `CANCELLED`.

### Concurrency — how double-booking is prevented

Authoritative treatment: **`docs/DATABASE.md` §5–§7**. Summary:

- Inventory is **trip-scoped and segment-aware**: one `seat_reservations` document per passenger claim, carrying the occupied stop-segment range (`segments: [b … a-1]`).
- The database — not the application — enforces exclusivity via a **partial unique multikey index** on `{ tripId, seatId, segments }` with `active: true`. Two active claims on the same seat whose segment sets intersect collide on a shared indexed value → `E11000`. Non-overlapping short hops on the same seat coexist.
- Multi-passenger bookings insert all N claims inside a **transaction** — any conflict aborts the entire booking (no half-booked groups).
- Confirmation (`HELD → CONFIRMED`) keeps `active: true`, so there is **no window** where a paid seat looks free.
- `E11000` → HTTP **409** after attempting lazy reclamation of expired holds.

### Booking state machine

Mirrors `DATABASE.md` §9:

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT : booking created - seats HELD
    PENDING_PAYMENT --> BOOKED : payment approved - seats CONFIRMED
    PENDING_PAYMENT --> EXPIRED : expiresAt passed - seats freed
    PENDING_PAYMENT --> CANCELLED : cancelled before payment - 0 percent
    BOOKED --> REFUNDED : cancel gt 48h - 90 percent
    BOOKED --> REFUNDED : cancel gt 12h - 50 percent
    BOOKED --> CANCELLED : cancel lte 12h - 0 percent
    REFUNDED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

Illegal transitions (paying a cancelled ticket, cancelling twice) are rejected with `400`.

### Request sequence

```mermaid
sequenceDiagram
    participant W as Web app
    participant A as Express API
    participant S as Payments + Bookings services
    participant I as Inventory service
    participant P as Payment provider (mock or SSLCommerz)
    participant D as MongoDB
    W->>A : POST /api/bookings
    A->>S : create booking request
    S->>S : validate window, cutoff, trip, passengers, fare
    S->>D : transaction - insert Booking PENDING_PAYMENT + N reservations HELD
    Note over I,D : E11000 conflict -&gt; reclaim stale holds -&gt; retry or 409
    S-->>W : 201 - PNR and total fare
    W->>A : POST /api/bookings/PNR/pay - method (mock token or sslcommerz)
    A->>S : initiatePayment(PNR, method)
    S->>P : charge / open session (outside any transaction)
    alt mock-sandbox (sync)
        P-->>S : result (PAID / FAILED / PENDING)
        S->>D : transaction - booking BOOKED, payment PAID, reservations CONFIRMED
        A-->>W : 200 outcome + booking (or 200 FAILED domain outcome)
    else sslcommerz (hosted redirect)
        P-->>S : PENDING + GatewayPageURL
        S->>D : persist providerRef + redirectUrl while PENDING
        A-->>W : 200 outcome PENDING + redirectUrl
        W->>P : customer pays on SSLCommerz hosted page
        P->>A : POST /api/payments/sslcommerz/{success,fail,cancel,ipn}
        A->>P : validator API verify(val_id, tran_id, amount, currency)
        P-->>A : VALID/VALIDATED (or invalid / outage)
        A->>S : applyResult -&gt; transaction booking BOOKED, payment PAID, reservations CONFIRMED
        A-->>W : 303 /payment/{success,fail,cancel}?pnr&amp;phone (unknown outcome: /payment/result?status=…)
    end
    W->>A : POST /api/bookings/PNR/cancel
    S->>S : refund tier by hours to departure
    S->>D : transaction - reservations RELEASED, refund audited, status REFUNDED/CANCELLED
    A-->>W : booking plus refund amount
```

---

## 6. Error handling strategy

**Backend**

- Domain errors are thrown as an `HttpError(status, message)` and flow to **one central Express error middleware** (last `app.use`). Async route errors are forwarded with `next(err)` — no scattered try/catch responses.
- **Response contract:** every failure is `{ "error": "human-readable message" }`. No stack traces or internal details ever leave the server.

| Status | Meaning | Examples |
|---|---|---|
| 400 | Validation / business precondition | bad date, past date, >30 days, wrong cutoff, invalid passenger, illegal state transition |
| 401 | Not authenticated | missing/invalid/expired token |
| 403 | Authenticated but forbidden | non-admin on admin routes, PNR/phone mismatch |
| 404 | Not found | unknown PNR, trip, train, station |
| 409 | Conflict | `E11000` seats taken, duplicate email/train number, station still in use |
| 500 | Unexpected | logged server-side with stack; client gets a generic message; aborted transactions roll back cleanly |

- Unknown API routes → JSON `404`. **Payment failures are not HTTP errors** — mock declines and SSLCommerz session-init failures return `200` with `payment.status: "FAILED"` (retryable domain outcome); validator outages leave the payment `PENDING`. Browser SSLCommerz callbacks always `303` to the matching outcome landing page (`/payment/{success,fail,cancel}`) — and to `/payment/result` for unknown/invalid transactions, without leaking PNR; IPN returns JSON.
- Server logging: `console` with context on 5xx; never log passwords, tokens, or full passenger PII.

**Frontend**

- The API client converts every non-2xx into `Error(message)` from the `{ error }` body.
- Forms show the message inline via DaisyUI `alert`; `401` clears the session and redirects to login; `409` shows an actionable "seats taken, pick another train" message with a link back to search.
- A React **error boundary** around the app catches render-time crashes; no silent `catch` blocks.

---

## 7. Security architecture

- **Server-authoritative input validation** on every request: format checks, enum allowlists (`classCode`, `gender`, payment `method`), range checks — then Mongoose schema validation as a second layer.
- **Injection:** all queries go through Mongoose (parameterized); no raw query strings or user input inside aggregations.
- **Passwords:** bcrypt only; never logged, never in responses. **JWT secret** only from env; production start fails fast if `JWT_SECRET`/`MONGODB_URI` are missing.
- **Authorization:** `requireAdmin` on every admin route server-side. UI hiding of admin links is cosmetic.
- **CORS:** explicit origin allowlist (`CORS_ORIGIN`), never `*` alongside credentials.
- **Headers & payloads:** `helmet` defaults; JSON body size capped (100 kb).
- **Rate limiting:** login/register endpoints throttled (`express-rate-limit`) against brute force — the only place it earns its keep at this scale.
- **XSS:** React escapes output by default; no `dangerouslySetInnerHTML`; no user-supplied HTML anywhere.
- **CSRF:** avoided by design — tokens live in `localStorage` and are sent as a header (not cookies), so cross-site request forgery does not apply. *Tradeoff:* an XSS bug could steal the token; mitigated by the XSS rules above. The hardening path (httpOnly cookie + CSRF token) is documented, not built.
- **Payment safety:** the mock provider accepts no card data — only test tokens (`bkash_test`, `card_test`). SSLCommerz hosts the payment form on its own domain, so card/wallet data never reaches this app or database; only gateway transaction references (`tran_id`, bank transaction id) are stored. Store credentials come from env only (never committed/returned); the session-init `GatewayPageURL` is allowlisted to SSLCommerz's domain (or the non-production test override origin); callback redirects only target the configured client origin; settled payments are immutable; `SSLCOMMERZ_BASE_URL` override is rejected in production. No NID, no phone OTP (forbidden by `AGENTS.md`).
- **PII minimization:** only name, age, gender, phone, optional email are collected. `.env` is gitignored; `.env.example` is committed.

---

## 8. External service boundaries

| Boundary | Status | Integration approach |
|---|---|---|
| **MongoDB Atlas** | Live dependency | Connection string via `MONGODB_URI` env; Mongoose manages the connection lifecycle. **Replica set required** for transactions (Atlas default; local dev needs a single-node replica set). All other data is local seed fixtures. |
| **Payment gateway** | **Mock sandbox** (in-process) or **SSLCommerz hosted checkout** (sandbox by default; live only with explicit env credentials) | Both implement the provider seam in `payments/provider/` (`flow: 'sync'` vs `'redirect'`): `mock-sandbox` makes no network calls; `sslcommerz` opens sessions at `{SSLCOMMERZ_BASE_URL}/gwprocess/v4/api.php` and verifies results at `{SSLCOMMERZ_BASE_URL}/validator/api/validationserverAPI.php` (native `fetch`, 10 s timeout). Defaults: sandbox → `https://sandbox.sslcommerz.com` + shared `testbox` store; live → `https://securepay.sslcommerz.com` + required `SSLCOMMERZ_STORE_ID`/`SSLCOMMERZ_STORE_PASSWORD`. `SSLCOMMERZ_BASE_URL` override is non-production only (tests use a local fake gateway). Gateway calls run **outside** transactions; validation always happens server-side before settlement. |
| **Bangladesh Railway timetable/ticketing** | **None** | Fictional/loose seed fixtures only; zero network calls to BR. |
| **SMS / Email / NID / QR verification** | **None — postponed** | Explicitly forbidden for this portfolio (see `AGENTS.md`). |
| **Time/clock** | Server-local | All cutoff, TTL, and refund calculations run server-side against one timezone — an accepted simplification. |
| **Deployment/hosting** | Out of scope for now | Local dev only: `client` on :3000, `server` on :4000. |

---

## Repository layout

```
Railway_Ticket/
├── AGENTS.md              binding product constraints for agents
├── README.md              setup and run instructions
├── docs/
│   ├── PRD.md             product requirements
│   ├── SRS.md             software requirements specification
│   ├── ARCHITECTURE.md    this document — design source of truth
│   ├── DATABASE.md        authoritative persistence model
│   └── UI-UX.md           UI/UX tokens and layout spec
├── client/                 Next.js frontend (JSX, Tailwind CSS, DaisyUI)
└── server/                 Express API (JavaScript, modular monolith)
```

**Rule of thumb for contributors:** if a change adds a new endpoint, start from the module table in §2; if it touches booking status, seats, or payments, it belongs in the `bookings`/`inventory`/`payments` services (§3), must respect the state machine in §5, and must follow the persistence rules in `docs/DATABASE.md`.
