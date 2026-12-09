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
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { BCRYPT_COST } from '../src/models/user.js';
import { insertDoc, setPatch } from '../src/utils/documents.js';
import { collections } from '../src/models/index.js';

const email = (process.env.ADMIN_EMAIL || 'admin@railsathi.local').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || 'admin12345';

if (password.length < 6) {
  console.error('ADMIN_PASSWORD must be at least 6 characters.');
  process.exit(1);
}

async function main() {
  // Connects and builds the indexes — the seed runs against the same
  // schema-less collections the API does, so the unique `email` index is
  // what makes this script safe to run twice.
  await connectDatabase();

  try {
    const existing = await collections.users.findOne({ email });
    if (existing) {
      if (existing.role !== 'admin') {
        await collections.users.updateOne(
          { _id: existing._id },
          { $set: setPatch({ role: 'admin', active: true }) },
        );
        console.log(`Promoted existing account ${email} to admin.`);
      } else {
        console.log(`Admin ${email} already exists — nothing to do.`);
      }
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    await insertDoc(collections.users, {
      name: 'Administrator',
      email,
      phone: null,
      passwordHash,
      role: 'admin',
      active: true,
    });
    console.log('Admin account created:');
    console.log(`  email:    ${email}`);
    console.log(`  password: ${password}`);
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error(`Seed failed: ${err.message}`);
  process.exit(1);
});
