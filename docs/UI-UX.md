# UI/UX Specification — RailSathi (Railway Ticket Booking System, Bangladesh)

> **Status:** design specification · **Companions:** `docs/ARCHITECTURE.md` (system design), `docs/DATABASE.md` (data model), `AGENTS.md` (binding product constraints).
> **Stack context:** Next.js + Tailwind CSS + DaisyUI, JavaScript/JSX only. This document describes **what to build and how it behaves** — no code.
> **Product name:** **RailSathi** (already referenced in `client/src/app/globals.css` and `client/src/lib/api.js`).
> **Data honesty rule:** all timetables, fares, and seat inventory are **simulated**. Payment is either the in-process **mock sandbox** (fake test methods, no network) or **SSLCommerz hosted checkout** (sandbox-first; card/wallet details are entered only on SSLCommerz's own page and never touch this app). Every public page carries the "not affiliated with Bangladesh Railway" disclaimer (§4.1, footer).

---

## 0. Scope and grounding rules

1. **MVP scope only** (per `AGENTS.md`): search → availability → booking with passenger details → auto seat assignment → PNR → payment (mock sandbox test methods or SSLCommerz hosted checkout, sandbox-first) → e-ticket → cancel with tiered refund → lookup by PNR + phone → auth → admin CRUD. Nothing beyond it without asking first.
2. **Seat selection is NOT a clickable seat map.** The page called *Seat selection* in this spec is a **class + passenger-count selection page with a read-only availability view**; actual seats are **assigned automatically by the server at booking time**. Interactive seat-map picking is explicitly postponed (§11). Every UI hint must say so in plain words: *"Seats are assigned automatically — you cannot pick specific seats."*
3. **Server is authoritative.** The UI never computes final fares, availability, cutoff eligibility, or refunds. The UI *estimates* (e.g. refund preview) only when clearly labelled "estimate".
4. **Two audiences, two shells:** a public passenger app and a role-guarded admin area (`role === "admin"`), each with its own navigation chrome.
5. **Guest booking is first-class:** booking without an account is allowed; **phone is required** and becomes the ownership proof together with the PNR. The UI must surface this before the user types anything.
6. **Booking rules the UI must surface** (server enforces, UI mirrors):

   | Rule | UI treatment |
   |---|---|
   | Date window: today … +30 days | date pickers `min`/`max`; inline error if out of range |
   | Cutoff: 2 h before departure | trains departing < 2 h are non-bookable with an explanatory badge |
   | Max 4 passengers per booking | passenger counter hard-capped at 4 |
   | Hold TTL: 15 minutes | countdown timer on checkout; expiry state when it reaches 0 |
   | Refund tiers: >48 h → 90 %, >12 h → 50 %, ≤12 h → 0 % | cancellation dialog shows the computed tier before confirming |
   | Single class per booking | class chosen once; not mixable |

---

## 1. Design principles

1. **Booking first.** The search form is the visual center of gravity; every page keeps a path back to it.
2. **One decision per step.** The flow is chopped into small pages (train → seats → passengers → payment) so users never face a mega-form.
3. **Trust through transparency.** Payment mode (mock sandbox or hosted SSLCommerz), estimated fares, refund rules, and hold countdowns are shown *before* commitment, never hidden.
4. **Railway-flavored, not railway-costumed.** Timelines, PNR codes, coach chips, and status badges evoke rail travel; decoration never competes with task completion.
5. **Consistent states.** Every data-driven surface implements the same four states: loading, empty, success, error (§7).
6. **Mobile-first.** Most ticket purchases happen on a phone; the desktop layout is the enhancement.
7. **Accessible by default.** WCAG 2.1 AA contrast, visible focus, keyboard operability, status never conveyed by color alone (§10).

---

## 2. Design system

### 2.1 Brand

| Attribute | Value |
|---|---|
| Name | **RailSathi** |
| Tagline (suggested) | "Plan the journey. Book in minutes." |
| Logo mark | Simple geometric rail/infinity glyph in primary green, wordmark in text color; red accent dot |
| Voice | Plain, direct, reassuring. Short labels. No railway jargon without explanation. |
| Disclaimer (footer + e-ticket) | "RailSathi is a portfolio project using simulated train, fare, and seat data. Not affiliated with Bangladesh Railway." |

### 2.2 Color tokens

Already declared in `client/src/app/globals.css` — this spec **ratifies them as the source of truth**.

| Token | Hex | Role |
|---|---|---|
| `primary` | `#006a4e` | Primary actions, links, brand, active nav, focus ring (BD flag green) |
| `secondary` / brand accent | `#f42a41` | Logo accent, highlights, "hot route" tags (BD flag red) — **never** for errors |
| `bg` | `#f5f6f8` | Page background |
| `card` / `base-100` | `#ffffff` | Card and form surfaces |
| `base-300` | `#e5e7eb` | Borders, dividers, table rules |
| `text` | `#1a1d21` | Primary text (≈ 15.8:1 on white) |
| `muted` | `#6b7280` | Secondary text, hints (≈ 5.0:1 on white — AA for normal text) |
| `success` | `#15803d` | Available seats, paid, confirmed |
| `warning` | `#b45309` | Low availability, pending payment, hold expiring |
| `error` | `#b91c1c` | Validation errors, failed payment, destructive actions |
| `info` | `#1d4ed8` | Neutral notices, delayed trips |

**Usage rules**

- One primary button per view (green `primary`). Destructive actions use `error` outline, never filled red, except final confirm.
- Status = **color + text + icon** together (never color alone).
- Small text on white uses the signal tokens (`--color-signal-ok/warn/bad`), already defined for contrast safety.
- Admin reuses the same palette; density differs, identity does not.

### 2.3 Typography

**Family:** system stack only (no external font downloads):
`system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`.
Numeric displays (times, fares, PNR, countdowns) use `font-variant-numeric: tabular-nums` so digits don't jitter.

| Style | Size / line-height | Weight | Use |
|---|---|---|---|
| Display | 36 / 40 (mobile 28 / 32) | 700 | Homepage hero only |
| H1 | 30 / 36 (mobile 24 / 30) | 700 | Page titles |
| H2 | 20 / 26 | 600 | Section titles |
| H3 | 16 / 22 | 600 | Card titles, form groups |
| Body | 16 / 24 | 400 | Default copy |
| Small | 14 / 20 | 400 | Supporting text, table cells |
| Caption | 12 / 16 | 500 | Badges, hints, disclaimers |
| Code/PNR | 14–24 mono-ish tracking | 600 | PNR, train numbers, transaction IDs |

Rules: sentence case for labels and buttons; uppercase only for tiny badges (`PENDING`); max line length ~70 characters for prose.

### 2.4 Spacing, shape, elevation

| Token | Value | Use |
|---|---|---|
| Container | `max-w-6xl` (72rem), 16 px side padding (mobile) → 24 px (≥640) | Page shell |
| Scale | 4 / 8 / 12 / 16 / 24 / 32 / 48 px | Everything |
| Radius | fields 8 px · cards/buttons 12 px · badges pill | `--radius-*` tokens |
| Elevation | cards: 1 px border + `0 1px 2px rgb(16 24 40 / 0.05)`; sticky bars: `0 -4px 12px rgb(16 24 40 / 0.08)` | Panels |
| Grid | 12-col conceptual; practical layouts: 1 col (mobile) → 2–4 col (cards/stats) | Responsive |

### 2.5 Iconography and imagery

- One consistent outline icon set (24 px grid, 1.5–2 px stroke), used at 16/20/24 px.
- Domain icons: train, station pin, clock, calendar, seat/coach, ticket, wallet, user, shield.
- No stock photography. Visual richness comes from **timeline graphics, coach bars, ticket cards, and stat tiles**.
- Empty states use a single icon in a soft tinted circle + copy (never a bare "No data").

### 2.6 Motion

- Duration 150–250 ms, easing `ease-out`; only for state changes (skeleton fade-in, toast slide, drawer).
- Hold countdown pulses subtly at ≤ 2 min (warning color), never flashes.
- `prefers-reduced-motion: reduce` disables all non-essential motion.

---

## 3. Navigation structure

### 3.1 Passenger shell (all public pages)

```
┌──────────────────────────────────────────────────────────────┐
│ 🚄 RailSathi    [Home] [My bookings] [Find a booking (PNR)]  │  ← sticky top bar
│                                      [Sign in ▾ / Avatar ▾]  │     (admin link appears for role=admin)
├──────────────────────────────────────────────────────────────┤
│                                                              │
│                       <main> page content                   │
│                                                              │
├──────────────────────────────────────────────────────────────┤
│ Footer: disclaimer · How it works · Cancellation policy ·    │
│         Find a booking · Sign in · © RailSathi               │
└──────────────────────────────────────────────────────────────┘
```

- **Desktop:** horizontal links; right side = auth area (guest: `Sign in`; logged in: avatar menu → *Profile · My bookings · Admin console* (admin only) · *Sign out*).
- **Mobile (<768 px):** hamburger → full-height drawer with the same links + auth block; backdrop dismiss; focus trapped while open.
- **Booking flow pages** additionally show the stepper (§3.4) directly under the navbar.
- The top bar is `position: sticky`; on the checkout page it stays, but a **sticky bottom action bar** (total + Continue) takes priority on mobile.

### 3.2 Admin shell (`/admin/*`)

```
┌────────────┬─────────────────────────────────────────────────┐
│ RailSathi  │  Page title                    [View site ▾]    │ ← top bar: breadcrumb,
│ [Admin]    │                                                 │    admin badge, avatar
│────────────│─────────────────────────────────────────────────│
│ Dashboard  │                                                 │
│ Bookings   │              <main> page content                │
│ Trains     │                                                 │
│ Stations   │                                                 │
│ Routes     │                                                 │
│ Schedules  │                                                 │
│────────────│                                                 │
│ View site  │                                                 │
│ Sign out   │                                                 │
└────────────┴─────────────────────────────────────────────────┘
```

- **≥1024 px:** fixed 240 px sidebar, always visible, active item marked with primary left-rail + tinted background.
- **<1024 px:** sidebar collapses into a hamburger drawer (same pattern as the passenger drawer).
- Admin nav items are **hidden entirely** for non-admins — cosmetic only; every admin route is re-checked server-side (`requireAdmin`).

### 3.3 Route map

**Passenger**

| URL | Page | Access | Purpose |
|---|---|---|---|
| `/` | Homepage | public | Hero + search widget + discovery |
| `/search` | Train search | public | Full search form, validation, quick picks |
| `/results` | Search results | public | Result list for `?from&to&date&pax` |
| `/book` | Passenger details | public (flow) | Selected trip/class, 1–4 passenger forms + contact; creates the booking hold |
| `/pay` | Checkout / payment | public (flow; PNR + phone gate) | Summary, provider-adaptive payment (mock methods + simulation or SSLCommerz redirect) |
| `/payment/success`, `/payment/fail`, `/payment/cancel` | Payment outcome landing | public (gateway return) | Server-confirmed outcome landing for SSLCommerz callbacks (`?pnr&phone`) — one page per outcome |
| `/payment/result` | Payment result | public (gateway return) | Server-confirmed outcome landing for unknown/pending SSLCommerz outcomes (`?status&pnr&phone`) |
| `/ticket` | E-ticket | PNR + phone or owner | Printable ticket + cancel/refund panel (`?pnr&phone`) |
| `/lookup` | Find a booking | public | PNR + phone form |
| `/dashboard` | Passenger dashboard | auth | Upcoming bookings, history, pending-payment recovery, profile |
| `/account` | — | auth | Redirects to `/dashboard` |
| `/login`, `/register` | Auth | public | Email + password |

**Admin** (all require `role === "admin"`; guard redirects to `/login` with `next` param)

| URL | Page |
|---|---|
| `/admin` | Dashboard |
| `/admin/bookings` | Booking management |
| `/admin/trains` | Train management |
| `/admin/stations` | Station management |
| `/admin/routes` | Route management |
| `/admin/schedules` | Schedule (trip) management |
| `/admin/users` | User management |

**Flow-state guard:** `/booking/*` pages read their state from session-scoped storage. A missing/stale state (refresh, deep link, back-button after expiry) redirects to `/results` with a toast: *"Your search session expired — please search again."* Never render a half-empty booking page.

### 3.4 Booking stepper

Shown on `/booking/*` and on train-details when a journey is selected.

```
1 Search ── 2 Train & class ── 3 Seats ── 4 Passengers ── 5 Payment ── ✓ Ticket
   ✓               ✓              ✓            ● current          ○ upcoming
```

- Horizontal on ≥640 px; compact `Step 3 of 5 · Seats` label with a thin progress bar below 640 px.
- Completed steps are clickable **only backwards** (data still valid); forward navigation requires valid state.
- Stepper is a progress indicator, not a substitute for the browser Back button — both must work.

### 3.5 Auth and guard behavior

| Situation | Behavior |
|---|---|
| Guest on `/pay` | Allowed; guest enters the booking phone (or arrives with `?pnr=…&phone=…` from `/book`), and the same phone is sent with the booking read and the pay POST — PNR + matching phone is the payment ownership proof |
| Logged-in user | Passenger form prefills name/phone/email from profile |
| Token missing/expired (401) | Clear session, redirect to `/login?next=<original>`, toast "Please sign in again" |
| Non-admin hits `/admin/*` | Redirect to `/` with toast "Admin access required" |
| Admin logged in | Avatar menu shows **Admin console** link |
| Sign out | Clear local session, redirect to `/`, toast "Signed out" |

---

## 4. Passenger page specifications

> Each page lists: **Purpose · Entry/exit · Sections (top→bottom) · Key components · States · Responsive · Rules/notes.**

### 4.1 Homepage — `/`

**Purpose:** first impression + fastest path into search.
**Entry:** direct, footer logo, post-login redirect.
**Exit:** search → `/results`; route cards → `/results` pre-filled; policy links → anchored sections.

**Sections**

1. **Hero** — headline, one-line subcopy, the **search widget** (see below), small print: *"Simulated data — no real bookings on Bangladesh Railway."*
2. **Search widget** — fields: `From` · `To` · `Date` · `Passengers (1–4)` · **Search trains** button. Swap-swap icon button between From/To (rotates 180° on click, swaps values). Desktop: single row of 4 + button; mobile: stacked with swap on the From/To pair.
3. **Popular routes** — 3–4 cards (e.g. *Dhaka → Chattogram*, *Dhaka → Sylhet*, *Dhaka → Rajshahi*) showing: route name, first departure time, "Fare from ৳450", **Search** link. Cards prefill the widget.
4. **How it works** — 4 steps with icons: *Search trains → Choose class → Pay (mock or SSLCommerz sandbox) → Travel with your e-ticket*.
5. **Why RailSathi** — 3 feature tiles: *Instant e-ticket*, *Clear refund rules (90/50/0 %)*, *Find any booking with PNR + phone*.
6. **Policy strip** — three expandable rows: cancellation & refund tiers, booking window & cutoff, guest booking explained.
7. **Footer** — disclaimer, links (§3.1).

**Key components:** SearchWidget, RouteCard, StepCard, Accordion, Footer.

**States**

| State | Treatment |
|---|---|
| Loading | Station combobox shows inline spinner in field; popular-route skeletons (3 grey cards) |
| Empty | Popular routes missing → section hidden entirely (never an empty box) |
| Error | Widget-level alert "Could not load stations" + **Retry**; page shell still renders |
| Success | N/A (static) |

**Responsive:** hero type scales 28 → 36 px; widget 1 col → 4 col at 768; popular routes 1 → 2 → 4 col.

---

### 4.2 Train search — `/search`

**Purpose:** dedicated, validation-heavy search entry (same widget, full page treatment).
**Entry:** navbar "Search", homepage CTA, results "Edit search".
**Exit:** valid submit → `/results?...` (replace history so Back returns here without duplicating).

**Sections**

1. **Page header** — H1 "Search trains", one-line help.
2. **Search form card** — `From` / `To` (autocomplete combobox: type ≥1 char, min 2 results, keyboard ↑↓ + Enter, "No station matches" empty item), `Date` (native date input, min today, max +30 days), `Passengers` (counter 1–4), swap button, **Search trains** submit.
   - Validation runs on submit **and** on blur: required fields, same-station pair, past date, >30 days, window edges with explicit messages (e.g. *"Bookings open up to 30 days ahead — choose a date on or before 5 Jan 2027."*).
3. **Quick picks** — "Today" / "Tomorrow" / "This weekend" chips for the date field.
4. **Recent searches** (only if history exists) — chips listing `DHK → CTG · 10 Dec`, click re-runs.
5. **Help panel** — short FAQ: cutoff, max passengers, guest booking.

**Key components:** StationCombobox, DateField, PassengerCounter, Chip, Alert(field errors).

**States:** loading = combobox spinner; empty = "No recent searches" (section hidden); error = inline field alerts + form-level alert on failed station load; success = navigate.

**Responsive:** form card full width; fields stack under 640 px (From/To pair keeps the swap button inline between them).

---

### 4.3 Search results — `/results?from&to&date&pax`

**Purpose:** compare trains and pick one.
**Entry:** any search. **Exit:** card CTA → `/trains/[number]`; "Edit search" → back to form with values intact.

**Sections**

1. **Journey summary bar** — `Dhaka (DHK) → Chattogram (CTG)`, `Thu, 10 Dec 2026 · 2 passengers`, **Edit search** button. Sticky on scroll (desktop), static on mobile.
2. **Sort & filter bar** — sort: *Earliest departure · Lowest fare · Shortest duration*; filter: *Class* (AC Sitting / Snigdha / Shovan), *Train type* (Express / Intercity / Special), *Departure window* (morning/afternoon/evening). Filters collapse into a bottom-sheet "Filters (2)" on mobile.
3. **Results list** — one card per train:

   ```
   ┌───────────────────────────────────────────────────────────────┐
   │ 1002 · Meghna Runner            [Express]      Runs daily ●  │
   │ 06:30 Dhaka (DHK) ────── 6h 10m ────── 12:40 Chattogram (CTG)│
   │       10 Dec                3 halts           10 Dec (+0)    │
   │ ┌─────────────┐ ┌─────────────┐ ┌─────────────┐             │
   │ │ AC Sitting  │ │ Snigdha     │ │ Shovan      │   [Select]  │
   │ │ ৳1,250      │ │ ৳780        │ │ ৳450        │             │
   │ │ 24 seats ●  │ │ 8 left ●    │ │ Full ○      │             │
   │ └─────────────┘ └─────────────┘ └─────────────┘             │
   └───────────────────────────────────────────────────────────────┘
   ```

   - Class chips are individually selectable (sets the class carried forward) **or** the card-level **Select** goes to details with class unset.
   - Availability chip semantics: `≥10 seats` success · `1–9 → "N left"` warning · `0 → "Full"` neutral · data older than a few seconds is never labelled exact ("availability updates as you book").
   - Departing within the 2-hour cutoff → card gets a non-bookable overlay: *"Departing in 1h 20m — bookings closed"*.
4. **Sticky mobile CTA** — none needed (each card has its own button).

**Key components:** ResultCard, ClassChip, AvailabilityIndicator, SortSelect, FilterSheet, JourneySummaryBar.

**States**

| State | Treatment |
|---|---|
| Loading | 3 skeleton result cards (shimmer), summary bar already rendered from URL params |
| Empty (no trains) | Centered empty state: icon + *"No trains on this route for 10 Dec"* + 3 suggestions: **Try next day**, **Swap direction**, **Clear filters** + **Search again** button |
| Empty (filtered out) | *"No trains match your filters"* + **Clear filters** (keeps the search) |
| Error | Inline alert above list: *"We couldn't fetch results"* + **Retry**; retains last results if any |
| Partial data | If availability fails but the list loads: list renders, chips show `—` + "Availability unavailable" tooltip + retry chip |

**Responsive:** cards stay single-column (they're wide by nature); timeline compresses (hide "halts" under 480); class chips become a horizontal scroll row on mobile; sort/filter → sticky compact bar.

---

### 4.4 Train details — `/trains/[number]?from&to&date&pax[&class]`

**Purpose:** full transparency before commitment; choose the class.
**Entry:** results card. **Exit:** class **Continue** → `/booking/seats`.

**Sections**

1. **Header** — train number + name, type badge, operating-days row (S M T W T F S with inactive days dimmed), "Runs today ✓ / Does not run today ✗".
2. **Journey timeline** — vertical rail with station nodes for the **selected segment** (board/alight emphasized, intermediate stops shown but muted):

   ```
   ● 06:30  Dhaka (DHK)          ← board
   ○ 06:54  Tongi (TNG)
   ○ 10:50  Akhaura (AKH)
   ● 12:40  Chattogram (CTG)     ← alight
   ```

   Each row: time, station name + code, day offset (`+1` when past midnight), delay chip if `delayMinutes > 0` (info color, *"Running 25 min late"*), km from origin (desktop only).
3. **Class comparison table** — columns: *Class · Coaches · Fare per passenger · Availability · Action*. Rows selectable; selected row tinted. Fare marked "per passenger, server-confirmed at checkout".
4. **Journey facts strip** — duration · halts · distance (if available) · total for N passengers (estimate label).
5. **Cancellation policy panel** — the three tiers as a mini table with icons: >48 h → 90 % · >12 h → 50 % · ≤12 h → 0 %. Copy: *"Refund is calculated from the scheduled departure time."*
6. **Booking rules panel** — cutoff 2 h, max 4 passengers, 30-day window, 15-minute payment hold.
7. **Sticky action bar** — selected class + fare total (estimate) + **Continue to seats**. On mobile it's fixed to the bottom with safe-area padding.

**Key components:** JourneyTimeline, ClassTable, PolicyPanel, StickyActionBar, Badge.

**States:** loading = header + timeline skeletons; empty = *"This train doesn't run on that date"* + **See other dates**; error = alert + Retry; disabled = *"Bookings closed — departs in 45 min"* (Continue disabled with explanation, not just greyed).

**Responsive:** timeline stays vertical at all widths; class table → stacked class cards under 768; sticky bar always present.

---

### 4.5 Seat selection — `/booking/seats` *(auto-assigned — no seat map)*

**Purpose:** pick **class** and **passenger count (1–4)**; understand availability. Seats are assigned by the server later.
**Entry:** train details. **Exit:** **Continue** → `/booking/passengers`.

**Sections**

1. **Stepper** (step 3).
2. **Scope notice** — persistent info alert: *"Seats are assigned automatically at booking. You can't choose specific seats — you'll see your assigned seats on the ticket."*
3. **Class selector** — large selectable cards (radio behavior): class name, coach codes (`A, B`), fare/passenger, availability bar, features list (e.g. "AC · Reclining seat"), `WINDOW/AISLE/MIDDLE` note is irrelevant here → omitted.
4. **Passenger count** — counter 1–4 with `− / +`; helper: *"Up to 4 passengers per booking. All must travel in the same class."*
5. **Read-only availability view** — per selected class: horizontal **coach occupancy bars** (coach letter + filled proportion), legend: *Available · Occupied · Held (in-progress)*. Label above: *"Live-ish snapshot — seats are confirmed only after payment."* Tapping a coach shows a popover with `Coach A · 48 of 72 seats free`.
   - This is a **visualization, not a selector**: no seat cells, no hover-to-pick, cursor default.
6. **Price estimate panel** — fare/passenger × count = estimated total, tagged **Estimate**; note "Final fare confirmed by the server when the booking is created."
7. **Sticky bottom bar** — estimated total + **Continue**.

**Key components:** ClassCard, PassengerCounter, CoachOccupancyBar, Legend, InfoAlert, EstimatePanel.

**States:** loading = card + bar skeletons; empty = *"This class is full for your journey"* with suggestion to pick another class (Continue disabled); error = alert + Retry; conflict link — if availability can't be fetched at all: warn but allow proceeding (server will reject with 409 at creation).

**Responsive:** class cards 1 col mobile / 2–3 col desktop; occupancy bars scroll horizontally if many coaches; counter and CTA in the sticky bar.

---

### 4.6 Passenger information — `/booking/passengers`

**Purpose:** collect 1–4 passenger identities + contact phone.
**Entry:** seat selection. **Exit:** **Continue to payment** → creates the booking hold (server call) → `/pay?pnr=…&phone=…` (phone carried in the URL so guests skip the phone gate).

**Sections**

1. **Stepper** (step 4).
2. **Contact section** (shown first — it gates guest booking)
   - `Phone` (required, always): helper *"We use this with your PNR to find or cancel the booking. No SMS is sent."*
   - `Email` (optional): *"Only shown on your ticket — no emails are sent."*
   - If logged in: prefilled, editable; note "Saved to your account".
   - If guest: info alert *"Booking as guest — remember your PNR and phone number."*
3. **Passenger forms** — one card per passenger, numbered `Passenger 1 of 3`:
   - `Full name` (required, 2–80 chars), `Age` (required, 1–120), `Gender` (radio: Male · Female · Other — matches `M|F|O`).
   - Cards stack; a `Remove` action appears from passenger 2 onward.
   - **Assigned seats are not shown here** (they don't exist yet).
4. **Rules reminder** — max 4 passengers; all in one class; names must match a valid ID for the (simulated) journey — phrased gently: *"Enter names exactly as you'd like them on the ticket."*
5. **Sticky bottom bar** — passenger count + estimated total + **Continue to payment** (submit button doubles as loading state).

**Key components:** PassengerCard, TextField, RadioGroup, GuestNotice, StickyActionBar.

**States**

| State | Treatment |
|---|---|
| Loading | Button spinner + label "Creating your booking…"; fields disabled |
| Empty | Fewer than 1 passenger impossible (min 1 always rendered) |
| Success | Navigate to checkout with PNR in hand |
| Validation error | Inline field errors + jump-to-first-error on submit; form-level alert summarizing "3 fields need attention" |
| 409 seats taken | Form-level error alert: *"Those seats were just taken by another traveler."* + **Choose another train** (→ results) |
| 400 business rule | Server message shown verbatim in the alert (e.g. cutoff passed) + contextual CTA |
| 500 | *"Something went wrong creating your booking. No payment was taken."* + **Try again** (safe to retry — no charge yet) |

**Responsive:** passenger cards stack; fields 1 col; sticky bar with safe-area inset; gender radios wrap.

---

### 4.7 Checkout / payment — `/pay?pnr=…&phone=…`

**Purpose:** review the held booking and pay through the provider advertised by `GET /api/payments/config` — either the in-process **mock sandbox** or **SSLCommerz hosted checkout**.
**Entry:** booking creation redirect or "Complete payment" / "Try payment again" links. **Exit:** mock success → `/payment/success?pnr=…&phone=…` → View / print e-ticket; SSLCommerz → browser leaves for the hosted gateway page and returns to `/payment/{success,fail,cancel}`; failure → stays with retry; expiry → recovery state.

**Sections**

1. **Header** — H1 "Payment" + provider subtitle: mock *"Simulated gateway — no real payment provider is involved."*; SSLCommerz *"Secure hosted checkout by SSLCommerz — you'll be redirected to their payment page."*
2. **Order summary card** — PNR + booking status badge, train name/number/class/date, journey line `from time → to time (+1 day)`, duration, passenger count, and **Total payable** (server-provided; UI only renders). The 15-minute hold and PNR+phone ownership rules apply server-side; the guest phone (from `?phone=` or the phone gate) is sent in the pay request body so guest checkout is authorized by PNR + matching phone.
3. **Payment method** (provider-driven):
   - **Mock sandbox** (`flow: "sync"`): two selectable radio cards — **bKash Test** · **Card Test**, each stating that nothing is charged and no card/wallet details are collected. A dashed "demo" checkbox *"Simulate failed payment"* sends `simulation: "failure"` for the failure path (portfolio affordance).
   - **SSLCommerz** (`flow: "redirect"`): a single **SSLCommerz** method card explaining that card, bKash, Nagad or Rocket is completed on SSLCommerz's secure hosted page. No card fields are rendered in this app; the simulation control is not shown.
4. **Pay button** — primary `Pay ৳1,350` (adds "with SSLCommerz" for hosted), spinner while processing, disabled while paying.
5. **Footer hint** — mock: *"Test mode only — transactions look like TEST-XXXXXX. Nothing is charged and no card or wallet details are stored."*; SSLCommerz sandbox: *"SSLCommerz sandbox mode — use SSLCommerz test payment credentials; no real money moves."*; SSLCommerz live: *"Payments are processed by SSLCommerz. Card details are entered on SSLCommerz's secure page."*
6. **Guard states** — missing PNR → "Payment unavailable"; guest with no/mismatched phone → "Confirm your booking" phone form (re-entered phone is sent with the payment request); not found → "Booking not found"; already `BOOKED` → "Payment already completed" + **View e-ticket**.

**Key components:** OrderSummary, PaymentMethodCard, DemoToggle (mock only), PayButton.

**States**

| State | Treatment |
|---|---|
| Loading | "Loading booking…" placeholder; payment UI waits for `/payments/config` so the correct provider UI renders first |
| Paying (mock) | Button spinner, controls disabled, summary unchanged |
| Success (mock) | Navigate to `/payment/success?pnr=…&phone=…` (server-verified success page) |
| Hosted redirect (SSLCommerz) | `POST /bookings/:pnr/pay` returns `PENDING` + `redirectUrl`; browser assigns to the SSLCommerz hosted page; the return is handled by `/payment/{success,fail,cancel}` |
| Failure (domain outcome) | Inline error alert: `Payment failed: <lastError>. Your booking is still pending payment and your seats remain held — please try again.` — covers simulated decline and gateway init/validation failures; booking stays `PENDING_PAYMENT`, seats held, retry allowed |
| Pending confirmation (validator outage) | Inline alert: *"Payment is still pending confirmation. Wait a moment and check your booking, then try again."* — payment stays `PENDING`, nothing is settled |
| Hold expired | Full replacement state (not an alert): clock icon, *"Your hold expired and the seats were released."* + **Search again** + link to **Find a booking** (in case it later exists) |
| 409 | *"Seats were released — someone else completed a booking."* + **Back to results** |
| 401 | Guest without phone proof → **Confirm your booking** phone gate (no login required); signed-in session expired → clear session + redirect to login with `next`, state preserved so the user resumes here |
| Network error | Alert *"Couldn't reach the server — your booking is still held."* + **Retry** (idempotent) |

**Responsive:** summary first, payment second (single column); sticky bottom = Pay button with total.

#### 4.7.1 Payment outcome landing — `/payment/{success,fail,cancel}?pnr=…&phone=…` (+ `/payment/result?status=…` for unknown outcomes)

**Purpose:** server-confirmed outcome landing for all paid bookings (mock + SSLCommerz) and the return point for SSLCommerz browser callbacks (`success` → `/payment/success`, `fail` → `/payment/fail`, `cancel` → `/payment/cancel`, all `303` from the API; unknown or missing outcomes → `/payment/result?status=…`). The three outcome pages render the shared `PaymentResultClient` pinned to their outcome (the query string alone is never trusted): for a paid outcome it fetches the booking with PNR + phone and renders the success summary only when the server reports `BOOKED` with payment `PAID`.
**Entry:** mock payment success or SSLCommerz callback redirect. **Exit:** e-ticket, retry payment, view booking, or lookup.

| Query `status` | Hero | Body | Actions |
|---|---|---|---|
| `paid` (server-verified `BOOKED` + `PAID`) | ✅ "Payment successful" | Verified by the gateway (SSLCommerz named when used); PNR + booking summary card (train, journey times, date, class, passengers with assigned seats, total paid, payment reference) | **View / print e-ticket** → `/ticket?pnr=…&phone=…` · **Book another trip** → `/` |
| `paid` (unverified / booking not paid) | 🔎 "Payment not verified" | Points to the booking's server-confirmed status; never claims success | **Check booking / pay** · **View booking** |
| `failed` | ⚠️ "Payment not completed" | Payment could not be confirmed; booking still pending, seats held until hold expiry | **Try payment again** → `/pay?pnr=…&phone=…` · **View booking** → `/ticket?…` |
| `cancelled` | 🚫 "Payment cancelled" | Payment cancelled at the gateway; booking still pending, seats held | **Try payment again** · **View booking** |
| `pending` | ⏳ "Payment pending confirmation" | Not verified yet; nothing is confirmed until the gateway validates | **Check booking / pay** · **View booking** |
| unknown / missing | Treated as `failed` | Same as `failed` | Same as `failed` |

While verifying a `paid` result the page shows a "Confirming your payment…" spinner. When the callback carried no `pnr` (invalid/unknown transaction), the page shows the generic failed copy with a **Look up a booking** → `/lookup` action and never reveals a PNR. Footer note: *"Payment results are confirmed server-side — this page only displays the verified outcome."*

---

### 4.8 Booking confirmation — `/booking/[pnr]`

**Purpose:** celebrate + orient; the handoff to the ticket.
**Entry:** successful payment (via `/payment/success` → View e-ticket; also reachable later via My bookings).
**Exit:** e-ticket, my bookings, book another.

**Sections**

1. **Success hero** — green check circle, *"Booking confirmed!"*, **PNR in large tabular type** with copy button, status badge `BOOKED`, transaction ID (`TEST-482913` for mock; bank transaction id for SSLCommerz — muted, caption size).
2. **Journey card** — train, date, `DHK 06:30 → CTG 12:40`, class.
3. **Passengers + seats table** — name · age · gender · `Coach A · Seat A12`.
4. **Payment summary** — amount paid, method, paid-at timestamp (Asia/Dhaka), currency `BDT`.
5. **Next steps** — 3 action tiles: **View e-ticket** (primary), **My bookings**, **Book another journey**.
6. **Reminder strip** — *"Carry a photo ID matching the passenger names. Arrive 30 minutes early."* + refund-policy link.

**Key components:** SuccessHero, PnrDisplay, TicketTable, ActionTiles.

**States:** loading = skeleton ticket; if booking still `PENDING_PAYMENT` (deep link) → hero switches to warning: *"Payment pending"* + **Complete payment** (→ checkout); if `CANCELLED/REFUNDED/EXPIRED` → neutral hero + status explanation + relevant CTA; 404/403 → not-found state (§7.4).

**Responsive:** hero type 24 → 30 px; tables become definition lists (`label: value`) under 640.

---

### 4.9 E-ticket — `/ticket/[pnr]`

**Purpose:** the printable artifact.
**Entry:** confirmation, My bookings, admin booking detail.
**Exit:** print, copy PNR, cancel, back.

**Sections**

1. **Action bar (no-print)** — **Print / Save as PDF**, **Copy PNR**, **Cancel booking** (destructive outline; hidden when not cancellable), **Back**.
2. **Ticket card (print-flat)** — bordered document:
   - Header: RailSathi mark · "E-TICKET" · status badge · PNR (large).
   - Journey block: train + number, date, `06:30 Dhaka → 12:40 Chattogram`, class + coach.
   - Passengers table: `# · Name · Age · Gender · Coach · Seat`.
   - Fare block: fare/passenger, total, payment status `PAID`, transaction ID.
   - Footer: disclaimer, *"Valid with a matching photo ID"*, generated-at timestamp.
   - **No QR code** (verification features are postponed — §11); the PNR in large mono type is the machine-readable stand-in.
3. **Cancellation panel (no-print)** — current refund estimate: *"Cancel now: departure in 62 h → 90 % refund (৳1,215)"* with **Cancel booking** → confirm dialog (§ component ConfirmDialog) restating tier + amount; success toast *"Booking cancelled — ৳1,215 refunded (simulated)"* and status becomes `REFUNDED`.
   - If ≤12 h: dialog uses warning color and states **0 % refund** explicitly before allowing confirm.

**Key components:** TicketCard, ActionBar, RefundEstimate, ConfirmDialog.

**States:** loading = ticket skeleton; error = alert + Retry; cancelled ticket = grey status band + refund record instead of pay block.

**Responsive:** ticket card max-width 800 px centered; tables → stacked rows under 640; action bar becomes a fixed bottom bar on mobile.
**Print:** `@media print` hides all `.no-print` chrome (navbar, footer, action bar), flattens shadows, forces white background, keeps the ticket card at page width (styles already sketched in `globals.css`).

---

### 4.10 My bookings — `/bookings`

**Purpose:** the user's trip ledger + pending-payment recovery.
**Entry:** navbar. **Exit:** detail actions.

**Sections**

1. **Header** — H1 "My bookings", count, **Find another booking** link (guest lookup).
2. **Tabs / filter chips** — `Upcoming` (default) · `Past` · `Cancelled & refunded`; plus a status legend.
3. **Booking cards** (one per booking):
   ```
   RTB-K7Q2M9 · Dhaka → Chattogram          [BOOKED]
   10 Dec 2026 · Meghna Runner (1002) · SHOVAN · 3 passengers
   ৳1,350 paid                        [Ticket] [Cancel]
   ```
   - `PENDING_PAYMENT` cards lead with the countdown and **Complete payment**.
   - `REFUNDED`/`CANCELLED` cards show refund amount + reason, actions limited to **View ticket**.
4. **Guest lookup panel** (always visible at the bottom for logged-out users, collapsed for logged-in) — `PNR` + `Phone` → `/ticket/[pnr]`.
5. **Pagination or "Load more"** beyond 20 items.

**Key components:** BookingCard, StatusBadge, Tabs, LookupForm.

**States:** loading = 3 card skeletons; empty (tab) = *"No upcoming journeys"* + **Search trains** CTA (and per-tab copy); error = alert + Retry; 403 on a booking = card shows "Not accessible with this account" instead of vanishing.

**Responsive:** cards full-width single column; meta rows wrap; actions become full-width buttons under 480.

---

### 4.11 Profile — `/profile`

**Purpose:** show identity + session control.
**Entry:** avatar menu. **Exit:** my bookings, sign out.

**Sections**

1. **Identity card** — avatar initials, name, email, phone, role badge (`Member` / `Admin`), member-since date.
2. **Details list** — read-only fields with a note: *"Contact details are used only for your bookings."*
3. **Session actions** — **Sign out** (primary outline), **Sign out of this device only** is unnecessary at portfolio scale → single **Sign out**.
4. **Shortcuts** — **My bookings**, **Find a booking**, (admins) **Admin console**.
5. **About box** — app version, disclaimer.

> **API gap (flagged):** the current auth surface is `register / login / me` only — there is **no profile-edit or password-change endpoint**. This page is therefore **read-only**. If editing is wanted, it requires a new `PATCH /auth/me` (and a password endpoint) first — see §12.

**States:** loading = avatar + row skeletons; 401 = redirect to login; error = alert + Retry.

**Responsive:** identity card stacks; details become a definition list.

---

### 4.12 Supporting pages

**`/login` and `/register`** — centered card (max 420 px) on `bg`: form (email, password [+ name on register]), submit button with loading state, link to the other page, demo-credentials hint block (seeded users are documented in `README.md`), error alert for 400/401/429 (*"Too many attempts — try again in a minute"*). On success: redirect to `next` or `/`. Guests returning to checkout resume the flow.

**`/lookup` — Find a booking** — two fields (`PNR`, `Phone`) → ticket. Wrong pair → 403 handled as *"PNR and phone don't match"* (do **not** reveal whether the PNR exists). Empty/loading/error per §7. This page is linked from the navbar, footer, My bookings, and all expired-hold states.

---

## 5. Admin page specifications

> Admin pages share: page header (title + subtitle + primary action), filter bar, content surface, and consistent table/CRUD patterns.

### 5.1 Admin dashboard — `/admin`

**Sections**

1. **Header** — "Dashboard", date range chip (Today · 7 days · 30 days).
2. **Stat tiles (4–6)** — `Bookings` (with Δ vs previous period), `Revenue (৳)` (paid only), `Pending payments`, `Cancelled / refunded`, `Active trains`, `Upcoming trips today`. Each tile: label, big number, delta, icon.
3. **Bookings by status** — compact horizontal stacked bar or badge-count row (`BOOKED · PENDING · CANCELLED · REFUNDED · EXPIRED`).
4. **Recent bookings table** — last 10: PNR, route, date, status, fare, time; row → booking detail.
5. **Attention panel** — trips today with `CANCELLED` status, pending payments nearing expiry, trains with no active schedules.
6. **Quick links** — Create train · Add schedule · Manage bookings.

**States:** loading = stat-card + table skeletons; empty (fresh install) = *"No bookings yet"* + **Run seed / go to trains**; error = panel-level alerts + Retry. Metrics degrade gracefully: if an endpoint field is missing, its tile hides rather than showing `NaN`/`undefined`.

**Responsive:** tiles 2-col → 3–6 col; recent-bookings table → stacked cards under 768.

---

### 5.2 Train management — `/admin/trains`

**Sections**

1. **Header** — "Trains" + **Add train** primary action.
2. **Filter bar** — search (number/name), type filter, status filter (`Active / Inactive`).
3. **Table** — columns: Number · Name · Type (badge) · Coaches · Seats · Status · **Actions** (Edit, Deactivate/Activate, ⋯ menu).
4. **Create/Edit drawer (right-side, 480 px)** — fields: `Number` (unique), `Name`, `Type` (select: Express/Intercity/Special), `Active` toggle. Sections for **coaches**: list of coach rows (`code`, `classCode`, `seatCount`, `sortOrder`) with add/remove — this is the fixed coach layout from the data model.
5. **Deactivate vs delete** — row action **Deactivate** is always available; **Delete** is shown only when safe. If future bookings exist: Delete disabled with tooltip *"Trains with future bookings can't be deleted — deactivate instead."* Server 409 → alert with the same guidance.

**States:** loading = table skeleton; empty = *"No trains yet"* + **Add train**; error = alert + Retry; success = toast *"Train 1002 saved"* + row update; duplicate number (409) → field error *"Train number 1002 already exists"*.

**Responsive:** table → horizontal scroll with sticky first column (dense admin data is acceptable to scroll) **or** stacked record cards under 640 — choose cards for ≤2 actions, scroll for more; drawer becomes a full-screen sheet on mobile.

---

### 5.3 Station management — `/admin/stations`

**Sections**

1. **Header** — "Stations" + **Add station**.
2. **Filter bar** — search by code/name/city, status filter.
3. **Table** — Code (mono badge) · Name · City · Status · Routes using it (count, links to routes) · Actions.
4. **Create/Edit drawer** — `Code` (3-letter uppercase, unique), `Name`, `City`, `Active` toggle.
5. **Delete guard** — if the station appears in any route stop: **Delete** disabled with *"In use by 3 routes — deactivate instead."*; server 409 mirrored as an alert.

**States:** as trains. Empty: *"No stations — the seed script usually creates these."*

**Responsive:** identical table pattern to trains.

---

### 5.4 Route management — `/admin/routes`

**Sections**

1. **Header** — "Routes" + **Add route**.
2. **Filter bar** — search code/name, station selector (*"Routes through: [Dhaka]"*), active filter.
3. **Table** — Code · Name · Origin departure · Stops count · Operating days (S M T W T F S dots) · Active · Actions.
4. **Route editor (full page or wide drawer, 720 px)** — the most complex admin form:
   - Basics: `Code` (e.g. `DHK-CTG`), `Name`, `Origin departure time` (`HH:MM`), `Active`.
   - **Operating days** — 7 toggle chips (Sun…Sat), at least one required.
   - **Stops editor** — ordered rows, each: drag-handle (or ↑/↓ buttons) · `seq` (auto) · station combobox · arrival offset (`min`, disabled for stop 0) · departure offset · km from origin. **Add stop** / **Remove** actions.
   - Live **route preview strip**: `Dhaka 06:30 → Tongi 06:54 → Akhaura 10:50 → Chattogram 12:40` recomputed as offsets change.
   - Validation: ≥2 stops · station not repeated · offsets non-decreasing · km strictly increasing · ≥1 operating day · unique code.
5. **Danger zone** — deactivate (preferred) vs delete (blocked while trips exist → 409 guidance).

**States:** loading = table skeleton; save = toast + row update; 409 duplicate code → field error; client validation → inline errors + first-error focus.

**Responsive:** stops editor rows wrap into stacked mini-cards on mobile (station on line 1, offsets on line 2); drag handles replaced by ↑/↓ buttons on touch.

---

### 5.5 Schedule management — `/admin/schedules`

> Maps to **trips** in `docs/DATABASE.md` (a route instantiated on a date). See §12 for the endpoint gap.

**Sections**

1. **Header** — "Schedules" + **Create trip**.
2. **Filter bar** — date range (default: today → +14 days), route, train, status (`SCHEDULED / CANCELLED / COMPLETED`).
3. **Table** — Date · Route · Train (number + name) · Departure (origin time) · Status badge · Delay (`—` or `25 min`, info badge) · Bookings (count) · Actions.
4. **Create trip drawer** — `Route` (combobox) · `Train` (combobox, filtered to compatible) · `Service date` (windowed). Preview shows computed stop times from the route's offsets. Server rejects duplicates (`route+date+train` unique) → field error.
5. **Trip detail (expandable row or drawer)** — full stop snapshot with times, booking counts by status, and **Cancel trip** action.
6. **Cancel trip (destructive)** — confirm dialog: *"Cancel this trip? N bookings will be affected and all held/confirmed seats released."* Requires typed confirmation (`CANCEL`). Success → toast + status flip; failures listed inline per booking if partial.

**States:** loading = table skeleton; empty = *"No trips in this range"* + **Change dates** / **Create trip**; error = alert + Retry; success = toast.

**Responsive:** table → stacked cards; date-range filter collapses into a "Filters" sheet.

---

### 5.6 Booking management — `/admin/bookings`

**Sections**

1. **Header** — "Bookings" + **Export CSV** *(optional nicety — mark as deferred if no endpoint)*.
2. **Filter bar** — search (`PNR`, phone, passenger name), status multi-select, date range, train, route. Chips show active filters with clear-all.
3. **Table** — PNR (mono, link) · Journey (`DHK→CTG`) · Date · Train · Passengers (count + first name) · Phone · Fare · Payment (`PAID/FAILED/PENDING` badge) · Status badge · Created · Actions.
4. **Booking detail (drawer, 560 px)** —
   - Header: PNR, status badge, created/paid timestamps.
   - Journey block + passengers/seats table.
   - Payment block: amount, method, transaction ID, **attempts list** (time, method, status, error text).
   - Refund block (when applicable): amount, percent, refunded-at.
   - **Actions:** *View e-ticket*, *Cancel booking* (admin), *Mark payment* — no manual status hacking: only the real state-machine actions are exposed.
5. **Admin cancel dialog** — same tier logic as the passenger dialog, showing server-computed refund; warns when 0 %.

**States:** loading = table skeleton; empty = *"No bookings match"* + **Clear filters**; error = alert + Retry; 401/403 → redirect with toast; row update → optimistic badge swap + toast (rollback + alert on failure).

**Responsive:** table horizontal-scrolls on tablet, stacked cards on phone; drawer → full-screen sheet.

---

## 6. Reusable components

All components are defined once and shared; variants live in the design system, not per page.

### 6.1 Layout

| Component | Purpose / variants | States | A11y |
|---|---|---|---|
| `AppShell` | Passenger chrome: sticky navbar, main, footer | — | `<header>/<main>/<footer>` landmarks, skip-link |
| `AdminShell` | Sidebar + topbar + main | sidebar open/closed | drawer = dialog, focus trap, Esc |
| `Navbar` | Desktop links / mobile drawer / avatar menu | scrolled, drawer open | `aria-current="page"` |
| `Drawer` | Mobile nav, admin nav, filters, entity editors | open/closed, sizes `sm/md/lg/full` | focus trap, Esc, backdrop click |
| `PageHeader` | H1 + subtitle + right-side actions | — | single `<h1>` per page |
| `Stepper` | 5-step booking progress | current/done/upcoming, clickable | `aria-label="Step 3 of 5"` |
| `StickyActionBar` | Bottom CTA bar (total + action) | safe-area padding | not focusable container; buttons normal |
| `Footer` | Disclaimer + links | — | nav landmark |

### 6.2 Forms

| Component | Purpose / variants | States | A11y |
|---|---|---|---|
| `TextField` | Text/number input; sizes sm/md; leading icon | pristine, focus, filled, error, disabled, read-only | label bound, `aria-describedby` hint+error, `aria-invalid` |
| `PasswordField` | With show/hide toggle | same + caps-lock hint (optional) | toggle has `aria-pressed` |
| `DateField` | Native date; min/max enforced | error for window violations | native semantics |
| `SelectField` / `Combobox` | Station/train pickers with search | loading, results, empty, error | `role="combobox"` pattern, keyboard list nav |
| `PassengerCounter` | 1–4 stepper | min/max disabled buttons | `aria-live` count announcement |
| `RadioGroup` / `ChoiceCard` | Gender, payment method, class pick | selected, disabled | real radio semantics |
| `Toggle` | Active flags in admin | on/off, disabled | switch role |
| `FormSection` | Titled group inside a form | — | `<fieldset>/<legend>` |
| `FormError` | Form-level alert listing problems | — | `role="alert"`, focus moved on submit failure |

### 6.3 Data display

| Component | Purpose / variants | States | A11y |
|---|---|---|---|
| `Card` / `Panel` | Surface; variants `pad/tight/flat` | hover (clickable only) | heading inside |
| `StatTile` | Admin KPI | loading (skeleton), hidden-if-no-data | number is real text |
| `Badge` / `StatusBadge` | Status pills: `BOOKED` success, `PENDING_PAYMENT` warning, `CANCELLED/EXPIRED` neutral, `REFUNDED` info, `FAILED` error — plus `type`, `delay` variants | — | color + text + icon |
| `DataTable` | Sortable, filterable admin table; sticky header | loading, empty, error, partial | `<caption>`, `<th scope>`, sort `aria-sort` |
| `RecordCard` | Mobile replacement for a table row | same | — |
| `JourneyTimeline` | Vertical station rail (details, ticket) | with delays, day offsets | ordered list |
| `ClassChip` | Fare + availability chip | available/low/full/closed | text carries meaning |
| `AvailabilityIndicator` | Dot + label + optional bar | ≥10 / 1–9 / 0 / unknown | — |
| `CoachOccupancyBar` | Read-only occupancy visualization | loading, unknown | `role="img"` + text summary |
| `PnrDisplay` | Large PNR + copy button | copied (toast) | button announces "Copied" |
| `TicketTable` | Passengers × seats | — | real `<table>` |
| `CountdownTimer` | 15-min hold | normal, warning ≤2m, expired (fires event) | `aria-live="off"` (avoid chatter); expired announced once |
| `FareSummary` | Line items + total | estimate vs confirmed flag | `<dl>` |
| `EmptyState` | Icon + title + body + CTA | per-context copy | — |
| `Skeleton` | Shimmer placeholders (card/table/stat/form variants) | — | `aria-busy` on container |

### 6.4 Feedback

| Component | Purpose / variants | States | A11y |
|---|---|---|---|
| `Alert` | Inline banner; variants `info/success/warning/error`; optional action + dismiss | — | `role="alert"` (error/warning), `role="status"` (info) |
| `Toast` | Transient success/error; bottom-right (desktop) / top (mobile) | auto-dismiss 4 s, pause on hover, undo slot | polite live region |
| `Modal` / `ConfirmDialog` | Confirmations; variants `danger` (destructive) | open, loading, error | focus trap, Esc, `aria-modal`, initial focus on safest button |
| `Spinner` / `ButtonLoader` | Inline + in-button loading | — | paired with text |
| `ErrorAlert` | Standard error banner with **Retry** | — | — |
| `NotFound` | 404/403/404-PNR shared page state | — | — |

### 6.5 Domain-specific

| Component | Used on | Notes |
|---|---|---|
| `SearchWidget` | Home, search | Compact/expanded variants; identical field set |
| `ResultCard` | Results | Class chips set pre-selection |
| `ClassCard` | Seat selection, details | Radio behavior, single-select |
| `PassengerCard` | Passenger info | Numbered, removable from #2 |
| `PaymentMethodCard` | Checkout | `TEST` badge for mock methods; single SSLCommerz hosted card otherwise |
| `OrderSummary` | Checkout, confirmation | Server-rendered numbers only |
| `TicketCard` | E-ticket, confirmation | `print-flat` class |
| `RefundEstimate` | Ticket, My bookings, admin detail | Always labelled "estimate" until server confirms |
| `PolicyPanel` | Home, details, checkout | Shared refund/cutoff copy — one source, three placements |
| `BookingCard` | My bookings | Status-driven action set |
| `LookupForm` | My bookings, lookup | PNR + phone pair |
| `DemoToggle` | Checkout (mock only) | Simulated-failure switch (`simulation: "failure"`), dashed "demo" styling; hidden for SSLCommerz |

---

## 7. Global state patterns

### 7.1 Loading

| Context | Pattern |
|---|---|
| Page-level fetch | Render chrome + **skeletons shaped like the real content** (never a bare spinner page) |
| List/table | 3–6 skeleton rows/cards |
| Button submit | Inline spinner + verb label ("Searching…", "Paying…"); button disabled; no layout shift |
| Combobox | Small spinner inside the field |
| Slow (>800 ms) | Keep skeleton; no fake progress bars |
| Rules | Never block the whole page for a secondary panel; skeletons must match final dimensions to avoid CLS |

### 7.2 Empty

Every list has a dedicated empty state: **icon + headline + one-line explanation + primary CTA**.

| Where | Headline | CTA |
|---|---|---|
| Results (no trains) | No trains on this route for {date} | Try next day / Search again |
| Results (filtered) | No trains match your filters | Clear filters |
| My bookings (tab) | No upcoming journeys | Search trains |
| Admin tables | No {entity} yet | Add {entity} |
| Admin filters | No bookings match | Clear filters |
| Recent searches | *(section hidden)* | — |

An empty state is **never** shown while loading, and never without a next action.

### 7.3 Success

| Context | Pattern |
|---|---|
| Booking created / paid | Dedicated confirmation **page** (not just a toast) — the milestone deserves a URL |
| Entity saved (admin) | Toast + inline row highlight |
| Cancellation | Confirm dialog → toast + status badge change + refund amount in the toast |
| Copy PNR | Button flips to ✓ "Copied" for 2 s |
| Form submission | Navigate or toast; never both a full-page redirect *and* a modal |

### 7.4 Error

Three altitudes, used consistently:

1. **Field-level** — inline message under the input (validation), `aria-invalid`.
2. **Form/panel-level** — `Alert` above the form/table (server 4xx, fetch failures) with a contextual action.
3. **Page-level** — centered `ErrorState` for 404 / render crashes (error boundary) with **Go home** / **Retry**.

**HTTP status → UI treatment** (mirrors `ARCHITECTURE.md` §6):

| Status | Treatment |
|---|---|
| 400 | Show server's human message verbatim in an error `Alert`; keep user input |
| 401 | Clear session → `/login?next=…` + toast "Please sign in again" |
| 403 | Page state: "You don't have access to this" (admin guard) or "PNR and phone don't match" (lookup) — **never leak existence** |
| 404 | `NotFound` state ("Booking/train/station not found") |
| 409 | Actionable message + recovery link: seats taken → **Back to results**; duplicate train number → field error; station in use → guidance |
| 429 | "Too many attempts — wait a minute and try again" |
| 500 | "Something went wrong on our side." + **Retry**; never show stack/details |
| Network failure | "Can't reach the server." + **Retry**; reassure when money/holds are involved: *"Your seats are still held."* |

**Rules:** no silent catches; every error surface offers a next step; money-affecting errors always state whether a charge or hold occurred.

### 7.5 Offline / stale data

- Availability and fare chips are labelled snapshots; the **server re-validates at booking creation**, and the UI treats 409 as expected, not exceptional.
- On `navigator.onLine === false`, a slim warning bar appears: *"You're offline — search and booking are disabled."*

---

## 8. Responsive behavior

### 8.1 Breakpoints (Tailwind defaults)

| Token | Width | Typical use |
|---|---|---|
| base | < 640 | Phones: single column, stacked forms, record cards |
| `sm` | ≥ 640 | Large phones: 2-col cards, stepper becomes horizontal |
| `md` | ≥ 768 | Tablets: search widget row, 3-col grids |
| `lg` | ≥ 1024 | Desktop: admin sidebar visible, tables in full |
| `xl` | ≥ 1280 | Wide: multi-column admin dashboards |

### 8.2 Chrome

| Element | Phone | Tablet | Desktop |
|---|---|---|---|
| Navbar links | hamburger drawer | inline | inline |
| Booking stepper | "Step n of 5" + bar | full horizontal | full horizontal |
| Admin sidebar | off-canvas drawer | off-canvas | fixed 240 px |
| Sticky bottom CTA | yes (safe-area padded) | optional | in-flow or sticky bar |
| Filters | bottom sheet | popover | inline bar |

### 8.3 Per-page-type matrix

| Page type | Phone | Desktop |
|---|---|---|
| Search widget | stacked fields, swap inline | one row: From · To · Date · Pax · CTA |
| Result cards | full-width, scrollable class chips | full-width, chips in row |
| Detail timeline | vertical, km hidden | vertical, km + day offsets shown |
| Seat selection | class cards 1-col, bars scroll | class cards 2–3-col |
| Passenger forms | 1 field per row | 2–3 fields per row inside a card |
| Checkout | summary → payment → sticky pay | 2-col: summary left, payment right |
| Ticket/tables | definition lists (`label: value`) | real tables |
| Admin tables | record cards or horizontal scroll (sticky first col) | full tables |
| Entity editors | full-screen sheets | right drawers (480–720 px) |
| E-ticket print | print stylesheet identical across devices | same |

### 8.4 Touch and ergonomics

- Minimum hit target **44 × 44 px**; icon-only buttons get accessible names.
- No hover-only information on touch (coach popovers must also respond to tap; tooltips duplicated as text).
- Forms use correct mobile keyboards (`type="tel"`, `type="email"`, `inputmode="numeric"` for age).
- Respect safe-area insets on sticky bars; avoid horizontal page scroll at 320 px width.

---

## 9. Form design and validation

1. **Labels always visible** above inputs (placeholders are hints, never labels).
2. **Validate on blur and submit**; clear the error as soon as it's fixed.
3. Messages are specific and corrective:
   - ✗ "Invalid date" → ✓ "Choose a date between today and 5 Jan 2027."
   - ✗ "Required" → ✓ "Enter the passenger's full name."
4. **First-error focus** on failed submit; summary `Alert` lists all problems with anchors.
5. Server messages win on conflicts (client validation is advisory only).
6. **Disabled buttons are explained**, not mysteriously grey: helper text states the reason ("Select a class to continue").
7. Passwords: min 6 chars, show/hide, no strength meter (out of scope).
8. Phone: BD-format soft check (`01XXXXXXXXX`) with a gentle hint — server remains authoritative.
9. Never clear a form after a server error; only navigate on confirmed success.

---

## 10. Accessibility checklist (definition of done)

- [ ] One `<h1>` per page; heading levels never skip.
- [ ] Landmarks: skip-link → `header`, `nav`, `main`, `footer`; admin sidebar is a labeled `nav`.
- [ ] All inputs have programmatically associated labels; errors use `aria-describedby` + `aria-invalid`.
- [ ] Focus visible everywhere (3 px primary-tinted ring), never `outline: none` without a replacement.
- [ ] Dialogs/drawers trap focus, close on Esc, restore focus to the trigger.
- [ ] Status is never color-only (badge text + icon).
- [ ] Contrast ≥ 4.5:1 for text, ≥ 3:1 for UI boundaries (palette in §2.2 verified against white).
- [ ] `prefers-reduced-motion` honored.
- [ ] Keyboard: full booking flow completable without a mouse (comboboxes, chips, radio cards all operable).
- [ ] Live regions: toasts polite; countdown announces only at expiry; loading containers `aria-busy`.
- [ ] Images/icons decorative → `aria-hidden`; meaningful → alt text.
- [ ] Print stylesheet verified for the e-ticket (no clipped rows, no dark backgrounds).

---

## 11. Explicitly out of scope (do not design without asking)

Round-trip search · direct bKash/Nagad integrations · live SSLCommerz store credentials/onboarding (hosted checkout in sandbox is in scope) · waitlist/RAC/quotas · **interactive seat-map selection** · Bangla i18n · refunds to original payment method · live tracking · chatbot · SMS/OTP/email notifications · NID verification · QR ticket verification · social login · password reset · profile editing (needs API) · dark theme · multi-currency.

---

## 12. Open items for the team (spec ↔ API alignment)

These are **design-blocking questions**, not code — resolve before implementation:

1. **Schedule/trip endpoints.** `docs/DATABASE.md` models `trips` (with cancellation, delays, snapshots), but `docs/ARCHITECTURE.md` §2 lists no `/admin/trips` routes. §5.5 assumes: `GET/POST/PATCH /admin/trips`, `POST /admin/trips/:id/cancel`.
2. **Route CRUD endpoints.** Routes are a first-class collection in the data model; the module table only exposes stations and trains. §5.4 assumes `GET/POST/PATCH/DELETE /admin/routes`.
3. **Profile editing.** No update endpoint exists → Profile is read-only (§4.11). Decide: add `PATCH /auth/me` or accept read-only for MVP.
4. **Admin stats shape.** Dashboard tiles (§5.1) depend on `GET /admin/stats` fields; confirm the payload so tiles map 1:1 (and hide cleanly when absent).
5. **Availability granularity.** Confirm the search response provides **per-class seat counts** (needed by `AvailabilityIndicator`) — if it only returns a boolean, chips simplify to Available/Full.
6. **CSV export** for admin bookings (§5.6) — confirm whether it's wanted; it needs an endpoint or client-side generation.
7. **Coaches in train editor.** The train drawer edits a fixed coach layout (`coaches` collection) — confirm the trains API accepts nested coaches or needs a separate endpoint.
