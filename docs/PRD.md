# PRD — Railway Ticket Booking System (Bangladesh)

| | |
|---|---|
| **Version** | 1.0 |
| **Date** | 2026-12-05 |
| **Status** | Baseline for MVP development |
| **Type** | Portfolio project — simulated railway data |
| **Companions** | `docs/SRS.md` (specification) · `docs/ARCHITECTURE.md` · `docs/DATABASE.md` · `AGENTS.md` |

> **Disclaimer:** All trains, fares, timetables, and operating rules in this document are **simulated for a portfolio project**. Nothing here reflects official Bangladesh Railway policy, and no official integration is implied or attempted.

---

## 1. Introduction

### 1.1 Purpose

This PRD defines the product scope, users, business rules, and acceptance criteria for the MVP of a Railway Ticket Booking System. The accompanying `SRS.md` translates it into testable functional and non-functional requirements.

### 1.2 Scope

A web application where travellers can search trains between two stations on a date, see fares and seat availability, book seats (1–4 passengers), complete payment (in-process mock sandbox or real SSLCommerz hosted checkout in sandbox), receive a PNR-based e-ticket, and cancel with a tiered refund — plus an admin console for managing the simulated railway data. Data is seeded locally; railway, SMS, and identity integrations are absent, and the only external payment dependency is SSLCommerz (sandbox by default, hosted page only — card data never touches this app).

### 1.3 References

- `AGENTS.md` — binding product constraints
- `docs/ARCHITECTURE.md` — system design
- `docs/DATABASE.md` — data model
- `docs/SRS.md` — detailed requirements with FR/NFR/EC IDs

---

## 2. Product Overview

### 2.1 Problem Statement

Booking a train ticket in Bangladesh today means long counter queues or legacy web systems with poor transparency about routes, fares, and seat availability. Travellers cannot quickly answer: *which trains run between A and B on this date, what does it cost, and is a seat free?*

### 2.2 Solution Summary

One coherent flow — **Search → Select → Book → Pay (mock sandbox or SSLCommerz hosted checkout) → Ticket → Manage** — with instant availability, a clear fare breakdown, PNR-based retrieval, and cancellation rules shown up front.

### 2.3 Target Users

| Persona | Description | Need |
|---|---|---|
| **Guest traveller** | One-off visitor, no account | Search and book quickly using a phone number |
| **Registered traveller** | Returning user | Faster booking plus booking history |
| **Administrator** | Manages the simulated railway | Maintain stations/trains/schedules, monitor bookings |
| **Portfolio reviewer** | Recruiter / evaluator | A coherent, well-architected, demo-able product |

### 2.4 Platform

Responsive web application (English UI), modern desktop and mobile browsers. Not a native app; no offline mode.

---

## 3. Objectives and Success Criteria

### 3.1 Product Objectives

| ID | Objective |
|---|---|
| OBJ-1 | Consolidate discovery, booking, ticketing, and cancellation into a single transparent flow |
| OBJ-2 | Guarantee **zero double-booking** of a seat for any trip and journey segment |
| OBJ-3 | Faithfully simulate a real booking lifecycle: holds, payment outcomes, refunds, and a strict status state machine |
| OBJ-4 | Complete the full MVP scope without real-world integrations or invented official policies |
| OBJ-5 | Enable a traveller to go from search to confirmed ticket in under ~2 minutes |

### 3.2 Portfolio Objectives

| ID | Objective |
|---|---|
| POB-1 | Demonstrate full-stack competence: clean modular architecture, documented decisions, testable requirements |
| POB-2 | Keep the stack simple and consistent (Next.js, Express, MongoDB, JavaScript only) so the project is easy to run and review |

### 3.3 Success Criteria

| ID | Criterion |
|---|---|
| SC-1 | All 12 user stories (§5) pass their acceptance criteria in a live demo |
| SC-2 | Concurrency test: N parallel booking attempts for the last remaining seat(s) → **exactly one** succeeds |
| SC-3 | Project builds and lints cleanly; no TypeScript files exist (stack rule) |
| SC-4 | A new developer can run the system using only `README.md` + `docs/` |
| SC-5 | No real credentials, secrets, or third-party integrations present in the repository |

---

## 4. User Roles and Permissions

| Capability | Guest | Registered user | Admin |
|---|:---:|:---:|:---:|
| Search trains, view stations/fares/availability | ✅ | ✅ | ✅ |
| Book (phone required) | ✅ | ✅ | ✅ |
| Pay booking (PNR + matching phone, or signed-in owner/admin) | ✅ | ✅ | ✅ (any booking) |
| View ticket via PNR + phone | ✅ | ✅ | ✅ (any booking) |
| Cancel booking (PNR + phone) | ✅ | ✅ | ✅ (any booking) |
| View own booking history | ❌ | ✅ | ✅ |
| Admin console (stations, trains, schedules, inventory, bookings) | ❌ | ❌ | ✅ |
| Manage user accounts | ❌ | ❌ | ❌ (postponed) |

Detailed permission matrix with API-level enforcement: `SRS.md` §3.

---

## 5. User Stories and Acceptance Criteria

### US-001 — Search trains as a guest
**As a** traveller, **I want** to find trains between two stations on a date, **so that** I can see my options.
- **AC-1.1** Given no session, when the user submits From, To, and a date within the booking window, then results show each matching train with departure/arrival times, duration, distance, and per-class fare with availability.
- **AC-1.2** Given an invalid combination (same station, past date, date > 30 days), when submitted, then a clear inline validation message appears and no results are requested.
- **AC-1.3** Given no trains match, then a friendly empty state with a "modify search" action appears.

### US-002 — Compare classes and availability
**As a** traveller, **I want** to compare AC Sitting, Snigdha, and Shovan fares and seat counts, **so that** I can choose within my budget.
- **AC-2.1** Each result lists all offered classes with fare (BDT) and available/total seats.
- **AC-2.2** A class with 0 availability is visibly marked "Sold out" and cannot be booked.
- **AC-2.3** Low availability (1–19 seats) is visually distinguished from healthy availability.

### US-003 — Register and log in
**As a** frequent traveller, **I want** an account, **so that** my bookings are saved.
- **AC-3.1** Registering with a unique email and password (≥ 6 characters) creates an account and signs the user in.
- **AC-3.2** Registering with an existing email shows a clear error; no account is created.
- **AC-3.3** Login with wrong credentials shows a generic error (no hint which field is wrong).

### US-004 — Book without an account
**As a** guest, **I want** to book with just my phone number, **so that** I don't have to register first.
- **AC-4.1** From a search result, selecting a train/class/date leads to a passenger form (1–4 passengers: name, age, gender) plus required phone; email optional.
- **AC-4.2** Submitting valid details reserves seats, generates a PNR, shows the total fare, and proceeds to payment.
- **AC-4.3** Omitting the phone number blocks submission with an inline error.

### US-005 — Book with an account
**As a** registered user, **I want** bookings linked to my account, **so that** I can find them later.
- **AC-5.1** While signed in, a booking is stored with my user id **and** the phone number.
- **AC-5.2** The booking appears in "My bookings" immediately after creation.

### US-006 — Pay (mock sandbox or SSLCommerz hosted checkout)
**As a** traveller, **I want** a payment step that behaves realistically, **so that** my ticket feels genuine — while keeping demo data safe.
- **AC-6.1** The payment page adapts to the active provider (`GET /api/payments/config`): under `mock-sandbox` it offers test methods (bKash Test / Card Test) and a "Simulate failed payment" toggle; under `sslcommerz` it offers a single SSLCommerz option and redirects the browser to the hosted payment page (sandbox by default).
- **AC-6.2** On verified success, booking becomes `BOOKED`, payment `PAID`, and the user lands on the server-confirmed success page `/payment/success?pnr=…&phone=…` (mock and SSLCommerz; fail/cancel land on `/payment/fail` / `/payment/cancel`) showing the booking summary, transaction ID, amount paid and a **View / print e-ticket** action.
- **AC-6.3** On a simulated or gateway failure, payment is recorded `FAILED`, the booking stays `PENDING_PAYMENT` (seats still held), and a retry option is offered; a validator outage leaves payment `PENDING` with an explanatory message.
- **AC-6.4** Guest payment uses PNR + matching booking phone (the client carries `phone` to `/pay` and sends it with the payment request); signed-in owners/admins can pay with their token instead. Missing proof → 401, wrong phone → 403.
- **AC-6.4** No card/bank data is ever requested or accepted by this app; under SSLCommerz card details are entered only on SSLCommerz's own hosted page, and settlement requires server-side validator API confirmation.

### US-007 — View and print the e-ticket
**As a** traveller, **I want** a printable ticket, **so that** I can keep proof of booking.
- **AC-7.1** The ticket shows PNR, status, journey (stations, times, duration), passengers with assigned seats, fare, payment status, and cancellation deadline.
- **AC-7.2** Print output hides navigation/controls and renders a clean ticket layout.

### US-008 — Retrieve a booking by PNR
**As a** guest, **I want** to retrieve my ticket with PNR + phone, **so that** I don't need an account.
- **AC-8.1** Entering a correct PNR and matching phone displays the full ticket.
- **AC-8.2** A wrong phone shows an explicit "does not match" error and reveals no booking data.

### US-009 — Cancel with refund
**As a** traveller, **I want** to cancel and know my refund, **so that** I can decide informed by the rules.
- **AC-9.1** Cancelling a `BOOKED` ticket before departure shows the applicable refund (90 % > 48 h, 50 % > 12 h, 0 % ≤ 12 h) before confirmation.
- **AC-9.2** After confirmation, status becomes `REFUNDED` (refund > 0) or `CANCELLED` (refund = 0), the refund amount is recorded, and the seats become available to others.
- **AC-9.3** Cancelling after departure or twice is rejected with a clear message.

### US-010 — Booking history
**As a** registered user, **I want** a list of my bookings, **so that** I can revisit any ticket.
- **AC-10.1** The list shows PNR, date, train, class, fare, and status, newest first, each linking to its ticket.
- **AC-10.2** Access requires a valid session; other users' bookings are never shown.

### US-011 — Admin manages railway data
**As an** admin, **I want** to maintain stations, trains, and schedules, **so that** search results stay accurate.
- **AC-11.1** Admin can create/edit stations (code, name, city) and trains (number, name, type, operating days, classes, ordered stops with times/distances).
- **AC-11.2** Deleting a station in use, or a train with future bookings, is refused with an explanation (deactivate instead).
- **AC-11.3** All admin pages are inaccessible to non-admins even when URL-ed directly.

### US-012 — Admin monitors bookings
**As an** admin, **I want** oversight of bookings and inventory, **so that** I can answer "how is the service doing?"
- **AC-12.1** Dashboard shows stations, trains, bookings, passengers, and net revenue counts.
- **AC-12.2** Bookings list can be filtered by status and any ticket opened directly.

---

## 6. MVP Scope and Exclusions

### 6.1 In Scope (MVP)

| Feature | Stories / FRs |
|---|---|
| Search: From → To → Date with fares + availability | US-001, US-002 |
| Station reference data (seeded) | FR-REF-001 |
| Booking with 1–4 passengers, auto seat assignment, PNR | US-004, US-005 |
| Payment via mock sandbox or SSLCommerz hosted checkout (sandbox-first; test methods, failure/retry) | US-006 |
| E-ticket view + print | US-007 |
| PNR + phone lookup | US-008 |
| Cancellation with tiered refund | US-009 |
| Auth: register / login / session | US-003, US-010 |
| Admin: stations, trains/schedules, inventory config, booking monitoring | US-011, US-012 |
| One-way search only; English UI only | — |

### 6.2 Excluded / Postponed

Round-trip search · direct bKash/Nagad integrations · live SSLCommerz store credentials/production onboarding (sandbox-only by default) · waitlist/RAC/quotas (ladies, senior) · clickable seat-map selection · Bangla localization · refunds to a real payment method · SMS/OTP/email notifications · NID/passport verification · live train tracking · chatbot · account management (password reset, profile) · reviews/loyalty · mobile apps · multi-language · real Bangladesh Railway data or API.

### 6.3 Explicit Non-Goals

- No claim of official accuracy: fares/timetables are fictional and loosely modelled at most.
- No handling of real money in the demo: SSLCommerz runs in sandbox unless live store credentials are explicitly configured via env, and refunds are recorded values only (never transferred).
- No production hardening (HA, DR, compliance certifications).

---

## 7. Business Rules

*Rules confirmed in `AGENTS.md` are marked **[Approved]**; everything else is an **[Assumption]** pending confirmation (see §10).*

| ID | Rule | Source |
|---|---|---|
| BR-001 | Booking window: journey date ≥ today and ≤ today + 30 days | [Approved] |
| BR-002 | Booking cutoff: no new bookings within 2 hours before departure | [Approved] |
| BR-003 | A train is bookable only on its operating days (weekly offs excluded) | [Approved] |
| BR-004 | Both stations must be stops of the train, in travel order (origin ≠ destination) | [Approved] |
| BR-005 | 1–4 passengers per booking | [Approved] |
| BR-006 | Passenger requires name, age (0–120), gender (M/F/O); **no NID/passport** | [Approved] |
| BR-007 | Fare = simulated per-km rate for the class × segment distance, rounded to nearest 5 BDT; server is authoritative. *Per-km rates are seed configuration, not official fares* | [Assumption] |
| BR-008 | Flat fare per passenger regardless of age (child/senior pricing unknown → postponed) | [Assumption] |
| BR-009 | Seat inventory is **trip-specific and segment-aware**; reservations are atomic; double-booking is impossible | [Approved] |
| BR-010 | Seats are assigned automatically at booking; users never pick a seat | [Approved] |
| BR-011 | Unpaid bookings hold seats for **15 minutes**, then expire and release seats | [Assumption] |
| BR-012 | Payments run through a provider seam: mock sandbox (`bkash_test`/`card_test`, optional simulated failure) or SSLCommerz hosted checkout (sandbox default; settlement only after server-side validator confirmation). Failure keeps the booking payable until hold expiry | [Approved] |
| BR-013 | Refund tiers by time before departure: **> 48 h → 90 %, > 12 h → 50 %, ≤ 12 h → 0 %** | [Approved] |
| BR-014 | Cancellation allowed until departure time; refunds are recorded, not actually transferred | [Approved] / [Assumption] (no real rail) |
| BR-015 | Booking state machine: `PENDING_PAYMENT → BOOKED → CANCELLED/REFUNDED`, plus `PENDING_PAYMENT → EXPIRED/CANCELLED`; illegal transitions rejected | [Approved] |
| BR-016 | PNR format `RTB-XXXXXX` (6 chars, unique); required for all lookups | [Assumption] |
| BR-017 | Viewing/cancelling a booking requires PNR + matching phone, or an admin session | [Approved] |
| BR-018 | Guest booking allowed with a phone number only; accounts optional | [Approved] |
| BR-019 | Admin may **deactivate** trains but not delete one that has future bookings; stations in use cannot be deleted | [Approved] |
| BR-020 | All validations and prices are re-computed server-side; client-side checks are advisory only | [Approved] |
| BR-021 | Admin authorization is enforced server-side on every admin endpoint | [Approved] |
| BR-022 | One booking covers one trip, one segment, one class | [Assumption] |

---

## 8. Non-Functional Goals

Summary only — detailed, verifiable NFRs live in `SRS.md` §6.

| ID | Goal |
|---|---|
| NFR-001 | Search responds in < 2 s and booking confirmation in < 3 s at portfolio-scale load |
| NFR-002 | Data integrity: zero double-bookings under concurrency |
| NFR-003 | Security: hashed passwords, signed tokens, server-side authorization, no secrets in the client |
| NFR-004 | Reliability: failed/expired payments never strand a seat; sweeps are idempotent |
| NFR-005 | Usability: responsive layout, ≤ 4 steps to a ticket, plain-language errors |
| NFR-006 | Compatibility: latest 2 versions of Chrome/Edge/Firefox/Safari; viewports ≥ 360 px |
| NFR-007 | Maintainability: modular monolith, JavaScript only, documentation kept in sync |
| NFR-008 | Auditability: booking, payment, and refund fields retained for review |

---

## 9. Error and Edge-Case Scenarios (business view)

Full technical matrix (detection, HTTP status, system response) in `SRS.md` §7 with matching IDs.

| ID | Scenario | Expected user-visible outcome |
|---|---|---|
| EC-001 | Same origin and destination | Blocked with "choose two different stations" |
| EC-002 | Unknown station | Clear "station not found" error; no results |
| EC-003 | Invalid, past, or > 30-day date | Inline date error; search not executed |
| EC-004 | No trains match (incl. non-operating day) | Friendly empty state, refine-search action |
| EC-005 | Train departed or inside 2 h cutoff when booking attempted | Booking refused with "booking closed for this departure" |
| EC-006 | Class sold out at search time | "Sold out" badge; book action disabled |
| EC-007 | Two travellers race for the last seat | Exactly one booking succeeds; the other gets "seats just taken — try another" |
| EC-008 | Payment not completed within 15 minutes | Booking `EXPIRED`, seats released, user informed before paying |
| EC-009 | Simulated or gateway payment failure / validator outage | `FAILED` payment (booking still payable, retry offered) for mock declines, init failures and invalid/fail/cancel callbacks; `PENDING` with explanation during a validator outage |
| EC-010 | Pay/cancel on an already terminal booking | Rejected with current status ("already cancelled/paid") |
| EC-011 | Invalid passenger data or > 4 passengers | Field-level errors; nothing reserved |
| EC-012 | PNR does not exist | "Booking not found" (no data leakage) |
| EC-013 | PNR with wrong phone | "Phone does not match this booking"; no booking data shown |
| EC-014 | Cancel after departure or double cancel | Rejected with explanation; state unchanged |
| EC-015 | Cancellation exactly at a refund boundary (48 h / 12 h) | Lower tier applies (strict `>` comparison); shown before confirmation |
| EC-016 | Duplicate registration / wrong credentials | Clear error; no session issued |
| EC-017 | Missing/expired token or non-admin on admin route | Redirect to login / 403 — never silent success |
| EC-018 | Admin attempts guarded deletion | Refused with reason and suggested action (deactivate) |
| EC-019 | Double-clicked "Book" submit | UI prevents duplicate submit; known limitation: no server idempotency key (postponed) |
| EC-020 | API unreachable / network failure | Visible error state with retry; no false success |

---

## 10. Assumptions and Open Items

*Unknown business rules are recorded here; approval converts them to [Approved] in §7.*

| ID | Assumption | Impact if wrong |
|---|---|---|
| A-001 | Per-km fares, timetable, and train names are fictional seed data | Cosmetic only — rates are configuration |
| A-002 | Flat fare per passenger (no child/senior discounts) in MVP | Fare calculation simplified |
| A-003 | Refund tiers and cutoffs as in BR-013/BR-002 are accepted portfolio rules | Change is isolated to one calculation |
| A-004 | Single timezone (Asia/Dhaka), no DST handling | Date logic stays simple |
| A-005 | 15-minute payment hold | One constant in configuration |
| A-006 | English-only UI; one-way search only | Scope boundary, already agreed |
| A-007 | Admin and demo accounts are created by the seed script (credentials in `README.md`) | Seeding procedure only |
| A-008 | Portfolio-scale load (single-digit concurrent users) | NFR targets sized accordingly |
| A-009 | Refunds are recorded values only — no money movement back to the gateway | Provider-agnostic refund record |
| A-010 | "Print ticket" = browser print of the ticket page (no PDF generation) | Feature stays CSS-only |
| A-011 | Phone stored as free text (min 6 characters); no strict BD format validation | Lookup relies on exact match |
| A-012 | No password reset / account recovery in MVP | Known gap; users rely on seeded accounts |

---

## 11. Future Releases

Priority-ordered candidates beyond MVP: Bangla UI · seat-map selection · round-trip search · waitlist & quotas · age-based fares · live SSLCommerz store credentials + production callback hardening · OTP-based lookup · password reset · server-side idempotency keys · admin user management · live tracking.
