/** A physical seat inside a coach (docs/DATABASE.md §3.5). */
export const seatModel = {
  name: 'seats',
  indexes: [
    // Seat numbers are unique inside a coach (DATABASE.md §4).
    { key: { coachId: 1, seatNumber: 1 }, options: { unique: true } },
  ],
};

/** Seat placement is display data only — bookings never select a seat. */
export const SEAT_POSITIONS = ['WINDOW', 'AISLE', 'MIDDLE'];
