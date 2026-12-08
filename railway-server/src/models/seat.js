import mongoose from 'mongoose';

/** A physical seat inside a coach (docs/DATABASE.md §3.5). */
const seatSchema = new mongoose.Schema(
  {
    coachId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coach', required: true },
    seatNumber: { type: String, required: true, trim: true },
    position: { type: String, enum: ['WINDOW', 'AISLE', 'MIDDLE'], default: 'MIDDLE' },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'seats' },
);

seatSchema.index({ coachId: 1, seatNumber: 1 }, { unique: true });

export const Seat = mongoose.models.Seat ?? mongoose.model('Seat', seatSchema);
