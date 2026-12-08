import mongoose from 'mongoose';

/**
 * A registered account (docs/ARCHITECTURE.md §4). `passwordHash` is a
 * bcrypt digest (cost ≥ 10) and is `select: false` so it can never leak
 * through a projection mistake — login opts back in explicitly.
 *
 * `role` is the ONLY thing `requireAdmin` trusts (middleware/auth.js);
 * the client-side role check in the admin layout is cosmetic (§7).
 */
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: null, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'users' },
);

userSchema.index({ phone: 1 });

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);
