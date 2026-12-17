// Formatting / display helpers shared across pages.

const CLASS_NAMES = {
  AC_SITTING: "AC Sitting",
  SNIGDHA: "Snigdha",
  SHOVAN: "Shovan",
};

export const CLASS_OPTIONS = ["AC_SITTING", "SNIGDHA", "SHOVAN"];

export function classDisplayName(code) {
  return CLASS_NAMES[code] || code;
}

export function money(amount) {
  // Accept numeric strings too — a fare straight from the API must never
  // render as "৳NaN" or "৳0" just because it arrived as text.
  const numeric =
    typeof amount === "string" && amount.trim() !== "" ? Number(amount) : amount;
  const value = Number.isFinite(numeric) ? numeric : 0;
  return `৳${value.toLocaleString("en-US")}`;
}

export function duration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** "2026-12-10" or ISO date → "Wed, 10 Dec 2026" */
export function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "2026-12-10" → "10 Dec 2026" */
export function shortDate(value) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function dateTimeLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const day = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${day}, ${time}`;
}

/** "10 Dec" — the chip/fragment format (UI-UX §4.2 recent searches). */
export function shortDayLabel(value) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** YYYY-MM-DD + n days (Dhaka-safe: parsed at noon UTC). "" when unparsable. */
export function addDays(value, days) {
  if (!value || value.length !== 10) return "";
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** "06:30" — a server time string, "—" when missing. */
export function time(value) {
  return typeof value === "string" && value.trim() ? value : "—";
}

/** "320 km" — a segment distance, "—" when missing. */
export function distance(km) {
  const value = Number(km);
  if (!Number.isFinite(value)) return "—";
  return `${value.toLocaleString("en-US")} km`;
}

/** "Dhaka (DHK)" — falls back to whichever half exists. */
export function stationLabel(name, code) {
  if (name && code) return `${name} (${code})`;
  return name || code || "—";
}

/** Local YYYY-MM-DD for today (or an offset in days). */
export function dayString(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

// --- status badges ---------------------------------------------------------

const BADGE_CLASS = {
  BOOKED: "badge-success",
  PENDING_PAYMENT: "badge-warning",
  CANCELLED: "badge-neutral",
  REFUNDED: "badge-info",
  PAID: "badge-success",
  FAILED: "badge-error",
};

const BADGE_LABEL = {
  BOOKED: "Booked",
  PENDING_PAYMENT: "Pending payment",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
  PAID: "Paid",
  FAILED: "Failed",
};

export function badgeClass(status) {
  return BADGE_CLASS[status] || "badge-ghost";
}

export function badgeLabel(status) {
  return BADGE_LABEL[status] || status;
}

// --- seat availability -----------------------------------------------------
//
// UI-UX §4.3: ≥10 seats → success · 1–9 → "N left" warning · 0 → "Full"
// neutral (never red — a full train is a state, not an error).

export function availabilityClass(available) {
  const seats = Number(available);
  if (!Number.isFinite(seats) || seats <= 0) return "muted";
  if (seats < 10) return "text-signal-warn";
  return "text-signal-ok";
}

export function availabilityLabel(available) {
  const seats = Number(available);
  if (!Number.isFinite(seats)) return "—";
  if (seats <= 0) return "Full";
  if (seats < 10) return `${seats} left`;
  return `${seats} seats`;
}

// --- misc ------------------------------------------------------------------

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAY_FULL_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function daysLabel(days) {
  if (!days || days.length === 0) return "—";
  if (days.length === 7) return "Daily";
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => DAY_NAMES[d] || String(d))
    .join(", ");
}

/** Extract the refund amount (BDT) from a cancel response. */
export function refundAmountOf(response) {
  const refund = response?.refund;
  if (typeof refund === "number") return refund;
  if (refund && typeof refund === "object") {
    if (typeof refund.amount === "number") return refund.amount;
    if (typeof refund.refundAmount === "number") return refund.refundAmount;
  }
  const fallback = response?.booking?.refundAmount;
  return typeof fallback === "number" ? fallback : null;
}

/** True when a booking can still be cancelled from the UI. */
export function canCancel(status) {
  return status === "BOOKED" || status === "PENDING_PAYMENT";
}
