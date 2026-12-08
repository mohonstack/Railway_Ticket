import mongoose from 'mongoose';

/**
 * A one-directional timetable corridor with time offsets from the route's
 * origin departure (docs/DATABASE.md §3.6). Segment `i` connects stop `i`
 * and stop `i+1`; a journey boarding at `b` and alighting at `a` occupies
 * segments `[b … a-1]`.
 */
const stopSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, min: 0 },
    stationCode: { type: String, required: true, trim: true },
    stationName: { type: String, required: true, trim: true },
    arrivalOffsetMin: { type: Number, default: null }, // null for the origin stop
    departureOffsetMin: { type: Number, required: true, min: 0 },
    kmFromOrigin: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const routeSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    originDepartureTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
    operatingDays: {
      type: [Number],
      required: true,
      validate: (v) => v.length > 0 && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
    },
    stops: {
      type: [stopSchema],
      required: true,
      validate: (v) => v.length >= 2,
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'routes' },
);

routeSchema.index({ 'stops.stationCode': 1 });

export const Route = mongoose.models.Route ?? mongoose.model('Route', routeSchema);
