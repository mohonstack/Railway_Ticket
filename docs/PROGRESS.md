# Progress — Railway Ticket Booking System

> Last updated: **2026-12-17**

## 1. Completed stage

**Payment success page + booking form API fix** — latest stage (2026-12-17).
`/book` now fetches its journey summary from the authoritative `GET /api/search` endpoint (removed the wrong `/results` call and the non-existent `/trains/:number/availability` request), so fare/availability render, **Continue to payment** enables, and fetch failures show an inline error. `/pay` success (mock and SSLCommerz) now lands on `/payment/result?status=paid&pnr=…&phone=…`; `PaymentResultClient` fetches the booking with PNR + phone and only renders the rich success page when the server reports `BOOKED` + `PAID` (train, journey times, date, class, passengers with seats, total paid, payment reference, **View / print e-ticket**, **Book another trip**); forged/unverified `status=paid` links show **Payment not verified**. Verified the full SSLCommerz hosted session → callback → validator → success-page flow against a local SSLCommerz-compatible gateway (the real `sandbox.sslcommerz.com` host `103.26.139.87` is down globally), and verified the mock flow + success page against the live stack. Client lint + production build pass. Local `server/.env` is now `PAYMENT_PROVIDER=sslcommerz` / `PAYMENT_MODE=sandbox`, so `/pay` renders the SSLCommerz hosted-checkout UI; because the remote sandbox is unreachable, session init returns a retryable `FAILED` outcome with the booking/seats untouched. Switch to `PAYMENT_PROVIDER=mock-sandbox` for offline end-to-end demos until the sandbox host recovers.

**Guest payment ownership fix + full local booking flow** (2026-12-17).
Fixed guest bookings failing at payment with `401 Authentication required`: `POST /api/bookings/:pnr/pay` and `GET /api/bookings/:pnr/payment` now use `optionalAuth` and accept the booking phone (body for pay, query for status) as ownership proof via `paymentActor()` in the payments service — the same PNR + matching phone rule as lookup/cancel. Missing proof stays 401, a wrong phone returns 403, and no booking/payment data leaks. The client now carries the phone from `/book` to `/pay?pnr=…&phone=…` and sends it in the pay POST body (and treats 401 as the guest phone gate as well). Verified live end-to-end without a token: create booking → pay (`bkash_test`) → `BOOKED`/`PAID` → cancel/refund. Because `sandbox.sslcommerz.com` TCP times out from this network, local `server/.env` is back on `PAYMENT_PROVIDER=mock-sandbox` / `PAYMENT_MODE=sandbox` so the full flow completes offline; SSLCommerz remains available via env switch. Also added `server/scripts/seed-trips.js` (`npm run seed:trips` from `server/`), an idempotent 30-day schedule seeder; ran it to create 119 new trips (Dec 18 – Jan 16 across all active routes/trains) so every bookable date returns trains. New tests: payments 127 (+9), sslcommerz 96 (+7), total **816 checks**; client lint + build pass.

**Previous stage — SSLCommerz hosted checkout + payment provider switch** (2026-12-16).
Added a second payment provider behind the existing provider seam: `PAYMENT_PROVIDER=sslcommerz` opens a real SSLCommerz hosted checkout session (sandbox by default using SSLCommerz's shared `testbox`/`testbox` test store; `live` requires explicit `SSLCOMMERZ_STORE_ID`/`SSLCOMMERZ_STORE_PASSWORD` from env) via native `fetch` (no new dependency). `POST /bookings/:pnr/pay` returns `PENDING` + a domain-allowlisted `redirectUrl`; browser `success`/`fail`/`cancel` callbacks `303` to the new client `/payment/result` page and `ipn` answers JSON; settlement happens only after the validator API confirms `VALID`/`VALIDATED` with matching `tran_id`, amount and currency. Fail/cancel/init failures record payment `FAILED` while the booking stays `PENDING_PAYMENT` with seats held (retryable); validator outages leave payment `PENDING`; duplicate/late/forged callbacks never settle. `GET /api/payments/config` drives the client UI; `mock-sandbox` (`bkash_test`/`card_test` + `simulation: "failure"`) stays intact and remains what the default test suites pin. `.env.example` documents both providers (`BETTER_AUTH_URL` corrected to the `:4000` API origin for callbacks); local `.env` was switched to `sslcommerz` sandbox (reverted to `mock-sandbox` on 2026-12-17 because the sandbox host is unreachable here). New 89-check suite `server/test/sslcommerz.test.js` (now 96 checks) runs the full flow against a local fake gateway via `SSLCOMMERZ_BASE_URL` (allowed only outside production).

**Previous stage — Complete UI-UX §5.1 admin dashboard + station soft-disable** (2026-12-16).
`GET /admin/stats` now takes `?range=today|7d|30d` (default `30d`) and returns
range-scoped period metrics with previous-period deltas, a five-status
breakdown, a point-in-time snapshot and an attention list; the Dashboard tab
renders all six §5.1 sections (range chips, six delta stat tiles,
bookings-by-status bar + badge counts, recent bookings with a shared detail
dialog and mobile cards, attention panel, quick links) with loading skeletons,
empty states, panel-level error alerts with Retry and graceful degradation.
Earlier the same day the Stations tab gained `GET /admin/stations` and a
partial `PATCH /admin/stations/:code` accepting `active` (soft-disable).

**Previous stage — Admin panel shadcn restyle + booking actions.**
All 7 admin tabs and the sidebar were rebuilt on shadcn/ui through an adapter
layer that mirrors the shared kit's APIs (pages only swapped import paths), and
the Bookings tab gained **Details** (full record incl. payment status) and
**Cancel** (server-side refund tiers) actions.

**Previous stage — Passenger dashboard + Better Auth session layer (shadcn/ui).**
The web client now stores the Better Auth session token as its API credential,
`/dashboard` went live (stats + bookings table + profile + sign-out), and the
login/register pages were rebuilt on shadcn/ui.

**Previous stage — Admin dashboard (backend + frontend + tests).**
All 7 tabs were live: Dashboard, Trains, Stations, Routes, Schedules, Bookings,
Users; every admin endpoint is enforced server-side with `requireAdmin`.

**Earlier — always-on local stack + folder rename.**
`railway-client/` → `client/`, `railway-server/` → `server/`; `scripts/stack.mjs`
supervises the API (`:4000`) and production client (`:3000`) with a loopback
control API (`127.0.0.1:41234/status`), logs under
`%LOCALAPPDATA%\RailwayTicketStack\logs`, HKCU Run autostart `RailwayTicketStack`,
and npm `stack:start|stop|restart|status|build|install|uninstall`.

## 2. Implemented features

- **Guest payment ownership + schedule availability (latest stage):**
  - **Server** — `server/src/modules/payments/service.js` adds `paymentActor({ actor, phone })` (booking phone wins as guest proof, otherwise the signed-in actor/admin) used by `initiatePayment` and `getPaymentForBooking` for ownership and settlement; `server/src/modules/payments/routes.js` switches `POST /bookings/:pnr/pay` and `GET /bookings/:pnr/payment` to `optionalAuth` and passes `body.phone` / `query.phone` through. No proof still 401; wrong phone 403.
  - **Client** — `client/src/app/book/BookClient.jsx` redirects `/pay?pnr=…&phone=…`; `client/src/app/pay/PayClient.jsx` includes the phone in the pay POST body and shows the "Confirm your booking" phone gate on 400/401/403 when the booking cannot be read yet.
  - **Schedules** — `server/scripts/seed-trips.js` + `server/package.json` `seed:trips` idempotently create daily trips for today … +30 Dhaka days across the seeded pairings (1002 DHK-CTG, 1008 CTG-DHK, 1006/33 DHK-RJH) using the existing `createTrip` service; ran it (119 created, 1 existed, 4 already departed) so Dec 18 – Jan 16, 2027 is searchable/bookable.
- **SSLCommerz hosted checkout + provider switch (previous stage):**
  - **Server provider seam** — `server/src/modules/payments/provider/{index,mockSandbox,sslcommerz}.js`: metadata (`flow: 'sync' | 'redirect'`, `supportsSimulation`, `methods`, `mode`); native `fetch` POST to `{base}/gwprocess/v4/api.php` (customer/product/callback fields from `BETTER_AUTH_URL`, `NO` shipping) and GET validator at `{base}/validator/api/validationserverAPI.php` (10 s timeouts); sandbox base `https://sandbox.sslcommerz.com`, live `https://securepay.sslcommerz.com`; `SSLCOMMERZ_BASE_URL` override is allowed outside production only (rejected in production). `verify()` returns `PAID` only on matching `tran_id`/amount/currency, `FAILED` on invalid status/mismatch, `PENDING` (+ friendly `lastError`) on outage, `null` without `val_id`. `initiatePayment` accepts only advertised methods, rejects `simulation` when unsupported, and only sends `simulation` to supporting providers. `tran_id` is stored as `payment.providerRef`; `GatewayPageURL` is allowlisted to SSLCommerz (or the pinned non-production override origin) and persisted as `redirectUrl` while pending (reused while unexpired, replaced after timeout; cleared on settle/fail/timeout).
  - **Callbacks & routes** — `GET+POST /api/payments/sslcommerz/{success,fail,cancel}` → `303 ${corsOrigins[0]}/payment/result?status=paid|failed|cancelled|pending&pnr=…&phone=…` (known 4xx errors redirect generic failed/cancelled without PNR); `POST /api/payments/sslcommerz/ipn` → JSON `{received, duplicate, outcome, pnr}`; `GET /api/payments/config` → `{provider, mode, flow, methods, supportsSimulation}` (no secrets); mock `POST /api/payments/webhook` returns 400 under SSLCommerz; `app.js` adds a 100 kb urlencoded parser for callbacks. `handleSslcommerzCallback` looks up the payment by `providerRef`, never rewrites settled payments (`duplicate: true`), marks fail/cancel attempts `FAILED` while keeping booking `PENDING_PAYMENT` + holds; success/IPN require validator confirmation before `applyResult`.
  - **Env** — `server/src/config/env.js` validates `PAYMENT_PROVIDER ∈ {mock-sandbox, sslcommerz}` and `PAYMENT_MODE ∈ {sandbox, live}` (mock only sandbox; live requires explicit store id/password); sandbox defaults to `testbox`/`testbox`; production rejects `SSLCOMMERZ_BASE_URL`. `.env.example` documents both providers (defaults mock-sandbox); local `.env` is `mock-sandbox`/`sandbox` (switched back from `sslcommerz` sandbox on 2026-12-17 for offline demo); default test suites pin mock via `server/test/helpers/env.js`.
  - **Client** — `PayClient.jsx` fetches `/payments/config` (waits for it before rendering), shows mock test method cards + "Simulate failed payment" (`simulation: "failure"`) or a single SSLCommerz card; on `redirectUrl` navigates with `window.location.assign`; handles `FAILED` with `lastError`, `PENDING` (validator outage) and success redirect to `/payment/result?status=paid…`; sends the guest phone in the pay POST. `/payment/result` renders server-verified paid (booking summary + View / print e-ticket) or failed/cancelled/pending (unknown → failed, forged paid → unverified) states with recovery actions.
  - **Tests** — `server/test/sslcommerz.test.js` (96 checks; 89 at introduction + 7 guest phone-ownership checks) against an in-process fake SSLCommerz HTTP server, plus `server/test/helpers/env.js` pins mock suites; total 816 checks / 7 suites.
  - **Docs** — `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md` (§3.9 fields/sample, statuses, transactions, postponed), `docs/PRD.md`, `docs/SRS.md`, `docs/UI-UX.md`, `docs/PROGRESS.md` updated for dual providers and the callback/config endpoints; local `.env` was switched to SSLCommerz sandbox (since reverted to mock-sandbox for offline demo), `.env.example` default remains mock-sandbox.
- **UI-UX §5.1 Dashboard (previous stage):**
  - **Server** — `GET /admin/stats?range=today|7d|30d` (default `30d`; unknown range → 400 `Unknown range "X" — use today, 7d or 30d.`). Legacy all-time keys (`stations`, `trains`, `routes`, `trips`, `bookings`, `passengers`, `users`, `revenue`) are unchanged; added `range`, `period` (`bookings` / `revenue` / `pendingPayments` / `cancelledRefunded`, each `{value, previous, delta}`, plus `byStatus` for all five statuses), `snapshot` (`activeTrains`, `totalTrains`, `upcomingTripsToday`) and `attention` (`cancelledTripsToday`, `expiringPayments`, `unscheduledTrains`). Windows are whole Dhaka-calendar days; the previous window of equal length immediately before is the delta baseline. Bookings are bucketed by `createdAt`.
  - **Client Dashboard tab** (`/admin`) — header with Today · 7 days · 30 days chips (`aria-pressed`); six stat tiles (Bookings, Revenue (৳), Pending payments, Cancelled / refunded with Δ vs previous period; Active trains, Upcoming trips today with contextual note) each with icon, hidden when its field is missing; Bookings-by-status stacked bar + badge-count row; Recent bookings table (PNR, Route, Date, Status, Fare, Time, Details) with mobile stacked cards under `md`; Needs-attention panel (cancelled trips today, holds expiring within 5 minutes or overdue, active trains with no SCHEDULED trip on/after today) with an all-clear message; quick links (Create train, Add schedule, Manage bookings). Loading skeletons for tiles/table, fresh-install empty state ("No bookings yet" + `npm run seed` hint + Go to trains), panel-level error alerts each with Retry.
  - **Shared booking detail dialog** — `components/shadcn/booking-details-dialog.jsx` extracted from the Bookings tab and reused by Dashboard rows (PNR link / Details); it reads `GET /bookings/:pnr` as admin with no phone.
- **Station soft-disable + admin list** (earlier 2026-12-16 fix):
  - `GET /admin/stations` returns **every** station including inactive ones (the public `GET /stations` hides `active: false`, so this is the only way to see and restore a disabled station).
  - `PATCH /admin/stations/:code` is now a partial update (`name`/`city` and/or `active`, mirroring the trains PATCH); `active` must be a boolean; nothing to update → 400. Search already filters `active: true`, so a disabled station leaves search/booking while trips and bookings that reference it stay intact.
  - Stations tab: the admin list replaces the public one, Status column shows Active/Inactive, Deactivate goes through the shared confirm dialog (re-activation is one click), Delete keeps the in-use 409 surfaced inline.
- **Better Auth as the session layer** (previous stage's backend work):
  - `middleware/auth.js` accepts two token formats from `Authorization: Bearer`: the legacy HS256 JWT (unchanged, so fixtures and tests keep working) and the **Better Auth session token** — resolved via `auth.api.getSession` and mapped to the `users` profile (`betterAuthUserId`, `email` as fallback link) into `{ userId, role, phone }`.
  - Failure semantics unchanged: unusable token → the same 401 messages; `optionalAuth`/`requireAuth`/`requireAdmin` contracts intact.
  - Client sign-out revokes the session server-side (`POST /api/better-auth/sign-out`, best effort) via `signOut()` in `lib/api.js`; login/register store `betterAuthToken` (`sessionTokenFrom()`).
- **Passenger dashboard** (`/dashboard`, shadcn/ui): derived stat cards (upcoming / awaiting payment / completed / refunds received), bookings table with status-filter chips showing per-status counts, e-ticket links, cancel through a Radix `Dialog` (refund tiers stated up front), profile card (role badge, phone, booking count) and sign-out. `/account` now 307-redirects to `/dashboard`; the navbar link is "Dashboard".
- **shadcn/ui adopted for the new pages only** (login, register, dashboard, admin):
  - Hand-rolled JSX ports in `client/src/components/shadcn/` (button, card, input, label, badge, table, skeleton, alert, avatar, separator, dialog) plus `lib/utils.js` (`cn`). Deliberately **not** in `components/ui/`: Windows filenames are case-insensitive — a lowercase `alert.jsx` clobbered the shared `Alert.jsx` once (build broke, restored from git).
  - Tokens are a `@theme inline` block in `globals.css` **mapped onto the existing RailSathi palette** (`bg-card → var(--card)`, `text-muted-foreground → var(--muted)`, …) so shadcn and DaisyUI share one brand; only new `--color-*` names are declared, so `--primary`/`--muted`/`--card` keep their project meaning.
  - Existing DaisyUI pages and the shared `components/ui/` kit are untouched.
- **Admin panel on shadcn/ui** (previous stage):
  - **Adapter layer** in `client/src/components/shadcn/`: `banner.jsx` (shared-Alert API), `data-table.jsx` (shared-Table columns/rows API), `confirm-dialog.jsx`, `form-panel.jsx`, `field.jsx`, `status-badge.jsx`, `select.jsx` (native `<select>` in shadcn input styling) — every adapter mirrors the shared kit's exact props, so the admin pages only changed import paths plus markup/classes; `components/ui/` (DaisyUI) remains untouched for non-admin pages.
  - Layout sidebar (Button nav with active state) and all 6 tab pages restyled (Input/Select fields, Badge statuses, ghost row actions, destructive styling); all form/confirm/table logic kept verbatim.
- **Booking actions in the admin Bookings tab** (previous stage; UI-UX §5.6):
  - **Details** dialog fetches `GET /bookings/:pnr` as admin with **no phone** (`assertBookingOwnership` already passes `role === 'admin'`): journey block, passengers with seat labels, fare breakdown, payment block, refund + deadline + hold expiry, "Open e-ticket" link. Now shared with the Dashboard via `BookingDetailsDialog`.
  - **Cancel** (row button while `canCancel(status)`) → confirm dialog stating the refund tiers → `POST /bookings/:pnr/cancel {}` → success banner showing the server-computed refund; list reloads.
- **Schedule (trips) admin API**:
  - `GET /admin/trips` — list with `date` / `status` / `train` / `routeCode` / `limit` filters (unknown train/route → 404, malformed → 400).
  - `POST /admin/trips` — instantiate route × train × date; validates real/not-past date, operating day, active train/route; snapshots stops; duplicate or train-already-used-that-day → 409.
  - `PATCH /admin/trips/:id` — delay 0–1440 min on SCHEDULED trips only.
  - `POST /admin/trips/:id/cancel` — SCHEDULED → CANCELLED + release all active seat claims **in one transaction**; returns `{trip, released}`; second cancel → 409.
  - `DELETE /admin/trips/:id` — only with zero bookings (else 409, "cancel instead").
- **Admin dashboard pages** (all connect to the live API, with loading/error/empty states and server messages shown verbatim): dashboard stats + recent bookings, booking overview with status filter, station CRUD, train CRUD (coach layout), route CRUD (operating days + stop editor, layout locked once trips exist), schedule management (filters, create trip, delay, cancel-with-reason dialogs), user management (promote/demote, enable/disable, self-lockout guarded).
- **Shared UI components** (`client/src/components/ui/`): `Table`, `ConfirmDialog`, `Field`, `FormPanel` — adopted by **all 7 admin pages**; every `window.confirm`/`window.prompt` in the admin area replaced by `ConfirmDialog` (409 errors surface inline and are retryable).

## 3. Files created or modified

**Created/Modified (latest stage — guest payment fix + schedule seeding, 2026-12-17)**
- `server/src/modules/payments/service.js` — `paymentActor({actor, phone})` ownership resolver; `initiatePayment`/`getPaymentForBooking` accept `phone` and use the resolved owner for ownership, payability, settlement and polling
- `server/src/modules/payments/routes.js` — `optionalAuth` on `POST /bookings/:pnr/pay` and `GET /bookings/:pnr/payment`, passing `body.phone` / `query.phone`
- `client/src/app/book/BookClient.jsx` — redirect to `/pay?pnr=…&phone=…`
- `client/src/app/pay/PayClient.jsx` — sends guest phone in pay POST body; shows phone gate on 400/401/403
- `server/test/payments.test.js` — +9 checks (`testGuestPhoneOwnership`) → 127
- `server/test/sslcommerz.test.js` — +7 checks (`testGuestPhoneOwnership`, hosted guest flow) → 96
- `server/scripts/seed-trips.js` + `server/package.json` (`seed:trips`) — idempotent 30-day trip seeder; ran to create 119 trips for Dec 18 – Jan 16
- `server/.env` (gitignored) — switched back to `PAYMENT_PROVIDER=mock-sandbox` / `PAYMENT_MODE=sandbox` for offline guest checkout
- `AGENTS.md`, `README.md`, `docs/{ARCHITECTURE,PRD,SRS,UI-UX,PROGRESS}.md` — guest PNR+phone payment ownership, seed:trips, counts (816), live smoke notes

**Created (previous stage — SSLCommerz)**
- `server/src/modules/payments/provider/sslcommerz.js` — real SSLCommerz hosted-checkout provider (session init, validator verify, domain allowlist, 10 s native-fetch timeouts, sandbox/live base URLs)
- `server/test/sslcommerz.test.js` — suite against a local fake SSLCommerz HTTP server (`SSLCOMMERZ_BASE_URL`; 96 checks now)
- `client/src/app/payment/result/page.jsx` + `PaymentResultClient.jsx` — gateway-return landing page (paid / failed / cancelled / pending + recovery links)
- `scripts/stack.mjs` — always-on local stack supervisor (detached, loopback control API, rotating logs, HKCU autostart, build/restart helpers) with npm `stack:*` scripts

**Modified (previous stage — SSLCommerz)**
- `server/src/modules/payments/provider/{index,mockSandbox}.js` — closed provider registry (mock + sslcommerz) and provider metadata (`flow`, `supportsSimulation`, `methods`, `mode`)
- `server/src/modules/payments/service.js` — provider-driven charge/verify, `providerRef`/`redirectUrl` persistence & reuse, `lastError`, `handleSslcommerzCallback`, settled-payment immutability, init failure → `FAILED` domain outcome
- `server/src/modules/payments/routes.js` — `GET /payments/config`, `GET+POST /payments/sslcommerz/{success,fail,cancel}` (303 to client `/payment/result`), `POST /payments/sslcommerz/ipn` (JSON), mock webhook guard, `present()` includes `redirectUrl` while pending
- `server/src/config/env.js` — `PAYMENT_PROVIDER` allowlist, `PAYMENT_MODE` sandbox/live rules, SSLCommerz store defaults (`testbox`/`testbox`) and live requires explicit credentials, non-production-only `SSLCOMMERZ_BASE_URL`
- `server/src/app.js` — `express.urlencoded({ extended: false, limit: '100kb' })` for gateway callbacks
- `server/test/helpers/env.js` — pins `PAYMENT_PROVIDER=mock-sandbox` + `PAYMENT_MODE=sandbox` for default suites
- `server/.env` (gitignored) — was switched to `PAYMENT_PROVIDER=sslcommerz`, `PAYMENT_MODE=sandbox` (since reverted to `mock-sandbox`); `server/.env.example` — documents both providers, fixes `BETTER_AUTH_URL=http://localhost:4000` (API origin for callbacks)
- `client/src/app/pay/{PayClient.jsx,page.jsx}` — config-driven checkout UI: mock method cards + simulation toggle or single SSLCommerz card + `window.location.assign(redirectUrl)`; handles `FAILED`/`PENDING`/success
- `AGENTS.md`, `README.md`, `docs/{ARCHITECTURE,DATABASE,PRD,SRS,UI-UX,PROGRESS}.md` — dual-provider rules, env/callback/validator docs, payment fields, routes/UX states, test counts, progress

**Created (previous stage — §5.1 dashboard)**
- `client/src/components/shadcn/booking-details-dialog.jsx` — shared admin booking detail dialog (`GET /bookings/:pnr`), used by the Bookings tab and Dashboard rows

**Modified (previous stage — §5.1 dashboard)**
- `server/src/modules/admin/service.js` — `stats({range})`: `STATS_RANGES`, Dhaka-calendar `rangeWindows` / `periodMetrics`, delta metrics, `snapshot`, `attention` joins; legacy all-time keys kept; unknown range → 400
- `server/src/modules/admin/routes.js` — passes `req.query.range` to `stats()`
- `server/test/admin.test.js` — +17 dashboard checks (range default/echo, invalid 400, deltas vs previous window, byStatus, snapshot, attention lists + 5-min hold window) → 224 checks
- `client/src/app/admin/page.jsx` — full UI-UX §5.1 dashboard rebuild
- `client/src/app/admin/bookings/page.jsx` — uses the shared `BookingDetailsDialog` (inline detail dialog removed)
- `docs/ARCHITECTURE.md` — admin module row describes range-scoped stats

**Created (previous stage — admin shadcn restyle)**
- `client/src/components/shadcn/{banner,data-table,select,field,form-panel,confirm-dialog,status-badge}.jsx` — API-compatible shadcn adapters for the shared kit

**Modified (previous stage — admin shadcn restyle + stations fix)**
- `client/src/app/admin/layout.jsx` — shadcn sidebar (Button nav, active state)
- `client/src/app/admin/{trains/page,stations/page,routes/page,schedules/page,bookings/page,users/page}.jsx` — shadcn rebuild; `bookings/page.jsx` gained Details + Cancel
- `server/test/bookings.test.js` — section "admin booking actions (detail + cancel, no phone)" → 116 checks
- `server/src/modules/stations/{service,routes}.js` — `listStationsAdmin()`, `GET /admin/stations`, partial PATCH incl. `active` (2026-12-16)
- `server/test/admin.test.js` — +11 checks (admin list authz/projection, soft-disable round-trip, boolean guard)
- `client/src/app/admin/stations/page.jsx` — admin list, Status badge, Deactivate/Reactivate (2026-12-16)
- `docs/ARCHITECTURE.md` — stations endpoint row lists `GET /admin/stations` and soft-disable

**Created (earlier stages)**
- `client/src/app/dashboard/page.jsx` — the passenger dashboard
- `client/src/components/shadcn/{alert,avatar,badge,button,card,dialog,input,label,separator,skeleton,table}.jsx`
- `client/src/lib/utils.js` — `cn()` helper
- `server/src/modules/trips/service.js`, `server/src/modules/trips/routes.js`
- `client/src/components/ui/{Table,ConfirmDialog,Field,FormPanel}.jsx`
- `client/src/app/admin/{routes,schedules,users}/page.jsx` (parallel session; integrated onto shared components here)
- `docs/PROGRESS.md` (this file)

**Modified (earlier stages)**
- `server/src/middleware/auth.js` — Better Auth session resolution with JWT fallback
- `client/src/lib/api.js` — `signOut()`, `sessionTokenFrom()`
- `client/src/app/{login,register}/page.jsx` — shadcn rebuild; store `betterAuthToken`; redirect to `/dashboard`
- `client/src/app/globals.css` — `tw-animate-css`, `@custom-variant dark`, shadcn `@theme inline` token block
- `client/src/components/Navbar.jsx` — Dashboard link; logout calls `signOut()`
- `client/src/app/account/page.jsx` — now redirects to `/dashboard`; stale links updated in `ticket/TicketClient.jsx` and `lookup/page.jsx`
- `AGENTS.md`, `docs/ARCHITECTURE.md` §4 — auth architecture recorded
- `server/src/routes/index.js` — mounts `/admin/trips`
- `client/src/app/admin/{page,stations/page,bookings/page,trains/page,routes/page,schedules/page,users/page}.jsx` — refactored onto shared components; fixed stations notice-clearing bug (`startCreate()` order)
- `AGENTS.md` — `components/ui/` inventory line updated

## 4. Tests executed and results

| Command | Result |
|---|---|
| `cd server && npm test` | **816 checks, 0 failed** — foundation 56 · search 73 · concurrency 124 · admin 224 · payments 127 · sslcommerz 96 · bookings 116 (run with local `server/.env` = mock-sandbox; env isolation also held while `.env` was sslcommerz) |
| `cd client && npm run lint` | pass (flat-config ESLint; after guest-phone PayClient/BookClient edits) |
| `cd client && npm run build` | pass — 22 routes prerendered incl. `/pay` + `/payment/result` (Next.js 16.5; production build served by stack) |
| Guest payment ownership suite (mock) | `payments.test.js` +9 checks: wrong phone → 403 and booking stays payable, wrong-phone status → 403, guest pays with PNR + phone (no token) → 200 PAID / BOOKED / seats CONFIRMED, guest polls with phone → 200 PAID, guest opens + polls a PENDING attempt |
| SSLCommerz fake-gateway suite | 96 checks: env boot fail-fast (sandbox boots offline with testbox defaults, live without creds fails, mock+live rejected), provider config, method/simulation validation, hosted init fields/redirectUrl/reuse/expiry, guest hosted pay with PNR + phone (+7 checks: no proof 401, wrong phone 403 no session, guest PENDING + redirectUrl/providerRef, guest poll 200/403), success validation + settlement + idempotency, invalid status/amount/tran_id/currency, validator outage → `PENDING` + recovery, malformed/unknown callbacks, fail/cancel/retry/abandoned tran_id, IPN settle/replay/forged/outage, init failures → 200 `FAILED` + retry, mock webhook guard |
| Live guest booking → pay smoke (2026-12-17, local `.env` = mock-sandbox) | `GET /api/payments/config` → mock-sandbox sync; `POST /bookings` (guest, no token) 201 `PENDING_PAYMENT` → `POST /bookings/:pnr/pay {method:"bkash_test", phone}` (no token) 200 `PAID` / booking `BOOKED` / tx `TEST-695970` → `GET /bookings/:pnr?phone` 200 `BOOKED`+`PAID` → cleanup cancel 200 `REFUNDED` refund 491 (then removed; earlier same-smoke booking also cleaned up) |
| Trip seed verification (`npm run seed:trips`) | 119 created, 1 already existed (Dec 20), 4 already departed (today's morning runs), 0 failed; live search Dec 18: DHK→CTG 1 train (1002), CTG→DHK 1 (1008), DHK→RJH 2 (1006, 33); Jan 16, 2027 also returns 1 |
| Live API smoke (after stack restart, local `.env` = sslcommerz/sandbox; previous stage) | `GET /api/health` 200 connected; `GET /api/payments/config` → `{"provider":"sslcommerz","mode":"sandbox","flow":"redirect","methods":["sslcommerz"],"supportsSimulation":false}` (no secrets); unknown API route → 404 JSON |
| Client routes smoke (stack `:3000`) | `/`, `/pay`, `/payment/result`, `/ticket`, `/lookup` all **200**; stack status: supervisor + server (`:4000`) + client (`:3000`) running, lastCheck 200 |
| Sandbox network probe | `sandbox.sslcommerz.com` TCP connection times out from this machine; full SSLCommerz flow verified against the local fake gateway via `SSLCOMMERZ_BASE_URL` instead |
| Auth smoke (curl-level, earlier stage) | register → `betterAuthToken` → `/auth/me` 200, `/me/bookings` 200 → sign-out 200 → same token 401; legacy JWT 200; garbage token 401; user token on `/admin/stats` → 403; `/login` `/register` `/dashboard` 200, `/account` 307 |
| Admin booking-actions smoke (live API, earlier stage) | admin login → upcoming trip → register → book → pay (`bkash_test`) → **admin details without phone 200** (PAID block, seat A1) → stranger token 403 → **admin cancel 200** (90 % → ৳491 of ৳545 → REFUNDED) → re-read shows refund → `/admin/bookings?status=REFUNDED` contains it → double cancel 400 |
| Station soft-disable smoke (live API, 2026-12-16) | create `SMK` 201 → `GET /admin/stations` includes it → `PATCH {active:false}` 200 → public `/stations` hides it while the admin list shows `active:false` → `PATCH {active:"no"}` 400 → reactivate 200 → `DELETE` 200 (cleanup) |
| Dashboard stats smoke (live API, earlier stage) | admin login → `/admin/stats` default → `range:"30d"`, `period`, `snapshot`, `attention` present; `?range=today` → bookings `{value:0, previous:1, delta:-1}`; `?range=7d` and `?range=30d` → the refunded fixture is counted (`byStatus.REFUNDED:1`); `?range=year` → 400 |
| Admin pages smoke (after dashboard rebuild) | `/admin` + `/admin/{trains,stations,routes,schedules,bookings,users}` all **200** on the fresh dev server; `/login`, `/register`, `/dashboard` previously 200 |

## 5. Known bugs

- No open bugs in the implemented scope; all 7 suites green (816 checks).
- **Fixed 2026-12-17 — guest checkout 401:** `POST /bookings/:pnr/pay` and `GET /bookings/:pnr/payment` previously used `requireAuth`, so guests (no account token) could create a booking but could never pay or poll it. They now use `optionalAuth` + PNR/phone ownership; the client carries/sends the phone. Verified live with mock-sandbox.
- **Environment limitation (SSLCommerz sandbox network):** `sandbox.sslcommerz.com` TCP times out from this machine (and `testbox/testbox` shared credentials could not be verified against the real sandbox). The implementation is verified end-to-end against a local fake SSLCommerz gateway via `SSLCOMMERZ_BASE_URL`; on this network, a live `POST /bookings/:pnr/pay` returns HTTP 200 with `payment.status: "FAILED"` and a friendly `lastError` ("could not reach SSLCommerz"), leaving the booking `PENDING_PAYMENT` + seats held for retry. Local `.env` is set to `mock-sandbox` for offline demo; switch to `sslcommerz` when reachable.
- **Parallel-session root dependency:** root `package.json`/`package-lock.json` contain an unused `sslcommerz-lts` dependency added by a parallel session; the server implementation uses native `fetch` (no new server dependency) — left untouched to avoid clobbering parallel work.
- **Live dev DB was missing seat catalogs** (found while smoke-testing admin booking actions, earlier stage): the three seeded trains had `coaches` documents but **zero `seats` documents**, so every booking failed with 409 "those seats were just taken". Repaired by inserting the 408 missing seat documents in the exact shape `generateLayout` writes; a probe train confirmed current code creates seats correctly (root cause predates this stage — likely an earlier development state of the shared Atlas DB). Test suites are unaffected (in-memory fixtures build their own layout).
- Pre-existing, untouched: duplicate `Trip` model definitions (`src/models/trip.js` vs `src/modules/trips/model.js`) — Mongoose registers only the first-loaded schema; cosmetic doc drift, not a runtime defect.
- `window.confirm` remains on the passenger ticket-cancel page (`app/ticket/TicketClient.jsx`) — outside admin scope.
- No client-side test suite (client is verified by lint + build only).

## 6. Pending tasks

- **Real SSLCommerz sandbox e2e smoke** from a network that can reach `sandbox.sslcommerz.com`: book → `/pay` → redirect to hosted page → pay with SSLCommerz sandbox test credentials → return to `/payment/result?status=paid&pnr=…&phone=…` → verify booking `BOOKED` / payment `PAID`; also exercise fail/cancel and IPN delivery (callbacks need `BETTER_AUTH_URL` and `CORS_ORIGIN` reachable/allowlisted).
- **Browser acceptance pass:** `/pay` under both providers (mock: test method cards + simulate-failure toggle; SSLCommerz: single card + redirect), `/payment/result` states (paid/failed/cancelled/pending/unknown), then admin tabs against `docs/UI-UX.md` §5 — especially the §5.1 Dashboard and the Bookings Details/Cancel dialogs; fix any discrepancies found.
- **Keep trips populated:** daily trips are seeded through today + 30 days (currently Dec 18, 2026 – Jan 16, 2027); re-run `cd server && npm run seed:trips` periodically (idempotent) or create schedules from the admin panel so future dates stay bookable. Weekday search on Today may be empty after that day's morning departures — quick picks ("Tomorrow") / "Try next day" land on populated dates.
- Browser smoke of `/dashboard` (login → stats render → cancel dialog → sign-out); curl-level smoke of the auth chain is done.
- Optional polish: ticket page → `ConfirmDialog`; trip-status entries in `format.js` badge maps; UI-UX §5.2–5.6 extras not included this stage — requires explicit sign-off.
- **Postponed per `AGENTS.md` (not scheduled, needs explicit sign-off):** round-trip search, live SSLCommerz store credentials / live mode onboarding, direct bKash/Nagad integrations, waitlist/RAC/quotas, seat-map selection, Bangla i18n, refunds to original payment method, live tracking, chatbot.

## 7. Important technical decisions

- **Guest payment ownership (2026-12-17):** payment follows the same ownership rule as booking lookup/cancel — a signed-in owner/admin token OR PNR + matching booking phone. `paymentActor({actor, phone})` prefers the explicit phone as guest proof (else the actor), so `POST /bookings/:pnr/pay` and `GET /bookings/:pnr/payment` use `optionalAuth` rather than `requireAuth`; missing proof still returns 401 and a mismatched phone 403. The phone is carried in `/pay?pnr=…&phone=…` and sent in the pay POST body. Payment providers still confirm every outcome server-side.
- **Offline-ready local provider + 30-day schedule seeding:** local `server/.env` uses `mock-sandbox` because SSLCommerz sandbox is unreachable from this machine; switching `PAYMENT_PROVIDER=sslcommerz` requires only env + restart. `server/scripts/seed-trips.js` (`npm run seed:trips` from `server/`) calls the real `createTrip` service to idempotently fill today … +30 days for the seeded train/route pairings, skipping duplicates (409) and already-departed runs; it does not bypass schedule validations.
- **Payment provider seam has two flows (previous stage):** `mock-sandbox` is synchronous (`charge` returns PAID/FAILED/PENDING in-process) while `sslcommerz` is `redirect` (`charge` returns PENDING + `redirectUrl`). `payments`/`bookings` only talk to `getPaymentProvider()`; provider metadata (`flow`, `methods`, `supportsSimulation`, `mode`) is exposed via `GET /api/payments/config` (no secrets) and drives the client UI. The `simulation` directive is rejected for providers that don't support it. `sslcommerz` uses native `fetch` (no `sslcommerz-lts` dependency) with 10 s timeouts; `SSLCOMMERZ_BASE_URL` override is non-production-only so tests point at a local fake gateway.
- **Settlement authority is server-side validation, never the browser redirect:** SSLCommerz `success`/IPN callbacks only trigger `verify()` against the validator API; payment becomes `PAID` only when status is `VALID`/`VALIDATED` and `tran_id`/amount/currency match. Settled payments are immutable (`duplicate: true`); unknown/forged callbacks never settle; validator outages keep payment `PENDING` with a friendly `lastError` (a later IPN can complete it). `fail`/`cancel` mark the pending attempt `FAILED` while booking stays `PENDING_PAYMENT` and holds stay `HELD`, so retry is allowed. Session-init failures are HTTP 200 domain outcomes (`payment.status: "FAILED"`), not HTTP errors — consistent with mock declines.
- **Hosted session persistence & callback routing:** `tran_id` (random alphanumeric `RTB…`) is stored as `payment.providerRef` (immutable, callback lookup key); `GatewayPageURL` is allowlisted to SSLCommerz's domain (or the non-production override origin) and persisted as `payment.redirectUrl` only while pending — repeat pay reuses the unexpired session URL, timeout clears it for a fresh session. Browser callbacks `GET+POST /payments/sslcommerz/{success,fail,cancel}` always `303` to `${corsOrigins[0]}/payment/result?status=…&pnr=…&phone=…` (known 4xx errors redirect generically without PNR); IPN `POST /payments/sslcommerz/ipn` answers JSON; mock `POST /payments/webhook` returns 400 under SSLCommerz. `app.js` adds a 100 kb `urlencoded` parser solely for form callbacks; callback URLs derive from `BETTER_AUTH_URL` (API origin `:4000`), corrected in `.env.example` from the stale `:3000`.
- **Test isolation for dual providers:** `server/test/helpers/env.js` pins `PAYMENT_PROVIDER=mock-sandbox` / `PAYMENT_MODE=sandbox` before config loads (dotenv does not override pre-set env), so the default suites pass even when local `.env` is switched to SSLCommerz; `server/test/sslcommerz.test.js` sets its env (`sslcommerz`, sandbox, `SSLCOMMERZ_BASE_URL`, `BETTER_AUTH_URL`, `CORS_ORIGIN`, no store creds to exercise testbox defaults) before dynamic imports and runs a real local HTTP fake gateway. Local `server/.env` is `mock-sandbox`/`sandbox` (gitignored; switched back from `sslcommerz` on 2026-12-17 for offline demo); `.env.example` keeps `mock-sandbox` as the portable default and documents both providers/live credential requirements.
- **Dashboard range semantics (previous stage):** ranges are whole **Dhaka-calendar days** — `today` = 1 day, `7d` = 7 days, `30d` = 30 days ending tomorrow 00:00 Dhaka, with `today` inclusive; the previous window of equal length immediately before is the delta baseline, so deltas don't drift with the time of day. Bookings bucket by `createdAt` (booking activity in the window). `snapshot.upcomingTripsToday` and the legacy `trips` count use the Dhaka date (not UTC `toISOString().slice(0,10)`), matching BR-002 journey dates. Revenue mirrors the legacy definition per window: BOOKED `totalFare` minus REFUNDED `refundAmount`, never negative — unpaid PENDING_PAYMENT never counts ("paid only"). `cancelledRefunded` = CANCELLED + REFUNDED count. `attention.expiringPayments` = PENDING_PAYMENT bookings with `expiresAt <= now + 5 min` (including overdue, sorted, limit 20); `unscheduledTrains` = active trains with no SCHEDULED trip on/after today; `cancelledTripsToday` = CANCELLED trips dated today with joined train/route names (trip snapshots have no names).
- **Stats endpoint stays one round trip and backward compatible:** legacy all-time keys (`stations` … `revenue`) are unchanged for existing callers/tests; the §5.1 additions live under `range`, `period`, `snapshot`, `attention`. Unknown range → 400 with actionable message (4xx messages are shown verbatim).
- **Shared booking detail dialog** (`components/shadcn/booking-details-dialog.jsx`): extracted from the Bookings tab; takes `{pnr, onClose}` and fetches via `useFetch` when `pnr` is set — Dashboard recent-booking rows and attention-panel PNRs reuse it (client is presentation only).
- **shadcn adapters mirror the shared kit's APIs:** the restyled admin pages import `banner`/`data-table`/`confirm-dialog`/`form-panel`/`field`/`status-badge` from `components/shadcn/` under the *same component names and props* as the DaisyUI `components/ui/` kit, so page diffs were import swaps + markup/classes only and the risk of behavior drift stayed low. Raw shadcn primitives (button, card, input, dialog…) are used directly where no shared counterpart exists.
- **Admin booking actions needed no server change:** `assertBookingOwnership` already grants `role === 'admin'` an unconditional pass, so `GET /bookings/:pnr` and `POST /bookings/:pnr/cancel` work with an admin token and no phone; the bookings-suite section pins that contract (admin 200, stranger 403, tiers, double-cancel 400).
- **Two token formats, one credential story:** the client stores the Better Auth session token (`betterAuthToken`); middleware tries the cheap synchronous legacy JWT first, then resolves the Better Auth session and maps it to the `users` profile (`betterAuthUserId`, `email` fallback). A valid session with no profile is treated as unauthenticated — the next login lazily recreates the profile — so no orphan state can reach business logic.
- **shadcn/ui lives in its own directory** (`components/shadcn/`): Windows filesystems are case-insensitive, so `alert.jsx` and the shared `Alert.jsx` are the same file. The shared `components/ui/` kit (DaisyUI) stays authoritative for existing pages; new shadcn pages never import from it.
- **shadcn tokens alias the RailSathi palette** rather than shadcn's defaults: only new `--color-*` names are declared in `globals.css`, colliding names keep their project meaning, and `Skeleton` uses `bg-muted` (shadcn's default `bg-accent` would render as a solid dark-teal block with this brand).
- **Trips contract defined by tests first** (parallel session's Section 9): flat list fields with full stop snapshots, separate `POST /:id/cancel`, `?train=` filter → 404, delay ≤ 24 h, non-idempotent cancel — implementation aligned to that contract.
- **Time convention:** Bangladesh fixed UTC+6; `originDepartureAt = serviceDate wall clock − 6 h` (e.g. `06:30` → `00:30Z`); Dhaka wall clock exposed as `originDepartureHhMm` so the client never depends on browser timezone.
- **Cancel is one transaction** (status flip + seat release) so a crash can never leave a cancelled trip holding active seats; `released` count returned to the UI.
- **One route per train per day** (409) — a physical train cannot run two routes on one date.
- **Shared components own the shell, pages own the logic:** `Table`/`FormPanel`/`Field`/`ConfirmDialog` handle markup, loading/empty states and dialog plumbing; validation and API calls stay in the page; server is always authoritative (client validation advisory only).

## 8. Exact next development stage

**Real SSLCommerz sandbox smoke + browser acceptance pass:** from a network where `sandbox.sslcommerz.com` is reachable, run the full hosted flow (book → `/pay` → SSLCommerz sandbox page → `/payment/result?status=paid…` → verify `BOOKED`/`PAID`) plus fail/cancel and IPN paths; if the network is still blocked, keep `PAYMENT_PROVIDER=mock-sandbox` for offline demo (switch back with env + `npm run stack:restart`). In the browser, verify `/pay` under both providers and `/payment/result` states, then click through the admin tabs against `docs/UI-UX.md` §5 (especially the §5.1 Dashboard). Beyond that, only the AGENTS.md-postponed scope (live SSLCommerz credentials/live mode onboarding and other postponed items) remains, which requires explicit approval before expanding.
