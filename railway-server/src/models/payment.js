import mongoose from 'mongoose';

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
 * No card data is ever accepted or stored — only the simulated method tokens
 * `bkash_test` / `card_test` (AGENTS.md).
 */

/** Audit trail: one row per gateway attempt (DATABASE §3.9). */
const attemptSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    method: { type: String, enum: ['bkash_test', 'card_test'], required: true },
    status: { type: String, enum: ['PENDING', 'PAID', 'FAILED'], required: true },
    transactionId: { type: String, default: null },
    error: { type: String, default: null },
  },
  { _id: false },
);

const paymentSchema = new mongoose.Schema(
  {
    /** One payment record per booking — enforced by a unique index. */
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      unique: true,
    },
    /** Snapshot of what was charged, in whole BDT (server-authoritative). */
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'BDT' },
    method: { type: String, enum: ['bkash_test', 'card_test'], required: true },
    status: {
      type: String,
      enum: ['PENDING', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'],
      default: 'PENDING',
    },
    /** `TEST-…` issued by the simulated gateway (DATABASE §3.9). */
    transactionId: { type: String, default: null },
    /** Opaque sandbox reference used for server-side verification. */
    providerRef: { type: String, default: null },
    attempts: { type: [attemptSchema], default: [] },
    /** Cumulative refunded, 0 … amount. */
    refundAmount: { type: Number, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    /** While PENDING: the deadline after which the attempt is a timeout. */
    expiresAt: { type: Date, default: null },
    /**
     * Client-supplied `Idempotency-Key`. Unique where present so a replayed
     * request can never open a second charge for a different booking.
     */
    idempotencyKey: { type: String, default: null },
    /** Last failure reason, surfaced to the client for a retry hint. */
    lastError: { type: String, default: null },
  },
  { timestamps: true, collection: 'payments' },
);

// Pending-payment timeout sweep (requirement 9).
paymentSchema.index({ status: 1, expiresAt: 1 });

// Idempotency-Key is optional; when present it must be globally unique.
paymentSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const Payment = mongoose.models.Payment ?? mongoose.model('Payment', paymentSchema);
