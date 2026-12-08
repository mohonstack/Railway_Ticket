import mongoose from 'mongoose';

/**
 * One scheduled run of a route on one date — the inventory anchor and the
 * ONLY proof that a train actually runs on a date (docs/DATABASE.md §3.7).
 * `stops` is a denormalized snapshot taken from the route at creation.
 */
const tripStopSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, min: 0 },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    stationName: { type: String, required: true, trim: true },
    /** null only at the origin (stop 0) — the train starts there. */
    arrivalAt: { type: Date, default: null },
    departureAt: { type: Date, required: true },
    kmFromOrigin: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const tripSchema = new mongoose.Schema({
  routeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Route', required: true },
  trainId: { type: mongoose.Schema.Types.ObjectId, ref: 'Train', required: true },
  /** Date the route's origin departure happens, "YYYY-MM-DD". */
  serviceDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  originDepartureAt: { type: Date, required: true },
  status: {
    type: String,
    enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'],
    default: 'SCHEDULED',
  },
  /** Delay is data, not a status (docs/DATABASE.md §3.7). */
  delayMinutes: { type: Number, default: 0, min: 0 },
  stops: {
    type: [tripStopSchema],
    required: true,
    validate: {
      validator: (stops) => stops.length >= 2 && stops.every((s, i) => s.seq === i),
      message: 'stops must have at least 2 entries with seq equal to array index',
    },
  },
  cancelledReason: { type: String, trim: true },
});

// ★ Search workhorse: candidate trips by date + station containment
//   (docs/DATABASE.md §4). Stop-order verification happens in the service.
tripSchema.index({ serviceDate: 1, 'stops.stationCode': 1 });
// One trip per route + date + train.
tripSchema.index({ routeId: 1, serviceDate: 1, trainId: 1 }, { unique: true });
// Train schedule / conflict views.
tripSchema.index({ trainId: 1, serviceDate: 1 });

export const Trip = mongoose.models.Trip ?? mongoose.model('Trip', tripSchema);
