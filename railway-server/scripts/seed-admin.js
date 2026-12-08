/**
 * Seed the initial administrator (docs/ARCHITECTURE.md §4: "Admin is
 * created by the seed script"). Idempotent — if the account already
 * exists nothing is changed, so it is safe to run repeatedly.
 *
 *   cd railway-server && npm run seed:admin
 *
 * Credentials (dev defaults, override via env):
 *   ADMIN_EMAIL    default admin@railsathi.local
 *   ADMIN_PASSWORD default admin12345   (min 6 chars, shown once)
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { User } from '../src/models/user.js';

const email = (process.env.ADMIN_EMAIL || 'admin@railsathi.local').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || 'admin12345';

if (password.length < 6) {
  console.error('ADMIN_PASSWORD must be at least 6 characters.');
  process.exit(1);
}

async function main() {
  await mongoose.connect(env.mongoUri);

  try {
    const existing = await User.findOne({ email });
    if (existing) {
      if (existing.role !== 'admin') {
        existing.role = 'admin';
        existing.active = true;
        await existing.save();
        console.log(`Promoted existing account ${email} to admin.`);
      } else {
        console.log(`Admin ${email} already exists — nothing to do.`);
      }
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await User.create({ name: 'Administrator', email, phone: null, passwordHash, role: 'admin' });
    console.log('Admin account created:');
    console.log(`  email:    ${email}`);
    console.log(`  password: ${password}`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`Seed failed: ${err.message}`);
  process.exit(1);
});
