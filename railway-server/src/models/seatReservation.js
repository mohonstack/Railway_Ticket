/**
 * The core inventory entity (docs/DATABASE.md §3.10): one document = one
 * passenger's seat claim on one trip for one segment range.
 *
 * Concurrency contract (DATABASE §7):
 *   - the partial unique multikey index below is the serialization point —
 *     two active claims on the same seat whose `segments` arrays share any
 *     value collide with E11000; disjoint ranges coexist;
 *   - `active` only ever goes true → false, and key fields are immutable,
 *     so the guarantee cannot be undone after the fact.
 */
export const seatReservationModel = {
  name: 'seat_reservations',
  indexes: [
    // ★ THE overlap lock (DATABASE §4/§7) — unique across documents for every
    //   indexed array element, restricted to active claims.
    {
      key: { tripId: 1, seatId: 1, segments: 1 },
      options: { unique: true, partialFilterExpression: { active: true } },
    },
    // Availability reads: trips by date + stations, conflicts by segment range.
    { key: { tripId: 1, segments: 1, seatId: 1, status: 1 } },
    // Booking ↔ passenger integrity.
    { key: { bookingId: 1, passengerIndex: 1 }, options: { unique: true } },
    // Hold-expiry sweeps.
    { key: { status: 1, expiresAt: 1 } },
  ],
};

export const RESERVATION_STATUSES = ['HELD', 'CONFIRMED', 'EXPIRED', 'RELEASED'];
