/**
 * A booking (docs/DATABASE.md §3.8). One booking = one trip + one segment
 * range + one class + 1–4 passengers. Ownership proof for guests is
 * `phone`; registered users also carry `userId` (BR-017).
 *
 * Status machine: PENDING_PAYMENT → BOOKED → CANCELLED/REFUNDED,
 * plus PENDING_PAYMENT → EXPIRED/CANCELLED (BR-015).
 */
export const bookingModel = {
  name: 'bookings',
  indexes: [
    // PNR is the public handle used for lookup, payment and cancellation.
    { key: { pnr: 1 }, options: { unique: true } },
    // Trip-scoped reads (availability, admin list, cancellation guards).
    { key: { tripId: 1, status: 1 } },
    // Account history, newest first.
    { key: { userId: 1, createdAt: -1 } },
    // Guest lookup by phone (BR-018).
    { key: { phone: 1 } },
    // Hold-expiry sweep (DATABASE §6).
    { key: { status: 1, expiresAt: 1 } },
  ],
};

export const BOOKING_STATUSES = [
  'PENDING_PAYMENT',
  'BOOKED',
  'EXPIRED',
  'CANCELLED',
  'REFUNDED',
];

/** BR-005 — 1–4 passengers on a single booking. */
export const MIN_PASSENGERS = 1;
export const MAX_PASSENGERS = 4;
