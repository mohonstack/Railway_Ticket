// Search-form helpers shared by the homepage and the dedicated /search page.
//
// The server is authoritative for search validation (railway-server
// `search/service.js`); the checks here are the *advisory* mirror so the user
// sees a specific message before a round trip. The date window is computed on
// the Dhaka calendar (UTC+6, fixed — docs/PRD.md A-004) so it agrees with the
// server even when the browser sits in another time zone.

import { dayString } from "./format";

export const MIN_PASSENGERS = 1;
export const MAX_PASSENGERS = 4;
export const MAX_ADVANCE_DAYS = 30;

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** Dhaka calendar date (YYYY-MM-DD) for an instant. */
function dhakaDate(ms) {
  return new Date(ms + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Dhaka "today" (+ optional day offset) as YYYY-MM-DD. */
export function dhakaDayString(offsetDays = 0) {
  return dhakaDate(Date.now() + offsetDays * DAY_MS);
}

/** Inclusive booking window: today … today+30 days (Dhaka calendar). */
export function dateWindow() {
  return { min: dhakaDayString(0), max: dhakaDayString(MAX_ADVANCE_DAYS) };
}

/** "Wed, 10 Dec 2026" for a YYYY-MM-DD value (Dhaka-safe: parsed at noon UTC). */
export function dayLabel(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Date chips for /search: Today · Tomorrow · This weekend. */
export function quickPicks() {
  const today = dhakaDayString(0);
  const tomorrow = dhakaDayString(1);
  const dayOfWeek = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
  const untilWeekend = dayOfWeek === 6 ? 0 : dayOfWeek === 0 ? 0 : 6 - dayOfWeek;
  return [
    { label: "Today", value: today },
    { label: "Tomorrow", value: tomorrow },
    { label: "This weekend", value: dhakaDayString(untilWeekend) },
  ];
}

/**
 * Validate one search attempt.
 * @returns {{ ok: boolean, errors: Record<string, string> }} field → message
 */
export function validateSearch({ from, to, date, pax } = {}) {
  const errors = {};
  const { min, max } = dateWindow();

  if (!from) errors.from = "Choose a departure station.";
  if (!to) errors.to = "Choose an arrival station.";
  if (from && to && from === to) {
    errors.to = "Departure and arrival must be different stations.";
  }

  if (!date) {
    errors.date = "Choose a travel date.";
  } else if (date < min) {
    errors.date = `That date has passed — choose a date from ${dayLabel(min)}.`;
  } else if (date > max) {
    errors.date = `Bookings open up to ${MAX_ADVANCE_DAYS} days ahead — choose a date on or before ${dayLabel(max)}.`;
  }

  const count = Number(pax);
  if (!Number.isInteger(count) || count < MIN_PASSENGERS || count > MAX_PASSENGERS) {
    errors.pax = `Choose between ${MIN_PASSENGERS} and ${MAX_PASSENGERS} passengers.`;
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

/** Query string shared by the search form and the results page. */
function searchQuery({ from, to, date, pax = MIN_PASSENGERS } = {}) {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (date) params.set("date", date);
  if (pax && pax !== MIN_PASSENGERS) params.set("pax", String(pax));
  return params.toString();
}

/** URL for the results page — the single place that builds it. */
export function resultsHref(values = {}) {
  const qs = searchQuery(values);
  return qs ? `/results?${qs}` : "/results";
}

/**
 * URL for the search form with the values intact — the counterpart of
 * `resultsHref`, used by "Edit search" / "Search again" (UI-UX §4.3).
 */
export function searchHref(values = {}) {
  const qs = searchQuery(values);
  return qs ? `/search?${qs}` : "/search";
}

/** Popular-route cards on the homepage (§4.1). Codes must exist server-side. */
export const POPULAR_ROUTES = [
  { from: "DHK", fromName: "Dhaka", to: "CTG", toName: "Chattogram", departure: "06:30", fareFrom: 450, tag: "Busiest route" },
  { from: "DHK", fromName: "Dhaka", to: "RJH", toName: "Rajshahi", departure: "07:45", fareFrom: 385, tag: null },
  { from: "CTG", fromName: "Chattogram", to: "DHK", toName: "Dhaka", departure: "07:00", fareFrom: 450, tag: null },
  { from: "DHK", fromName: "Dhaka", to: "AKH", toName: "Akhaura", departure: "08:00", fareFrom: 325, tag: "Fastest link" },
];
