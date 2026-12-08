import mongoose from 'mongoose';

/**
 * A physical station. `code` is the public business key used by search,
 * routes, and bookings (docs/DATABASE.md §3.2).
 */
const stationSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'stations' },
);

export const Station = mongoose.models.Station ?? mongoose.model('Station', stationSchema);
