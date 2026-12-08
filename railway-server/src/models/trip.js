import mongoose from 'mongoose';

/**
 * One scheduled run of a route on a date — the inventory anchor
 * (docs/DATABASE.md §3.7). `stops` is a denormalized snapshot taken at
 * trip creation so later route edits never rewrite trip history.
 */
const tripStopSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, min: 0 },
    stationCode: { type: String, required: true, trim: true },
    stationName: { type: String, required: true, trim: true },
    arrivalAt: { type: Date, default: null },
    departureAt: { type: Date, required: true },
    kmFromOrigin: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const tripSchema = new mongoose.Schema(
  {
    routeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Route', required: true },
    trainId: { type: mongoose.Schema.Types.ObjectId, ref: 'Train', required: true },
    serviceDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    originDepartureAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'],
      default: 'SCHEDULED',
    },
    delayMinutes: { type: Number, default: 0, min: 0 },
    stops: { type: [tripStopSchema], required: true, validate: (v) => v.length >= 2 },
    cancelledReason: { type: String, default: null },
  },
  { timestamps: true, collection: 'trips' },
);

tripSchema.index({ routeId: 1, serviceDate: 1, trainId: 1 }, { unique: true });
tripSchema.index({ serviceDate: 1, 'stops.stationCode': 1 });
tripSchema.index({ trainId: 1, serviceDate: 1 });

export const Trip = mongoose.models.Trip ?? mongoose.model('Trip', tripSchema);
