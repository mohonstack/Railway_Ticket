/**
 * Inventory module — trip-scoped, segment-aware seat availability and
 * temporary reservations (HELD → CONFIRMED / EXPIRED / RELEASED).
 *
 * Domain service with **no HTTP surface** (docs/ARCHITECTURE.md §2): it is
 * mounted nowhere. The future `bookings` module composes these primitives —
 * every mutating one accepts an optional external `session` so a booking and
 * its reservations can span ONE transaction (docs/DATABASE.md §8), and every
 * mutating one REQUIRES an `actor` (401 when omitted or identity-less, 403
 * for the wrong owner — requirement 8).
 */
export {
  HOLD_TTL_MS,
  getAvailability,
  findFreeSeats,
  holdSeats,
  confirmHolds,
  releaseHolds,
  releaseSeatsForTrip,
  expireHoldsForBooking,
  sweepExpiredHolds,
  isRetryableHoldError,
  assertBookingOwnership,
} from './service.js';
