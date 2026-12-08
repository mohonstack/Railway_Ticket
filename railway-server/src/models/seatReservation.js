import mongoose from 'mongoose';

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
const seatReservationSchema = new mongoose.Schema(
  {
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', required: true, immutable: true },
    seatId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seat', required: true, immutable: true },
    coachId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coach', required: true, immutable: true },
    coachCode: { type: String, required: true, immutable: true },
    seatNumber: { type: String, required: true, immutable: true },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      immutable: true,
    },
    passengerIndex: { type: Number, required: true, min: 0, immutable: true },
    /** Stop-segment indexes occupied, `[b … a-1]` — immutable (DATABASE §3.10). */
    segments: {
      type: [Number],
      required: true,
      immutable: true,
      validate: (v) => v.length > 0,
    },
    boardSeq: { type: Number, required: true, immutable: true },
    alightSeq: { type: Number, required: true, immutable: true },
    boardStationCode: { type: String, required: true, immutable: true },
    alightStationCode: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: ['HELD', 'CONFIRMED', 'EXPIRED', 'RELEASED'],
      default: 'HELD',
    },
    /**
     * Index-participation flag: true while HELD/CONFIRMED. Flipping it to
     * false drops the document out of the partial unique index, instantly
     * freeing the seat. May only go true → false.
     */
    active: { type: Boolean, default: true },
    expiresAt: { type: Date, default: null }, // hold deadline; null once confirmed
  },
  { timestamps: true, collection: 'seat_reservations' },
);

// ★ THE overlap lock (DATABASE §4/§7) — unique across documents for every
//   indexed array element, restricted to active claims.
seatReservationSchema.index(
  { tripId: 1, seatId: 1, segments: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);

// Availability reads: trips by date + stations, conflicts by segment range.
seatReservationSchema.index({ tripId: 1, segments: 1, seatId: 1, status: 1 });

// Booking ↔ passenger integrity + sweep lookups.
seatReservationSchema.index({ bookingId: 1, passengerIndex: 1 }, { unique: true });
seatReservationSchema.index({ status: 1, expiresAt: 1 });

export const SeatReservation =
  mongoose.models.SeatReservation ?? mongoose.model('SeatReservation', seatReservationSchema);
