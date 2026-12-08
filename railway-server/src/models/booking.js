import mongoose from 'mongoose';

/**
 * A booking (docs/DATABASE.md §3.8). One booking = one trip + one segment
 * range + one class + 1–4 passengers. Ownership proof for guests is
 * `phone`; registered users also carry `userId` (BR-017).
 *
 * Status machine: PENDING_PAYMENT → BOOKED → CANCELLED/REFUNDED,
 * plus PENDING_PAYMENT → EXPIRED/CANCELLED (BR-015).
 */
const passengerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    age: { type: Number, required: true, min: 0, max: 120 },
    gender: { type: String, enum: ['M', 'F', 'O'], required: true },
    // Snapshot taken at booking time so tickets stay stable (BR-010).
    seatId: { type: mongoose.Schema.Types.ObjectId, ref: 'Seat', default: null },
    coachCode: { type: String, default: null },
    seatNumber: { type: String, default: null },
  },
  { _id: false },
);

const bookingSchema = new mongoose.Schema(
  {
    pnr: { type: String, required: true, unique: true, trim: true },
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', required: true },
    routeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Route', required: true },
    serviceDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    classCode: {
      type: String,
      enum: ['AC_SITTING', 'SNIGDHA', 'SHOVAN'],
      required: true,
    },
    boardSeq: { type: Number, required: true, min: 0 },
    alightSeq: { type: Number, required: true, min: 1 },
    boardStationCode: { type: String, required: true, trim: true },
    alightStationCode: { type: String, required: true, trim: true },
    journeyFromName: { type: String, required: true },
    journeyToName: { type: String, required: true },
    passengers: {
      type: [passengerSchema],
      required: true,
      validate: (v) => v.length >= 1 && v.length <= 4, // BR-005
    },
    farePerPassenger: { type: Number, required: true, min: 0 }, // whole BDT
    totalFare: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'BDT' },
    status: {
      type: String,
      enum: ['PENDING_PAYMENT', 'BOOKED', 'EXPIRED', 'CANCELLED', 'REFUNDED'],
      default: 'PENDING_PAYMENT',
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    phone: { type: String, required: true, trim: true }, // guest ownership proof (BR-018)
    email: { type: String, default: null, trim: true },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    /** Mirrors the seat-hold deadline while PENDING_PAYMENT (DATABASE §6). */
    expiresAt: { type: Date, default: null },
    refundAmount: { type: Number, default: null, min: 0 },
    refundPercent: { type: Number, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
  },
  { timestamps: true, collection: 'bookings' },
);

bookingSchema.index({ tripId: 1, status: 1 });
bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ phone: 1 });
bookingSchema.index({ status: 1, expiresAt: 1 }); // hold-expiry sweep (DATABASE §6)

export const Booking = mongoose.models.Booking ?? mongoose.model('Booking', bookingSchema);
