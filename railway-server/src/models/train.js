import mongoose from 'mongoose';

/** Physical rolling stock (docs/DATABASE.md §3.3). */
const trainSchema = new mongoose.Schema(
  {
    number: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: ['Express', 'Intercity', 'Special'], default: 'Express' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'trains' },
);

export const Train = mongoose.models.Train ?? mongoose.model('Train', trainSchema);
