import mongoose from 'mongoose';

/** One coach of a train, belonging to one travel class (docs/DATABASE.md §3.4). */
const coachSchema = new mongoose.Schema(
  {
    trainId: { type: mongoose.Schema.Types.ObjectId, ref: 'Train', required: true },
    coachCode: { type: String, required: true, trim: true },
    classCode: {
      type: String,
      enum: ['AC_SITTING', 'SNIGDHA', 'SHOVAN'],
      required: true,
    },
    seatCount: { type: Number, required: true, min: 0 },
    features: { type: mongoose.Schema.Types.Mixed, default: {} },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'coaches' },
);

coachSchema.index({ trainId: 1, coachCode: 1 }, { unique: true });

export const Coach = mongoose.models.Coach ?? mongoose.model('Coach', coachSchema);
