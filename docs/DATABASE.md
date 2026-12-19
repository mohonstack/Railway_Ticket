# Database Design — Railway Ticket Booking System (Bangladesh)

> **Database:** MongoDB (Atlas) · **ODM:** Mongoose (application layer) · **Design phase:** no application code yet.
> **Companions:** `docs/ARCHITECTURE.md` (system design) · `AGENTS.md` (binding product constraints).
> **Scope note:** this document defines the **authoritative persistence model**. It refines the seat-inventory concurrency sketch in `ARCHITECTURE.md` §5 (which described a simpler per-trip seat array); where mechanics differ, **this document governs**.

---

## 1. Modeling principles

1. **Physical train ≠ scheduled trip.** `trains` describes rolling stock (train number, name, coaches, seats — what *can* run). `trips` is one scheduled run of a route on one date (what *is* running). Inventory, bookings, and reservations always hang off a **trip**, never off a train.
2. **Trip-specific, segment-aware inventory.** A seat on trip T on date D is independent of the same physical seat on another trip/date. Within a trip, a seat may be sold for one set of stop-segments and re-sold for a non-overlapping set (e.g., Dhaka→Chattogram, then Chattogram→Sylhet passengers on the same seat are fine; two passengers both needing the Akhaura→Chattogram stretch are not).
3. **Embed what is read together; reference what has its own lifecycle.**

   | Entity | Placement | Rationale |
   |---|---|---|
   | Passengers | **Embedded** in `bookings` | Never exist outside a booking; read together; no independent references |
   | Route stops | **Embedded** in `routes` | Ordered, small (≤ 20), always read with the route |
   | Trip stops | **Embedded snapshot** in `trips` | Route edits must not rewrite history of past trips |
   | Payments | **Separate collection** (1:1 with booking) | Own status machine, audit trail, refund record |
   | Seat reservations | **Separate collection** | Own lifecycle (HELD → CONFIRMED → …), queried by trip/seat/segment, high write volume |
4. **Reference style:** ObjectIds for internal entities (users, trips, bookings); **stable business keys** for public entities — `stations.code` (e.g. `"DHK"`) is used in URLs and seeds, so reservations/bookings store the code (plus denormalized name for display).
5. **Conventions:** camelCase fields; BSON `Date` for instants (stored UTC, displayed Asia/Dhaka); `YYYY-MM-DD` **strings** for calendar dates (`serviceDate`) to avoid timezone math; whole BDT as integers; `segments` and `seq` are 0-based integers; every collection carries `createdAt` / `updatedAt`.

---

## 2. ER-style relationship diagram

```mermaid
erDiagram
    USERS ||--o{ BOOKINGS : "places"
    STATIONS }o--o{ ROUTES : "appear in route stops"
    ROUTES ||--o{ TRIPS : "scheduled as"
    TRAINS ||--o{ TRIPS : "operates"
    TRAINS ||--o{ COACHES : "owns"
    COACHES ||--o{ SEATS : "contains"
    TRIPS ||--o{ BOOKINGS : "sold on"
    BOOKINGS ||--|| PAYMENTS : "settled by"
    BOOKINGS ||--o{ PASSENGERS : "contains (embedded)"
    BOOKINGS ||--o{ SEAT_RESERVATIONS : "owns"
    TRIPS ||--o{ SEAT_RESERVATIONS : "inventory of"
    SEATS ||--o{ SEAT_RESERVATIONS : "assigned to"

    USERS {
        string email PK
        string name
        string role
    }
    STATIONS {
        string code PK
        string name
        string city
    }
    ROUTES {
        string code PK
        string originDepartureTime
        array operatingDays
        array stops
    }
    TRAINS {
        string number PK
        string name
        string type
    }
    COACHES {
        objectId trainId FK
        string coachCode
        string classCode
    }
    SEATS {
        objectId coachId FK
        string seatNumber
        string position
    }
    TRIPS {
        objectId routeId FK
        objectId trainId FK
        string serviceDate
        string status
    }
    BOOKINGS {
        string pnr PK
        objectId tripId FK
        string status
        int totalFare
    }
    PASSENGERS {
        string name
        int age
        string gender
        string seatNumber
    }
    PAYMENTS {
        objectId bookingId FK
        string method
        string status
        int amount
        string providerRef
    }
    SEAT_RESERVATIONS {
        objectId tripId FK
        objectId seatId FK
        array segments
        string status
    }
```

---

## 3. Collections and fields

### 3.1 `users`

| Field | Type | Notes |
|---|---|---|
| `_id` | ObjectId | PK |
| `name` | String | required |
| `email` | String | required, stored lowercase, **unique** |
| `phone` | String | optional |
| `passwordHash` | String | bcrypt; never returned by any query projection |
| `role` | String | `"user"` \| `"admin"` |
| `createdAt`, `updatedAt` | Date | |

```json
{ "_id": ObjectId("6750a1…f21"), "name": "Rahim Uddin", "email": "rahim@example.com",
  "phone": "01712345678", "passwordHash": "$2b$10$…", "role": "user",
  "createdAt": ISODate("2026-12-05T08:00:00Z"), "updatedAt": ISODate("2026-12-05T08:00:00Z") }
```

### 3.2 `stations`

| Field | Type | Notes |
|---|---|---|
| `code` | String | uppercase, **unique** — the public/business key used in refs |
| `name` | String | e.g. `"Dhaka"` |
| `city` | String | |
| `active` | Boolean | soft-disable instead of delete |

```json
{ "_id": ObjectId("6750b2…c09"), "code": "DHK", "name": "Dhaka", "city": "Dhaka", "active": true }
```

### 3.3 `trains` *(physical rolling stock)*

| Field | Type | Notes |
|---|---|---|
| `number` | String | **unique** — public train number (e.g. `"1002"`) |
| `name` | String | fictional/simulated, e.g. `"Meghna Runner"` |
| `type` | String | `"Express"` \| `"Intercity"` \| `"Special"` |
| `active` | Boolean | deactivate-not-delete (per `AGENTS.md`) |

*Deliberate simplification:* one document per train identity with its fixed coach layout. Multiple physical trainsets alternating on one train number is postponed.

```json
{ "_id": ObjectId("6750c3…d55"), "number": "1002", "name": "Meghna Runner", "type": "Express", "active": true }
```

### 3.4 `coaches`

| Field | Type | Notes |
|---|---|---|
| `trainId` | ObjectId | ref → `trains`; part of **unique** (`trainId`, `coachCode`) |
| `coachCode` | String | `"A"`, `"B"`, … unique per train |
| `classCode` | String | `"AC_SITTING"` \| `"SNIGDHA"` \| `"SHOVAN"` |
| `seatCount` | Int | denormalized count of `seats` (derivable; kept for capacity math) |
| `features` | Object | optional flags, e.g. `{ "ladies": true }` (rules postponed) |
| `sortOrder` | Int | display order |

```json
{ "_id": ObjectId("6750d4…e77"), "trainId": ObjectId("6750c3…d55"), "coachCode": "A",
  "classCode": "SHOVAN", "seatCount": 72, "features": {}, "sortOrder": 1 }
```

### 3.5 `seats`

| Field | Type | Notes |
|---|---|---|
| `coachId` | ObjectId | ref → `coaches`; part of **unique** (`coachId`, `seatNumber`) |
| `seatNumber` | String | `"A1"`, `"A2"`, … unique per coach |
| `position` | String | `"WINDOW"` \| `"AISLE"` \| `"MIDDLE"` (display only) |
| `sortOrder` | Int | |

```json
{ "_id": ObjectId("6750e5…f12"), "coachId": ObjectId("6750d4…e77"), "seatNumber": "A12",
  "position": "WINDOW", "sortOrder": 12 }
```

### 3.6 `routes` *(timetable corridor, direction-specific)*

A route is a one-directional path with **time offsets** from the route's origin departure, so any date can instantiate it as a trip. The return direction is a separate route document.

| Field | Type | Notes |
|---|---|---|
| `code` | String | **unique**, e.g. `"DHK-CTG"` |
| `name` | String | e.g. `"Dhaka – Chattogram Corridor"` |
| `originDepartureTime` | String | `"HH:MM"` local departure of stop 0 |
| `operatingDays` | [Int] | 0 = Sunday … 6 = Saturday (JS `getDay()`) |
| `stops` | [Subdocument] | embedded, ordered by `seq` (0-based) |
| `stops[].seq` | Int | 0-based stop index; also the stop identifier |
| `stops[].stationCode` | String | ref → `stations.code` |
| `stops[].stationName` | String | denormalized at route creation for display |
| `stops[].arrivalOffsetMin` | Int\|null | minutes after route origin departure; `null` for stop 0 |
| `stops[].departureOffsetMin` | Int | minutes after origin departure |
| `stops[].kmFromOrigin` | Int | drives fare = per-km × segment distance |
| `active` | Boolean | |

```json
{ "_id": ObjectId("6750f6…a31"), "code": "DHK-CTG", "name": "Dhaka – Chattogram Corridor",
  "originDepartureTime": "06:30", "operatingDays": [0,1,2,3,4,5,6],
  "stops": [
    { "seq": 0, "stationCode": "DHK", "stationName": "Dhaka",      "arrivalOffsetMin": null, "departureOffsetMin": 0,   "kmFromOrigin": 0 },
    { "seq": 1, "stationCode": "TNG", "stationName": "Tongi",      "arrivalOffsetMin": 22,   "departureOffsetMin": 24,  "kmFromOrigin": 22 },
    { "seq": 2, "stationCode": "AKH", "stationName": "Akhaura",    "arrivalOffsetMin": 255,  "departureOffsetMin": 260, "kmFromOrigin": 190 },
    { "seq": 3, "stationCode": "CTG", "stationName": "Chattogram", "arrivalOffsetMin": 370,  "departureOffsetMin": 370, "kmFromOrigin": 320 }
  ], "active": true }
```

**Segment definition:** segment `i` connects stop `i` and stop `i+1`. A journey boarding at stop `b` and alighting at stop `a` occupies segments `[b … a-1]`. For the route above: segment 0 = Dhaka–Tongi, segment 1 = Tongi–Akhaura, segment 2 = Akhaura–Chattogram. Dhaka→Chattogram occupies `[0,1,2]`; Akhaura→Chattogram occupies `[2]` only.

### 3.7 `trips` *(a scheduled run — the inventory anchor)*

| Field | Type | Notes |
|---|---|---|
| `routeId` | ObjectId | ref → `routes` |
| `trainId` | ObjectId | ref → `trains` — **unique together with** (`routeId`, `serviceDate`) |
| `serviceDate` | String | `"YYYY-MM-DD"` — date the route's origin departure happens |
| `originDepartureAt` | Date | computed = `serviceDate` + `originDepartureTime` (UTC instant) |
| `status` | String | `"SCHEDULED"` \| `"CANCELLED"` \| `"COMPLETED"` |
| `delayMinutes` | Int | default 0 (delay is data, not a status) |
| `stops` | [Subdocument] | **denormalized snapshot** from the route at trip creation: `seq`, `stationCode`, `stationName`, `arrivalAt` (Date), `departureAt` (Date), `kmFromOrigin` |
| `cancelledReason` | String | optional |

```json
{ "_id": ObjectId("675017…b90"), "routeId": ObjectId("6750f6…a31"), "trainId": ObjectId("6750c3…d55"),
  "serviceDate": "2026-12-10", "originDepartureAt": ISODate("2026-12-10T00:30:00Z"),
  "status": "SCHEDULED", "delayMinutes": 0,
  "stops": [
    { "seq": 0, "stationCode": "DHK", "stationName": "Dhaka",      "arrivalAt": null,                "departureAt": ISODate("2026-12-10T00:30:00Z"), "kmFromOrigin": 0 },
    { "seq": 1, "stationCode": "TNG", "stationName": "Tongi",      "arrivalAt": ISODate("2026-12-10T00:52:00Z"), "departureAt": ISODate("2026-12-10T00:54:00Z"), "kmFromOrigin": 22 },
    { "seq": 2, "stationCode": "AKH", "stationName": "Akhaura",    "arrivalAt": ISODate("2026-12-10T04:50:00Z"), "departureAt": ISODate("2026-12-10T04:55:00Z"), "kmFromOrigin": 190 },
    { "seq": 3, "stationCode": "CTG", "stationName": "Chattogram", "arrivalAt": ISODate("2026-12-10T06:40:00Z"), "departureAt": ISODate("2026-12-10T06:40:00Z"), "kmFromOrigin": 320 }
  ] }
```

*Search pattern:* find trips with `serviceDate = D`, `stops.stationCode` containing both codes (multikey index), then verify stop order (`seq`) in the application.

### 3.8 `bookings`

One booking = one trip + one segment + one class + 1–4 passengers (single-class rule, per MVP scope).

| Field | Type | Notes |
|---|---|---|
| `pnr` | String | **unique**, e.g. `"RTB-K7Q2M9"` — public lookup key |
| `tripId` | ObjectId | ref → `trips` |
| `routeId`, `serviceDate`, `classCode` | — | denormalized from trip for cheap filtering/display |
| `boardSeq`, `alightSeq` | Int | stop indexes of the journey |
| `boardStationCode`, `alightStationCode` | String | denormalized for display |
| `journeyFromName`, `journeyToName` | String | denormalized |
| `passengers` | [Subdocument] | **embedded** (see below) |
| `farePerPassenger`, `totalFare` | Int | whole BDT; server-authoritative |
| `currency` | String | `"BDT"` |
| `status` | String | see §7 |
| `userId` | ObjectId\|null | ref → `users`; `null` = guest booking (phone required) |
| `phone` | String | required — guest ownership proof (PNR + phone) |
| `email` | String | optional |
| `paymentId` | ObjectId | ref → `payments` |
| `expiresAt` | Date\|null | set while `PENDING_PAYMENT`; mirrors the seat-hold expiry — the **primary trigger** for hold cleanup (§6) |
| `refundAmount`, `refundPercent` | Int | set on cancellation (audit: 90 / 50 / 0 % tiers) |
| `cancelledAt`, `cancelReason` | Date / String | |

`passengers[]` embedded subdocument: `{ name, age, gender ("M"|"F"|"O"), seatId, coachCode, seatNumber }` — seat assignment is captured **at booking time** so tickets stay stable even if inventory changes.

```json
{ "_id": ObjectId("675028…c44"), "pnr": "RTB-K7Q2M9", "tripId": ObjectId("675017…b90"),
  "routeId": ObjectId("6750f6…a31"), "serviceDate": "2026-12-10", "classCode": "SHOVAN",
  "boardSeq": 0, "alightSeq": 3, "boardStationCode": "DHK", "alightStationCode": "CTG",
  "journeyFromName": "Dhaka", "journeyToName": "Chattogram",
  "passengers": [
    { "name": "Rahim Uddin", "age": 34, "gender": "M", "seatId": ObjectId("6750e5…f12"), "coachCode": "A", "seatNumber": "A12" },
    { "name": "Karima Begum", "age": 30, "gender": "F", "seatId": ObjectId("6750e6…f13"), "coachCode": "A", "seatNumber": "A13" }
  ],
  "farePerPassenger": 545, "totalFare": 1090, "currency": "BDT", "status": "BOOKED",
  "userId": ObjectId("6750a1…f21"), "phone": "01712345678", "email": "rahim@example.com",
  "paymentId": ObjectId("675039…d01"), "expiresAt": null,
  "refundAmount": null, "refundPercent": null, "cancelledAt": null,
  "createdAt": ISODate("2026-12-05T09:12:00Z"), "updatedAt": ISODate("2026-12-05T09:13:10Z") }
```

### 3.9 `payments` *(1:1 with booking)*

| Field | Type | Notes |
|---|---|---|
| `bookingId` | ObjectId | ref → `bookings`, **unique** (one payment record per booking) |
| `userId` | ObjectId\|String\|null | payer copied from the booking at creation; `null` for guest bookings |
| `amount`, `currency` | Int / String | snapshot of what was charged |
| `method` | String | `"bkash_test"` \| `"card_test"` (mock-sandbox) or `"sslcommerz"` (hosted checkout) — no card data is ever stored |
| `status` | String | see §7/§9 |
| `transactionId` | String | `"TEST-…"` from the mock gateway; bank transaction id (`bank_tran_id`) after SSLCommerz validation |
| `providerRef` | String\|null | provider-native reference: mock transaction id or SSLCommerz `tran_id` (the callback match key) |
| `redirectUrl` | String\|null | hosted-checkout session URL while `PENDING` (returned to the client; cleared on settle/fail/timeout) |
| `lastError` | String\|null | latest failure/pending reason surfaced to the UI; `null` when clean |
| `expiresAt` | Date\|null | pending-payment timeout deadline (`PAYMENT_PENDING_TTL_MS`, default 15 min); swept to `FAILED` ("payment timeout") |
| `idempotencyKey` | String\|null | optional client-supplied key; unique when present |
| `attempts` | [Subdocument] | audit: `{ at, method, status, transactionId, error }` |
| `refundAmount`, `refundedAt` | Int / Date | cumulative refunded (0 … amount) |
| `paidAt` | Date\|null | |
| `createdAt`, `updatedAt` | Date | |

```json
{ "_id": ObjectId("675039…d01"), "bookingId": ObjectId("675028…c44"),
  "userId": ObjectId("675030…a12"),
  "amount": 1090, "currency": "BDT", "method": "sslcommerz", "status": "PAID",
  "transactionId": "BANK-482913", "providerRef": "RTBM8X2K1A9F3C2",
  "redirectUrl": null, "lastError": null, "expiresAt": null, "idempotencyKey": null,
  "attempts": [
    { "at": ISODate("2026-12-05T09:12:40Z"), "method": "sslcommerz", "status": "PENDING", "transactionId": null, "error": null },
    { "at": ISODate("2026-12-05T09:13:10Z"), "method": "sslcommerz", "status": "PAID",    "transactionId": "BANK-482913", "error": null }
  ],
  "refundAmount": 0, "refundedAt": null, "paidAt": ISODate("2026-12-05T09:13:10Z") }
```

Mock-sandbox payments use `method: "bkash_test" | "card_test"`, `transactionId: "TEST-…"` and `providerRef` equal to the mock transaction id; their `attempts` trail mirrors simulated failures (`error: "simulated decline"`). Hosted SSLCommerz payments store only the `tran_id` (`providerRef`), the validator-confirmed bank transaction id and the redirect URL while pending — never card numbers, CVV, card holder data or raw callback payloads.

### 3.10 `seat_reservations` *(the core inventory entity)*

One document = one passenger's seat claim on one trip for one **segment range**.

| Field | Type | Notes |
|---|---|---|
| `tripId` | ObjectId | ref → `trips` — inventory is **trip-scoped** |
| `seatId` | ObjectId | ref → `seats` |
| `coachId`, `coachCode`, `seatNumber` | — | denormalized for display/queries |
| `bookingId` | ObjectId | ref → `bookings` |
| `passengerIndex` | Int | index into `booking.passengers` (**unique together with** `bookingId`) |
| `segments` | [Int] | **immutable** — the stop-segment indexes occupied, `[b … a-1]` |
| `boardSeq`, `alightSeq` | Int | immutable — original journey endpoints |
| `boardStationCode`, `alightStationCode` | String | denormalized display |
| `status` | String | `"HELD"` \| `"CONFIRMED"` \| `"EXPIRED"` \| `"RELEASED"` |
| `active` | Boolean | **index-participation flag**: `true` while `HELD`/`CONFIRMED`, flipped to `false` on terminal states; may only go true → false, never back |
| `expiresAt` | Date\|null | set for `HELD` (hold deadline); `null` once confirmed |
| `createdAt`, `updatedAt` | Date | |

```json
{ "_id": ObjectId("67504a…e55"), "tripId": ObjectId("675017…b90"), "seatId": ObjectId("6750e5…f12"),
  "coachId": ObjectId("6750d4…e77"), "coachCode": "A", "seatNumber": "A12",
  "bookingId": ObjectId("675028…c44"), "passengerIndex": 0,
  "segments": [0, 1, 2], "boardSeq": 0, "alightSeq": 3,
  "boardStationCode": "DHK", "alightStationCode": "CTG",
  "status": "CONFIRMED", "active": true, "expiresAt": null,
  "createdAt": ISODate("2026-12-05T09:12:05Z"), "updatedAt": ISODate("2026-12-05T09:13:10Z") }
```

---

## 4. Unique constraints and indexes (master table)

| Collection | Index | Options | Purpose |
|---|---|---|---|
| `users` | `{ email: 1 }` | **unique** | one account per email |
| `stations` | `{ code: 1 }` | **unique** | business key integrity |
| `trains` | `{ number: 1 }` | **unique** | business key integrity |
| `coaches` | `{ trainId: 1, coachCode: 1 }` | **unique** | coach codes unique per train |
| `seats` | `{ coachId: 1, seatNumber: 1 }` | **unique** | seat numbers unique per coach |
| `routes` | `{ code: 1 }` | **unique** | business key integrity |
| `routes` | `{ "stops.stationCode": 1 }` | multikey | find corridors serving a station |
| `trips` | `{ routeId: 1, serviceDate: 1, trainId: 1 }` | **unique** | one trip per route+date+train |
| `trips` | `{ serviceDate: 1, "stops.stationCode": 1 }` | multikey | segment search by date + stations |
| `trips` | `{ trainId: 1, serviceDate: 1 }` | | train-conflict / schedule views |
| `bookings` | `{ pnr: 1 }` | **unique** | public lookup key |
| `bookings` | `{ tripId: 1, status: 1 }` | | trip manifests, admin views |
| `bookings` | `{ userId: 1, createdAt: -1 }` | | "my bookings" |
| `bookings` | `{ phone: 1 }` | | guest lookup support |
| `bookings` | `{ status: 1, expiresAt: 1 }` | | pending-booking expiry sweep (§6) |
| `payments` | `{ bookingId: 1 }` | **unique** | enforces 1:1 booking↔payment |
| `seat_reservations` | `{ tripId: 1, seatId: 1, segments: 1 }` | **unique + partial** (`active: true`) | ★ **overlap prevention** (§5) |
| `seat_reservations` | `{ tripId: 1, segments: 1, seatId: 1, status: 1 }` | | availability reads (§4 of concepts below) |
| `seat_reservations` | `{ bookingId: 1, passengerIndex: 1 }` | **unique** | booking ↔ passenger 1:1 integrity |
| `seat_reservations` | `{ status: 1, expiresAt: 1 }` | | hold-expiry sweep (secondary path) |
| `seat_reservations` | `{ createdAt: 1 }` | **TTL**, `expireAfterSeconds: 0`, partial (`status ∈ {EXPIRED, RELEASED}` via `purgeAt`) | optional audit purge — see §6 |

Every `unique` violation surfaces as Mongo error `E11000`, which the API maps to HTTP **409** (per `ARCHITECTURE.md` §6).

---

## 5. How seat availability works across journey segments

**Two scoping rules:**

1. **Trip-specific:** inventory lives under `tripId`, never under `trainId`. The same physical seat on trip A (Dec 10) and trip B (Dec 11) are completely independent documents. Two trips of the same train on the same date (different routes) are also independent.
2. **Segment-aware:** a seat is *usable* for a requested journey `[b, a-1]` if and only if it has **no active reservation whose `segments` array shares any value** with the requested segment set.

**Availability algorithm** (read-only, no transaction needed):

```
requested = [boardSeq … alightSeq-1]
conflicts = active reservations for tripId where segments ∩ requested ≠ ∅   // index-assisted
availableSeats = allSeatsOfTrip − distinct seatIds in conflicts
```

Because the conflict query is driven by the multikey index `{ tripId, segments, seatId, status }`, this is exact — a seat appears in `conflicts` iff it is genuinely occupied somewhere on the requested stretch. Filter the candidate seats by `classCode` (via `coachId → coaches.classCode`) to answer per-class availability.

**Stale `HELD` rows are excluded from `conflicts`** (query-level refinement, not a schema change): a row with `status: "HELD"` and `expiresAt < now` is logically expired even though `active` is still `true` (the index entry only flips on lazy reclamation or a sweep, §6). Availability therefore reads `active: true AND (status ≠ "HELD" OR expiresAt > now)`. Safety is preserved because the unique index still rejects any insert colliding with such a row until it is reclaimed — the read path never grants a seat that the write path would refuse; it only refuses to *advertise* a seat whose hold has lapsed.

**Worked example** (route DHK(0)–TNG(1)–AKH(2)–CTG(3)):

| Reservation on seat A12 | Request | Shares a segment? | Result |
|---|---|---|---|
| `[0,1,2]` Dhaka→Chattogram (confirmed) | Akhaura→Chattogram `[2]` | yes (2) | ❌ taken |
| `[0,1,2]` Dhaka→Chattogram (confirmed) | Dhaka→Tongi `[0]` | yes (0) | ❌ taken |
| `[0]` Dhaka→Tongi (held) | Akhaura→Chattogram `[2]` | no | ✅ **same seat sold again** |
| `[1,2]` Tongi→Chattogram (confirmed) | Dhaka→Tongi `[0]` | no | ✅ **seat reused for the first stretch** |

This is what enables multiple short-hop passengers to share one physical seat on one trip without ever colliding.

---

## 6. Temporary seat reservations and expiration

**Hold lifecycle:**

1. **Create (hold):** `POST /bookings` inserts N `seat_reservations` with `status: "HELD"`, `active: true`, `expiresAt = now + 15 min`, and the booking as `PENDING_PAYMENT` with the **same** `expiresAt`. (15 min < payment window; value lives in app config.)
2. **Confirm:** payment succeeds → in one transaction, booking → `BOOKED`, payment → `PAID`, all N reservations → `CONFIRMED` (stays `active: true`, `expiresAt = null`). The `active` index participation never drops during this transition, so **the seat can never be observably free between hold and confirm**.
3. **Expire** — three complementary mechanisms, in order of authority:
   - **Lazy reclamation (correctness backstop):** if a new reservation insert hits `E11000` against a conflicting document, the service inspects the conflict; if it is a stale `HELD` row (`expiresAt < now`), it flips that row to `EXPIRED`/`active: false` (frees the index entry) and retries the insert. This makes expiry **exact** regardless of scheduler timing.
   - **Booking-level sweep (primary trigger):** an interval job finds `bookings` with `status: "PENDING_PAYMENT"` and `expiresAt < now`, and in one transaction sets booking → `EXPIRED` and all its active reservations → `EXPIRED`/`active: false`. One trigger keeps booking state and seat state consistent.
   - **Reservation-level sweep (secondary):** `updateMany({ status: "HELD", expiresAt: { $lt: now } })` as a safety net (idempotent).
4. **Why not a TTL index on `expiresAt`?** MongoDB's TTL monitor runs roughly every 60 seconds **and deletes the whole document**. We need a *status transition* (audit must survive), not deletion, and we cannot tolerate up to a minute of uncertainty in seat freeing. TTL is therefore used only where deletion is genuinely desired: an optional `purgeAt` on terminal (`EXPIRED`/`RELEASED`) reservation documents for long-term audit retention (e.g. 90 days). **Correctness never depends on TTL timing.**

---

## 7. Preventing overlapping seat reservations

**Requirement:** for a given `tripId + seatId`, no two *active* reservations may have intersecting `segments` sets.

**Mechanism — the database enforces it, not the application:**

```
createIndex(
  { tripId: 1, seatId: 1, segments: 1 },
  { unique: true, partialFilterExpression: { active: true } }
)
```

Two facts combine to make this an overlap lock:

1. **Multikey uniqueness:** a unique index over an *array* field enforces uniqueness **across documents** for every indexed element. Two active reservations for the same trip+seat with `segments: [0,1,2]` and `segments: [1,2]` both index the value `1` → the second insert/update fails with `E11000`. Non-overlapping ranges like `[0]` and `[1,2]` index disjoint values → both succeed. *The index is the serialization point.*
2. **Partial filter (`active: true`):** terminal rows (`EXPIRED`, `RELEASED`) drop out of the index entirely, instantly freeing the seat. Confirmation (`HELD → CONFIRMED`) keeps `active: true`, so there is **no window** where a seat looks free.

**Supporting rules that keep the guarantee sound:**

- `tripId`, `seatId`, `segments`, `boardSeq`, `alightSeq` are **immutable** after insert; only `status`/`active`/`expiresAt` ever change, and `active` may only go `true → false`.
- Multi-passenger bookings insert all N reservation documents inside a **transaction** — a partial-index conflict aborts the *entire* booking (no half-booked groups).
- Application maps `E11000` → HTTP 409 "seats taken" (with the lazy-reclaim retry described in §6).

**Design alternatives considered (rejected for this scale):**

| Alternative | Why rejected |
|---|---|
| Read-then-insert ("query for conflicts, then insert") without a unique index | Classic race — two concurrent reads both see no conflict; phantom inserts both succeed |
| Multi-doc transaction doing read-check-insert only | Snapshot isolation does not conflict two inserts of *different* documents — phantoms still slip through without a unique index |
| Single "occupancy" document per (trip, coach) holding all seat ranges, updated with one atomic conditional `$expr` overlap filter | Viable and lock-free, but pushes overlap logic into complex `$expr` queries, grows toward the 16 MB document limit on busy trips, and loses per-reservation audit documents. Kept in reserve as a fallback if read volume ever demands it |

---

## 8. Transaction requirements

Atlas runs as a **replica set**, so multi-document transactions are available. The design still pushes as much as possible into single-document/index-enforced operations.

| Operation | Documents touched | Transaction? | Reasoning |
|---|---|---|---|
| Search / availability | reads only | **No** | read-only; momentary staleness is acceptable (worst case → 409 on insert, handled by retry) |
| Admin CRUD (stations, trains, routes) | 1 doc | **No** | single-document writes are already atomic |
| Create booking (hold) | booking + N reservations | **Yes** | all-or-nothing across passengers; a partial-index conflict must abort the whole group |
| Confirm payment | booking + payment + N reservation status flips | **Yes** | invariants in §9 — booking, payment, and seats must flip together |
| Cancel / refund | booking + payment + N reservations (`active: false`) | **Yes** | release seats + record refund + status change as one unit |
| Hold-expiry sweep | 1 booking + N reservations | **Yes** | keeps booking state and seat state consistent |
| Cancel a whole trip (admin) | trip + affected bookings + reservations | **Yes, chunked** | mass update; chunk to keep transactions short |

**Operational rules:**

- **Replica set required.** A standalone `mongod` (a common local default) throws *"Transaction numbers are only allowed on a replica set member or mongos."* Use Atlas (already the choice) or run local single-node replica set (`mongod --replSet rs0` + `rs.initiate()`).
- Use the driver's retrying wrapper (`withTransaction` semantics) to absorb `TransientTransactionError`.
- Keep transactions **short**: no external HTTP (mock charges, SSLCommerz session init and validator API calls all happen *before* the confirmation transaction), write documents in a stable order, and never hold a transaction across user interaction.
- Single-document writes (status flips on one booking or one payment) remain transaction-free by default; transactions are reserved for **cross-document invariants**.

---

## 9. Status values and state machines

### `bookings.status`

| Value | Meaning | Seat reservations |
|---|---|---|
| `PENDING_PAYMENT` | created, seats held, awaiting payment | active `HELD` |
| `BOOKED` | paid and confirmed | active `CONFIRMED` |
| `EXPIRED` | hold deadline passed unpaid | `EXPIRED` (`active: false`) |
| `CANCELLED` | cancelled with **0 %** refund (≤ 12 h before departure, or pre-payment) | `RELEASED` |
| `REFUNDED` | cancelled with refund (90 % > 48 h, 50 % > 12 h) | `RELEASED` |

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

### `payments.status`

`PENDING` → `PAID` | `FAILED` (the attempts array records each try; a hosted-session timeout also marks the attempt `FAILED` with `"payment timeout"`) → `REFUNDED` (full) or `PARTIALLY_REFUNDED` (90/50 % tiers). `FAILED` can return to `PENDING` on a retry attempt. Under SSLCommerz only validator-API-confirmed results (`VALID`/`VALIDATED` with matching `tran_id`, amount and currency) may set `PAID`; fail/cancel callbacks and validation mismatches mark the pending attempt `FAILED` while the booking stays `PENDING_PAYMENT` and its holds stay `HELD`. Settled payments are never rewritten (duplicate/late callbacks are no-ops).

### `seat_reservations.status`

| Value | `active` | Meaning |
|---|---|---|
| `HELD` | true | temporary claim with `expiresAt` |
| `CONFIRMED` | true | paid; `expiresAt` cleared |
| `EXPIRED` | false | hold lapsed; seat freed |
| `RELEASED` | false | booking cancelled/refunded; seat freed |

### `trips.status`

`SCHEDULED` → `CANCELLED` (admin; forces release of all active reservations) → `COMPLETED` (after arrival). Delay is expressed as `delayMinutes`, not a status.

### Cross-collection invariants

1. `booking.status = BOOKED` ⟺ its `payment.status = PAID` ⟹ **all** its reservations are `CONFIRMED` + `active`.
2. Every non-terminal booking has exactly one active reservation per passenger (`bookingId + passengerIndex` unique).
3. Active reservations sharing a `tripId + seatId` are **segment-disjoint** (guaranteed by the partial unique index).
4. `seat_reservations.active` is monotonic: `true → false` only; key fields are immutable.
5. Terminal bookings (`EXPIRED`, `CANCELLED`, `REFUNDED`) have **zero** active reservations.

---

## 10. Scale and postponed considerations

- **Sizing:** a trip has ~6–12 coaches / ~300–500 seats; reservations per trip are bounded by seats × few hops — all well under document limits; per-reservation documents scale linearly with no 16 MB risk.
- **Postponed (per `AGENTS.md`):** seat-map selection UI, ladies/quotas, waitlist, geospatial station queries, coach formation swaps per trip, multi-trainset per train number, direct bKash/Nagad integrations, live payment credentials, refunds to original payment method, Bangla field localization.
- **No database-level cascades in MongoDB:** deletions are application-enforced (station/train delete blocked while referenced — consistent with the admin rules in `ARCHITECTURE.md` §2); terminal bookings are purged together with their reservations in one transaction.
