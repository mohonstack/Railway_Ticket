/**
 * Bangladesh date/time helpers — fixed UTC+6, no DST (assumption A-004,
 * docs/PRD.md). Shared by the `search` and `bookings` modules so
 * journey-window checks and ticket display agree everywhere.
 */

/** Bangladesh has no DST — fixed UTC+6. */
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export const DAY_MS = 86_400_000;

/** Booking/search horizon: today … today + 30 Dhaka days (BR-002). */
export const MAX_ADVANCE_DAYS = 30;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const pad2 = (n) => String(n).padStart(2, '0');

/** Dhaka calendar date (YYYY-MM-DD) for an instant. */
export function dhakaDate(ms) {
  return new Date(ms + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Dhaka wall clock (HH:MM) for an instant. */
export function dhakaHhMm(date) {
  const d = new Date(date.getTime() + DHAKA_OFFSET_MS);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** Dhaka calendar-day number — powers the "arrives next day" flag. */
export function dhakaDayIndex(date) {
  return Math.floor((date.getTime() + DHAKA_OFFSET_MS) / DAY_MS);
}

/** Rejects impossible dates like 2026-02-30 (regex alone lets them through). */
export function isRealCalendarDate(str) {
  const [y, m, d] = str.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
