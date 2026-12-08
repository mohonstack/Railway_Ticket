import mongoose from 'mongoose';

/**
 * One-directional timetable corridor with time offsets from the origin
 * departure, so any date can instantiate it as a trip (docs/DATABASE.md §3.6).
 * The return direction is a separate route document.
 */
const stopSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, min: 0 },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    stationName: { type: String, required: true, trim: true },
    /** Minutes after origin departure; null for stop 0 (no arrival at origin). */
    arrivalOffsetMin: { type: Number, default: null },
    departureOffsetMin: { type: Number, required: true, min: 0 },
    kmFromOrigin: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const routeSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  /** Local wall-clock departure of stop 0, "HH:MM". */
  originDepartureTime: {
    type: String,
    required: true,
    match: /^([01]\d|2[0-3]):[0-5]\d$/,
  },
  /** 0 = Sunday … 6 = Saturday (JS Date.getDay()). */
  operatingDays: {
    type: [Number],
    required: true,
    validate: {
      validator: (days) => days.length > 0 && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
      message: 'operatingDays must contain 1–7 integers in 0–6 (0 = Sunday)',
    },
  },
  stops: {
    type: [stopSchema],
    required: true,
    validate: {
      validator: (stops) => stops.length >= 2 && stops.every((s, i) => s.seq === i),
      message: 'stops must have at least 2 entries with seq equal to array index',
    },
  },
  active: { type: Boolean, default: true },
});

// "Find corridors serving a station" (docs/DATABASE.md §4).
routeSchema.index({ 'stops.stationCode': 1 });

export const Route = mongoose.models.Route ?? mongoose.model('Route', routeSchema);
