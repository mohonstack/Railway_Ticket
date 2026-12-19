# SRS — Railway Ticket Booking System (Bangladesh)

| | |
|---|---|
| **Version** | 1.0 |
| **Date** | 2026-12-05 |
| **Status** | Baseline for MVP development |
| **Parent document** | `docs/PRD.md` (business intent, personas, objectives) |
| **Design references** | `docs/ARCHITECTURE.md` · `docs/DATABASE.md` · `AGENTS.md` |

> **Disclaimer:** All railway data is simulated. This specification does not encode, and must not be read as, official Bangladesh Railway policy.

**Requirement ID conventions:** `FR-<MODULE>-<NNN>` functional · `NFR-<NNN>` non-functional · `BR-<NNN>` business rule (mirrors PRD §7) · `EC-<NNN>` error/edge case · `A-<NNN>` assumption. *Must* = MVP blocker; *Should* = desired, may defer within MVP.

---

## 1. Introduction

### 1.1 Purpose
Specifies what the system **shall** do: functional behavior, business rules, non-functional quality attributes, and error handling for the MVP. It is the verification baseline — every *shall* is testable.

### 1.2 Scope
One web application: traveller-facing booking flow + admin console, backed by a modular Express API and MongoDB Atlas, using seeded simulated data. Exclusions are listed in PRD §6.2 and are out of scope for this specification.

### 1.3 Definitions
- **Trip** — a scheduled run of a route on a specific date; the unit of inventory (differs from a physical *train*, see `DATABASE.md`).
- **Segment** — the stretch between two consecutive stops of a trip; a journey occupies one or more contiguous segments.
- **Hold** — a temporary (`HELD`) seat reservation created at booking, expiring after 15 minutes if unpaid.
- **PNR** — passenger name record; the public booking reference (`RTB-XXXXXX`).
- **BDT** — Bangladeshi Taka; all monetary values are whole BDT.

### 1.4 Overview
Sections 3–4 define actors and functional requirements; §5 restates business rules formally; §6 quality attributes; §7 error/edge behavior; §8 traceability; §9 assumptions.

---

## 2. Overall Description

### 2.1 System context
Travellers and admins interact through a responsive Next.js frontend (React, Tailwind CSS, DaisyUI, JavaScript/JSX). All business logic lives in a separate Express API (JavaScript) with MongoDB (Mongoose) as the store. The browser never computes authoritative fares, availability, or refunds. Detailed architecture: `ARCHITECTURE.md`; data model: `DATABASE.md`.

### 2.2 Operating environment
- Client: latest 2 versions of Chrome, Edge, Firefox, Safari; viewports ≥ 360 px; JavaScript enabled.
- Server: Node.js 20+; API on `:4000`, frontend dev server on `:3000`; MongoDB Atlas (replica set — required for transactions).
- Configuration via environment (`MONGODB_URI`, `JWT_SECRET`, `CORS_ORIGIN`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_API_URL`, `PAYMENT_PROVIDER`, `PAYMENT_MODE`); `.env` never committed. `PAYMENT_PROVIDER` selects `mock-sandbox` (default; in-process simulation) or `sslcommerz` (hosted checkout); `PAYMENT_MODE` is `sandbox` by default, while `live` requires explicit SSLCommerz store credentials from env. `BETTER_AUTH_URL` is the public API origin used to build SSLCommerz callback URLs.

### 2.3 Constraints
| ID | Constraint |
|---|---|
| CON-1 | JavaScript/JSX only — no TypeScript anywhere |
| CON-2 | Single deployable API (modular monolith); no microservices, queues, or external buses |
| CON-3 | Railway data, SMS, email, and NID are simulated or absent. Payment integration is limited to the provider seam: in-process mock sandbox or **SSLCommerz hosted checkout** (sandbox-first; live only with explicit real env credentials; no direct bKash/Nagad integration, no card data stored) |
| CON-4 | English-only UI; one-way search |
| CON-5 | All railway data is seeded; no official BR policies encoded |

### 2.4 Dependencies
MongoDB Atlas availability; npm registry; seeded reference data present (a system with no stations cannot search — see EC-021). For hosted payments, reachability of the configured SSLCommerz origin (sandbox by default) is required; when it is unreachable, session init fails as a retryable domain outcome and the mock provider can be selected by env instead.

---

## 3. User Roles and Permissions

| Role | Creation | Session | Distinct privileges |
|---|---|---|---|
| **Guest** | none | none (optional token) | Search; book with phone; pay/view/cancel own booking via PNR + matching phone |
| **Registered user** | self-registration | JWT (7 days) | All guest rights + booking history bound to account |
| **Admin** | seed script only | JWT with `role=admin` | Everything above for any booking + admin console (stations, trains/schedules, inventory config, booking monitoring, stats) |

**Permission matrix** (✅ allowed, ❌ denied):

| Capability | Guest | User | Admin |
|---|:---:|:---:|:---:|
| `GET` stations, search, availability | ✅ | ✅ | ✅ |
| Create booking (phone required) | ✅ | ✅ | ✅ |
| Pay/read/cancel booking with matching phone | ✅ | ✅ | ✅ |
| Read/cancel **any** booking | ❌ | ❌ | ✅ |
| `GET /me/bookings` (own history) | ❌ | ✅ | ✅ |
| Admin endpoints (CRUD, stats, all bookings) | ❌ | ❌ | ✅ |
| Register / login | ✅ | — (already signed in) | — |

Authorization is enforced **server-side on every request** (FR-AUTH-005); UI hiding is cosmetic only.

---

## 4. Functional Requirements

### 4.1 Authentication & session — `AUTH`

| ID | Requirement | P |
|---|---|---|
| FR-AUTH-001 | The system **shall** register a user from name, email, password (≥ 6 chars), optional phone; reject a duplicate email with a conflict error; hash the password with bcrypt (cost ≥ 10). | Must |
| FR-AUTH-002 | The system **shall** authenticate email + password and issue a signed JWT (payload: subject id, role; 7-day expiry) on success; invalid credentials **shall** yield one generic error (no field hint). | Must |
| FR-AUTH-003 | The frontend **shall** persist the token, attach it as `Authorization: Bearer` on protected requests, and treat 401 as session loss: clear stored auth and redirect to login. | Must |
| FR-AUTH-004 | The system **shall** expose `GET /me` returning the current user's id, name, email, role for a valid token. | Must |
| FR-AUTH-005 | The system **shall** reject every admin endpoint for non-admin or token-less callers (401/403) regardless of client state. | Must |
| FR-AUTH-006 | The system **shall not** provide password reset, email verification, or OTP in MVP (A-012). | Must |

### 4.2 Stations & reference data — `REF`

| ID | Requirement | P |
|---|---|---|
| FR-REF-001 | The system **shall** return all active stations (code, name, city) sorted by name for search selectors. | Must |
| FR-REF-002 | The system **shall** treat station codes as stable public identifiers (uppercase, unique) used in all search/booking requests. | Must |

### 4.3 Search — `SRCH`

| ID | Requirement | P |
|---|---|---|
| FR-SRCH-001 | The system **shall** accept `from`, `to`, `date` and return trains where both stations are stops **in travel order**, the train operates on that weekday, it is active, and departure has not passed — each with departure/arrival times, next-day flag, duration, distance, and per-class fare + availability. | Must |
| FR-SRCH-002 | The system **shall** validate search inputs: both stations required and different, well-formed date, `today ≤ date ≤ today+30`; violations return 400 with a specific message (EC-001, EC-002, EC-003). | Must |
| FR-SRCH-003 | The system **shall** return HTTP 200 with an empty result list (not an error) when no train matches (EC-004). | Must |
| FR-SRCH-004 | The system **shall** compute availability per class as trip-specific seat inventory minus active reservations overlapping the requested journey segments (see BR-009). | Must |
| FR-SRCH-005 | The system **shall** expose `GET /trains/:number/availability?date&class` returning `{totalSeats, bookedSeats, available}` for refresh views. | Should |
| FR-SRCH-006 | Search results **shall** be ordered by departure time. | Should |

### 4.4 Booking — `BKG`

| ID | Requirement | P |
|---|---|---|
| FR-BKG-001 | The system **shall** create a booking from train, date, class, from/to, 1–4 passengers (name, age, gender), phone, optional email — after re-validating **all** rules server-side (BR-001…BR-006, BR-020). | Must |
| FR-BKG-002 | On creation the system **shall** atomically reserve one seat per passenger for the journey's segments, assign seat labels automatically (no user selection), create the booking as `PENDING_PAYMENT`, generate a unique PNR, and return fare total + PNR (201). | Must |
| FR-BKG-003 | If any seat cannot be reserved, the system **shall** fail the whole booking with 409 and leave no partial reservation (all-or-nothing). | Must |
| FR-BKG-004 | The system **shall** attach the authenticated user id to a booking made while signed in; guest bookings **shall** still require phone. | Must |
| FR-BKG-005 | The system **shall** retrieve a booking only by exact PNR **plus** matching phone, or any PNR for an admin session; mismatches return 403 without leaking booking data (EC-012, EC-013). | Must |
| FR-BKG-006 | The system **shall** list the signed-in user's bookings, newest first, with pnr, date, train, class, fare, status, refund amount. | Must |
| FR-BKG-007 | The system **shall** cancel a `PENDING_PAYMENT` or `BOOKED` booking until departure: release seats, compute refund per BR-013, set `REFUNDED` (refund > 0) or `CANCELLED` (refund = 0), record refund amount and timestamp; terminal bookings and post-departure attempts are rejected (400). | Must |
| FR-BKG-008 | The system **shall** expire unpaid bookings at `expiresAt` (creation + 15 min): booking → `EXPIRED`, seats released — via an idempotent sweep **and** lazy reclaim on seat conflict (see ARCH/DATABASE §6). | Must |
| FR-BKG-009 | The system **shall** enforce the booking state machine (§5, BR-015): any transition not listed shall be rejected with 400 and no data change. | Must |
| FR-BKG-010 | Fare computation (BR-007) **shall** occur server-side only; the client displays the server-provided total. | Must |

### 4.5 Payment — `PAY`

| ID | Requirement | P |
|---|---|---|
| FR-PAY-001 | The system **shall** accept payments only from `PENDING_PAYMENT` bookings; other states return 400 (EC-010). Ownership follows the booking rule: a payment or payment-status request requires either a signed-in owner/admin token or the booking's phone (guest flow — phone in the pay body, query for status); no proof returns 401 and a mismatched phone returns 403 without leaking booking data. Accepted methods depend on the active provider from `GET /payments/config`: `mock-sandbox` accepts `bkash_test` / `card_test` (optional `simulation: "failure"\|"pending"`), `sslcommerz` accepts only `sslcommerz`; unsupported methods or simulation on a non-simulating provider return 400. | Must |
| FR-PAY-002 | On verified success the system **shall**, atomically with the booking transition: set payment `PAID` (provider transaction id — `TEST-…` for mock, bank transaction id for SSLCommerz — and timestamp) and booking `BOOKED`, converting all holds to `CONFIRMED`. Mock success is confirmed in-process; SSLCommerz success/IPN settles only after the validator API confirms status `VALID`/`VALIDATED` with matching `tran_id`, amount, and currency. | Must |
| FR-PAY-003 | On failure the system **shall** record payment attempt `FAILED` (simulated decline, SSLCommerz session-init failure, fail/cancel callback, or validation mismatch), keep the booking `PENDING_PAYMENT` and seats held until `expiresAt`, and return the booking so the client can offer retry (EC-009). Gateway failures are HTTP 200 domain outcomes (`payment.status: "FAILED"`), not HTTP errors. | Must |
| FR-PAY-004 | The system **shall** append every attempt (time, method, result, transaction id) to the payment audit trail, and append pending-payment timeout sweeps as failed attempts. | Should |
| FR-PAY-005 | The system **shall not** accept, transmit, or store real card/bank credentials at any point (CON-3). Under SSLCommerz the payment form is hosted by SSLCommerz; only gateway transaction references (`tran_id` in `providerRef`, bank transaction id) are stored. | Must |
| FR-PAY-006 | For hosted checkout the system **shall** initiate a session outside any transaction, return `PENDING` with a `redirectUrl` validated to the SSLCommerz domain (or non-production test override), persist and reuse the URL while the payment remains pending (replacing it after timeout), and redirect browser callbacks (`success`/`fail`/`cancel`) to the client outcome landing pages `/payment/{success,fail,cancel}` (303, without leaking PNR for unknown/invalid transactions — those land on `/payment/result?status=…`) while `ipn` returns JSON. | Must |
| FR-PAY-007 | A validator API outage **shall** leave the payment `PENDING` with an explanatory `lastError` (no settlement); forged, unknown, mismatched, or duplicate/late callbacks **shall** never settle or rewrite a payment. | Must |
| FR-PAY-008 | `GET /payments/config` **shall** advertise the active provider, mode, flow, methods, and simulation support without exposing any secrets. `POST /payments/webhook` (signed mock webhooks) is mock-provider only and returns 400 under SSLCommerz. | Must |

### 4.6 Ticket — `TKT`

| ID | Requirement | P |
|---|---|---|
| FR-TKT-001 | The system **shall** render a ticket containing: PNR, status, train name/number, date, journey stations + times + duration + distance, passenger table with assigned seats, class, fare, payment status, cancellation deadline, refund amount when applicable. | Must |
| FR-TKT-002 | The ticket page **shall** provide a print action whose print output excludes navigation and interactive controls (EC/US-007). | Must |
| FR-TKT-003 | Ticket access **shall** follow FR-BKG-005 (PNR + phone or admin). | Must |

### 4.7 Admin console — `ADM`

| ID | Requirement | P |
|---|---|---|
| FR-ADM-001 | Admin **shall** be able to create, edit, and delete stations — deletion refused (409) while referenced by any train (BR-019). | Must |
| FR-ADM-002 | Admin **shall** be able to create, edit trains: number, name, type, operating days, classes (coaches × seats/stop layout), ordered stops (station, arrival/departure, day offset, km). | Must |
| FR-ADM-003 | Admin **shall** be able to deactivate a train; deleting a train with future bookings **shall** be refused (409) with guidance to deactivate (BR-019, EC-018). | Must |
| FR-ADM-004 | Admin **shall** view all bookings, filterable by status, opening any full ticket. | Must |
| FR-ADM-005 | Admin **shall** see dashboard counts: stations, trains, bookings, passengers, net revenue (sum of paid − refunded). | Should |
| FR-ADM-006 | Admin **shall** be able to edit inventory configuration (coaches/seats per class) for future trips; changes **shall not** retroactively alter reservations already made. | Should |
| FR-ADM-007 | Every admin mutation **shall** be auditable in-session (operator = admin token subject). | Should |

### 4.8 Cross-cutting — `X`

| ID | Requirement | P |
|---|---|---|
| FR-X-001 | The API **shall** expose a health endpoint for liveness checks. | Should |
| FR-X-002 | All API errors **shall** use the shape `{ "error": "<human-readable message>" }` (see ARCH §6). | Must |
| FR-X-003 | The seed command **shall** be idempotent: re-running it shall not duplicate data. | Must |

---

## 5. Business Rules (formal)

Identical to PRD §7 (IDs align); restated here as the specification baseline.

| ID | Formal rule | Status |
|---|---|---|
| BR-001 | `bookingDate ∈ [today, today+30]` | Approved |
| BR-002 | Booking allowed only when `departureAt − now > 2h` | Approved |
| BR-003 | Train bookable iff `weekday(date) ∈ train.days` (0=Sun…6=Sat) | Approved |
| BR-004 | `index(from) < index(to)` within the train's ordered stop list; both exist | Approved |
| BR-005 | `1 ≤ passengers ≤ 4` | Approved |
| BR-006 | Passenger: `name` non-empty, `0 ≤ age ≤ 120`, `gender ∈ {M,F,O}`; no identity documents | Approved |
| BR-007 | `fare = round5(distanceKm × perKmRate[class])`; server-authoritative | **Assumption A-001** |
| BR-008 | `totalFare = fare × passengers` (no age-based pricing) | **Assumption A-002** |
| BR-009 | Inventory keyed by trip; a seat is unavailable for a requested segment range iff an active reservation shares ≥ 1 segment; reservation writes are atomic and database-enforced (partial unique index) | Approved |
| BR-010 | Seat assignment automatic, first-free order per coach; immutable after booking | Approved |
| BR-011 | `expiresAt = createdAt + 15 min` for `PENDING_PAYMENT` | **Assumption A-005** |
| BR-012 | Payment runs through the active provider (`mock-sandbox` methods `bkash_test`, `card_test` or `sslcommerz` hosted checkout; settlement confirmed server-side only); failure retains booking + hold | Approved |
| BR-013 | Refund % at cancellation: `hoursToDeparture > 48 → 90`, `> 12 → 50`, else `0` (strict `>`) | Approved |
| BR-014 | Cancel allowed while `status ∈ {PENDING_PAYMENT, BOOKED}` and `now < departureAt`; refund recorded only | Approved / A-009 |
| BR-015 | States: `PENDING_PAYMENT → {BOOKED, CANCELLED, EXPIRED}`; `BOOKED → {CANCELLED, REFUNDED}`; terminal: `{CANCELLED, REFUNDED, EXPIRED}` | Approved |
| BR-016 | `pnr = "RTB-" + 6 unique chars [A-Z2-9]` (ambiguous glyphs excluded) | **Assumption A-010a** |
| BR-017 | Read/cancel requires `(pnr && phone == booking.phone)` or admin | Approved |
| BR-018 | Guest booking permitted; phone mandatory for all bookings | Approved |
| BR-019 | No deletion of in-use stations or trains with future bookings; deactivate instead | Approved |
| BR-020 | All validation/fare/refund logic server-side; client advisory only | Approved |
| BR-021 | Admin endpoints check `role == admin` server-side | Approved |
| BR-022 | One booking = one trip + one segment range + one class | **Assumption A-012a** |

---

## 6. Non-Functional Requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-001 | Performance | Search API p95 < 2 s; booking creation p95 < 3 s at portfolio load (≤ 20 concurrent users) | Timed API tests |
| NFR-002 | Integrity | **Zero** double-booked seats under concurrent attempts (SC-2) | Concurrency test: N parallel bookings for last seat |
| NFR-003 | Security | bcrypt (≥10) for passwords; JWT signed with server-side secret; secrets never in client bundle/repo; CORS allowlist; helmet; rate-limited auth endpoints; no `dangerouslySetInnerHTML` | Code review + config check |
| NFR-004 | Reliability | Failed/expired payments release seats deterministically; sweeps idempotent (safe to re-run); no orphaned `HELD` rows beyond grace period; callback processing idempotent and settled payments immutable | Repeat seed/sweep runs; EC-008 test; duplicate/forged callback tests |
| NFR-005 | Usability | Complete booking in ≤ 4 screens; all errors in plain language with a recovery action; responsive from 360 px; visible focus states | Demo script (SC-1) |
| NFR-006 | Compatibility | Latest 2 versions of Chrome/Edge/Firefox/Safari; no IE | Manual spot-check |
| NFR-007 | Accessibility | Semantic landmarks/labels, keyboard-navigable forms, text contrast ≥ 4.5:1, status conveyed by text (not color alone) | Lighthouse/axe spot-check |
| NFR-008 | Maintainability | Modular monolith per ARCH §2; JavaScript only (CON-1); lint + build pass; docs updated with behavior changes | `npm run lint && npm run build`; doc review |
| NFR-009 | Auditability | Booking/payment records retain status history, refund amount, payment attempts, timestamps | DB inspection |
| NFR-010 | Scalability | Schema supports ≥ 10k bookings without query redesign (indexed lookups by pnr, phone, trip, user) | Explain plans on key queries |
| NFR-011 | Portability | All environment-specific values in env vars; fresh clone runnable with documented steps only | Clean-machine setup (SC-4) |
| NFR-012 | Data lifecycle | Admin data edits never rewrite completed trips (snapshot rule, DATABASE §3.7); no hard delete of bookings | Code review |

---

## 7. Error and Edge-Case Scenarios

Response contract: all failures return `{ "error": "…" }` (FR-X-002); 500s log internally and expose only a generic message. Client behavior: inline alert on forms, 401 → re-auth, 409 → recovery path.

| ID | Trigger | Detection | System response | User sees |
|---|---|---|---|---|
| EC-001 | `from == to` | Search/booking validation | 400 | "Choose two different stations" |
| EC-002 | Unknown station code | Reference lookup | 404/400 | "Station not found" |
| EC-003 | Date malformed, past, or > +30 d | Date validation | 400 | Inline date error |
| EC-004 | No matching train | Query returns [] | **200** empty list | Empty state + refine action |
| EC-005 | Departure ≤ now, or within 2 h cutoff | Booking validation (BR-002) | 400 | "Booking closed for this departure" |
| EC-006 | Requested class full at search | Availability = 0 | 200, `available: 0` | "Sold out", action disabled |
| EC-007 | Concurrent last-seat booking | Partial unique index conflict (`E11000`) | 409 after bounded retry | "Seats just taken — try another" |
| EC-008 | Payment after 15-min hold | Sweep / lazy reclaim (FR-BKG-008) | Booking `EXPIRED`; pay attempt → 400 | "Hold expired — please book again" |
| EC-009 | Simulated decline, gateway init/validation/callback failure, or validator outage | `simulation: "failure"`; SSLCommerz init rejection, fail/cancel callback, validator invalid status or field mismatch; socket/HTTP outage | 200 with payment `FAILED` and hold intact (retry allowed); validator outage leaves payment `PENDING` with `lastError` | Failure notice + Retry; outage shows "couldn't confirm yet — try again" |
| EC-010 | Pay/cancel on terminal booking | State machine (BR-015) | 400 | "Already cancelled/paid" + current status |
| EC-011 | Invalid passenger payload / > 4 | Booking validation | 400 with field errors | Field-level messages; nothing reserved |
| EC-012 | PNR not found | Lookup miss | 404 | "Booking not found" |
| EC-013 | PNR + wrong phone | Ownership check (BR-017) | 403 | "Phone does not match" — no data leaked |
| EC-014 | Cancel after departure / repeat cancel | Time + state check | 400 | Explanation; state unchanged |
| EC-015 | Cancel at exact 48 h / 12 h boundary | Strict `>` in BR-013 | 200 with lower tier | Refund % shown before confirm |
| EC-016 | Duplicate email / bad credentials | Unique index / bcrypt compare | 409 / 401 | Clear (dup) / generic (login) error |
| EC-017 | Missing/expired token, role escalation attempt | JWT verify + role check | 401/403 | Redirect to login / "not allowed" |
| EC-018 | Admin deletes in-use station or train w/ future bookings | Referential checks (BR-019) | 409 | Reason + "deactivate instead" |
| EC-019 | Double-clicked submit | Client: disable-on-submit; server: index | One booking only | Single confirmation (see A-013) |
| EC-020 | API unreachable / timeout | Fetch failure | n/a (client) | Error banner + Retry |
| EC-021 | Empty database (seed not run) | Search on zero stations | 200 empty / 404 station | "No data — run `npm run seed`" guidance |
| EC-022 | Station/train edited while trips exist | Snapshot rule (NFR-012) | Edit affects future trips only | Completed tickets unchanged |

---

## 8. Traceability — User Stories → Requirements

| Story | Primary requirements |
|---|---|
| US-001 Search | FR-SRCH-001/002/003/006, FR-REF-001, EC-001–004 |
| US-002 Compare | FR-SRCH-001/004, BR-007/009, EC-006 |
| US-003 Auth | FR-AUTH-001/002/003, EC-016 |
| US-004 Guest booking | FR-BKG-001/002/003, BR-005/006/018, EC-011 |
| US-005 Account booking | FR-BKG-004, FR-BKG-006 |
| US-006 Payment | FR-PAY-001–008, BR-012, EC-009 |
| US-007 Ticket | FR-TKT-001/002 |
| US-008 Lookup | FR-BKG-005, FR-TKT-003, EC-012/013 |
| US-009 Cancel | FR-BKG-007/009, BR-013/014, EC-010/014/015 |
| US-010 History | FR-BKG-006, FR-AUTH-004 |
| US-011 Admin data | FR-ADM-001/002/003, BR-019, EC-018 |
| US-012 Admin monitor | FR-ADM-004/005 |

---

## 9. Assumptions and Open Items

Identical IDs to PRD §10 (A-001 … A-012), plus specification-level ones below. Approval of an assumption upgrades its BR row in §5 from *Assumption* to *Approved*.

| ID | Assumption | Impact if wrong |
|---|---|---|
| A-010a | PNR format `RTB-` + 6 chars from `[A-Z2-9]` | Cosmetic; uniqueness unaffected |
| A-012a | Single trip/segment/class per booking | Would require multi-segment fare split design |
| A-013 | Client-side submit locking is sufficient to prevent double-click duplicates (no server idempotency key in MVP) | Rare duplicate booking under deliberate abuse; EC-019 documented |
| A-014 | Portfolio load targets (NFR-001) — 20 concurrent users | Targets rescale; architecture unchanged |
| A-015 | Sweep jobs run inside the API process (single instance) | Multi-instance deploy would need a shared scheduler |
