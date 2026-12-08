# railway-client — RailSathi web frontend

Next.js + React frontend for the **Railway Ticket Booking System (Bangladesh)** — a portfolio
project with simulated railway data. JavaScript/JSX only, no TypeScript.

> Design: [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) · Constraints: [`../AGENTS.md`](../AGENTS.md) · UI spec: [`../docs/UI-UX.md`](../docs/UI-UX.md)

## Stack

- **Next.js** (App Router) + **React 19**
- **Tailwind CSS 4** + **DaisyUI 5**
- ESLint (`eslint-config-next`)

## Setup

```bash
npm install
cp .env.local.example .env.local   # then adjust if the API is not on :4000
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload → <http://localhost:3000> |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |

## Environment

| Variable | Purpose | Default |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | Base URL of the Express API | `http://localhost:4000/api` |

## Structure

```
src/
├── app/           # App Router pages (route folders, JSX only)
├── components/    # shared UI components
└── lib/           # API client wrapper, formatting helpers
```

**This app is presentation only.** All business logic — fares, availability, auth, bookings,
refunds — lives in the Express API (`../railway-server`).
Client-side validation is advisory; the server is always authoritative. Pages that call domain
endpoints need the API's business modules and seed data to be in place first.
