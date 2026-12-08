import mongoose from 'mongoose';

/**
 * Physical rolling stock — a train identity with its fixed coach layout.
 * A train existing here does NOT imply it runs on any given date; that is
 * proven only by a `trips` document (docs/DATABASE.md §3.3, §3.7).
 */
const trainSchema = new mongoose.Schema({
  number: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  type: {
    type: String,
    required: true,
    enum: ['Express', 'Intercity', 'Special'],
    default: 'Express',
  },
  active: { type: Boolean, default: true },
});

export const Train = mongoose.models.Train ?? mongoose.model('Train', trainSchema);
