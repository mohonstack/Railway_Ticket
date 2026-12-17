# Domain modules

Business modules described in `docs/ARCHITECTURE.md` §2:

```
modules/<name>/
  routes.js    transport + input checks
  service.js   business rules
  model.js     Mongoose persistence
```

Status:

- **`search`** — implemented: `GET /api/search?from&to&date` (public,
  read-only). No model of its own; composes the read models below.
- **`stations`** — implemented: public `GET /api/stations`.
- **`auth`** — implemented: `POST /auth/register`, `POST /auth/login`,
  `GET /auth/me`, plus the admin-only user list/update mounted at
  `/admin/users`. JWT middleware (`optionalAuth`/`requireAuth`/
  `requireAdmin`) lives in `src/middleware/auth.js`.
- **`admin`** — implemented: dashboard stats and the booking list
  (`/admin/stats`, `/admin/bookings`), router-gated by `requireAdmin`.
- **`payments`** — implemented: `POST /bookings/:pnr/pay`,
  `GET /bookings/:pnr/payment`, `POST /payments/webhook` — sandbox mock
  provider, server-side verification, HMAC over the raw body.
- **`bookings`** — implemented: `POST /bookings` (server-side fare, fresh
  `RTB-` PNR, booking + N seat holds in ONE transaction with a bounded
  retry on seat races), `GET /bookings/:pnr` (e-ticket; PNR + phone or
  token), `POST /bookings/:pnr/cancel` (tiered refund 90/50/0 with a
  guarded status flip + seat release in one transaction),
  `GET /me/bookings` (history by account or `?phone=`), and the
  lapsed-booking sweep. Owns the `bookings` collection — only this
  service changes a booking's status.
- **`inventory`** — domain service with no HTTP surface (ARCHITECTURE §2):
  segment-aware availability, HELD → CONFIRMED/EXPIRED/RELEASED
  reservations, partial-unique-index serialization; composed by `bookings`
  (and `payments`) through an optional external session.
- **`trains`, `routes`, `trips`, `coaches`** — Mongoose models only (the
  read side for `search`, with the indexes from `docs/DATABASE.md` §4).

Each implemented router is registered in `src/routes/index.js` — one line
each.
