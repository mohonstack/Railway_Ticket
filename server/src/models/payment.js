/**
 * A payment — exactly one per booking (docs/DATABASE.md §3.9).
 *
 * Status machine (DATABASE §7):
 *   PENDING → PAID → REFUNDED / PARTIALLY_REFUNDED
 *   PENDING → FAILED → PENDING   (retry after a simulated decline)
 *
 * Invariant (DATABASE §9): `booking.status === 'BOOKED'` ⟺
 * `payment.status === 'PAID'`. Only this module writes `status`; the booking
 * side is transitioned by the `bookings` service inside the same transaction
 * (docs/ARCHITECTURE.md §3).
 *
 * No card data is ever accepted or stored — the mock method tokens
 * `bkash_test` / `card_test` stay in-process, and SSLCommerz's hosted page
 * keeps card details on SSLCommerz (we store only provider transaction ids).
 * `redirectUrl` is present only while a hosted-checkout session is PENDING.
 */
export const paymentModel = {
  name: 'payments',
  indexes: [
    // One payment record per booking.
    { key: { bookingId: 1 }, options: { unique: true } },
    // Pending-payment timeout sweep (requirement 9).
    { key: { status: 1, expiresAt: 1 } },
    // Idempotency-Key is optional; when present it must be globally unique.
    {
      key: { idempotencyKey: 1 },
      options: { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
    },
  ],
};

/** The only tokens the simulated gateway accepts (AGENTS.md). */
export const PAYMENT_METHODS = ['bkash_test', 'card_test'];

export const PAYMENT_STATUSES = [
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
];

/** One row per gateway attempt in the audit trail (DATABASE §3.9). */
export const ATTEMPT_STATUSES = ['PENDING', 'PAID', 'FAILED'];
