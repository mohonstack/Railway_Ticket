import mongoose from 'mongoose';

/**
 * A coach of a train: class + capacity + display order
 * (docs/DATABASE.md §3.4). `seatCount` is the denormalized capacity used
 * for availability math.
 */
const coachSchema = new mongoose.Schema({
  trainId: { type: mongoose.Schema.Types.ObjectId, ref: 'Train', required: true },
  coachCode: { type: String, required: true, uppercase: true, trim: true },
  classCode: {
    type: String,
    required: true,
    enum: ['AC_SITTING', 'SNIGDHA', 'SHOVAN'],
  },
  seatCount: { type: Number, required: true, min: 1 },
  features: { type: Object, default: {} },
  sortOrder: { type: Number, required: true, min: 0 },
});

// Coach codes unique per train (docs/DATABASE.md §4).
coachSchema.index({ trainId: 1, coachCode: 1 }, { unique: true });

export const Coach = mongoose.models.Coach ?? mongoose.model('Coach', coachSchema);
