/**
 * Auth module — email + password registration and login
 * (docs/ARCHITECTURE.md §4). Passwords are bcrypt-hashed (cost 10); the
 * plain password never leaves this file. Tokens are issued by
 * `signAuthToken` in `middleware/auth.js` so the payload shape
 * (`{ sub, role, phone? }`, HS256, 7d) lives in exactly one place.
 *
 * A token is minted only after the password verifies and the account is
 * active. Registration ALWAYS creates a `user` — the request body can never
 * choose its own role (§7: client input is untrusted).
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../../models/index.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../utils/httpError.js';
import { signAuthToken } from '../../middleware/auth.js';

const BCRYPT_COST = 10;
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^\d{10,15}$/;

/** The public shape of a user — `passwordHash` is never included. */
function publicUser(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? null,
    role: doc.role,
    active: doc.active,
  };
}

function issueToken(user) {
  return signAuthToken({
    userId: String(user._id),
    role: user.role,
    phone: user.phone ?? null,
  });
}

/** Validate the shared input rules; throws 400 with a precise message. */
function validateCredentials({ name, email, password, phone }, { requireName }) {
  if (requireName && (typeof name !== 'string' || !name.trim())) {
    throw badRequest('Name is required.');
  }
  if (typeof name === 'string' && name.trim().length > 80) {
    throw badRequest('Name must be 80 characters or fewer.');
  }
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    throw badRequest('A valid email address is required.');
  }
  if (typeof password !== 'string' || password.length < 6) {
    throw badRequest('Password must be at least 6 characters.');
  }
  if (phone !== undefined && phone !== null && phone !== '' && !PHONE_RE.test(String(phone))) {
    throw badRequest('Phone must be 10–15 digits.');
  }
}

/**
 * Create an account. Duplicate email → 409 (the unique index is the
 * authority; the pre-check just produces a nicer message most of the time).
 */
export async function register(body = {}) {
  validateCredentials(body, { requireName: true });
  const email = body.email.trim().toLowerCase();
  const name = body.name.trim();
  const phone = body.phone ? String(body.phone).trim() : null;

  const existing = await User.findOne({ email });
  if (existing) throw conflict('An account with that email already exists.');

  const passwordHash = await bcrypt.hash(body.password, BCRYPT_COST);
  let user;
  try {
    user = await User.create({ name, email, phone, passwordHash, role: 'user' });
  } catch (err) {
    if (err?.code === 11000) throw conflict('An account with that email already exists.');
    throw err;
  }

  return { token: issueToken(user), user: publicUser(user) };
}

/** Verify credentials → token. Wrong email and wrong password share one
 *  message so the endpoint cannot be used to enumerate accounts. */
export async function login(body = {}) {
  if (!body.email || !body.password) {
    throw badRequest('Email and password are required.');
  }
  const email = String(body.email).trim().toLowerCase();

  const user = await User.findOne({ email }).select('+passwordHash');
  const badCredentials = unauthorized('Invalid email or password.');
  if (!user) throw badCredentials;

  const match = await bcrypt.compare(String(body.password), user.passwordHash);
  if (!match) throw badCredentials;

  if (!user.active) throw forbidden('This account has been deactivated.');

  return { token: issueToken(user), user: publicUser(user) };
}

/** `GET /auth/me` — re-read the account behind the presented token. */
export async function me(actor) {
  if (!actor?.userId) throw unauthorized('Token carries no usable identity.');
  const user = await User.findById(actor.userId);
  if (!user) throw notFound('Account not found.');
  return publicUser(user);
}

/** All accounts for the user-management table — never the password hash. */
export async function listUsers() {
  const rows = await User.find().sort({ createdAt: -1 }).lean();
  return {
    users: rows.map((u) => ({
      id: String(u._id),
      name: u.name,
      email: u.email,
      phone: u.phone ?? null,
      role: u.role,
      active: u.active,
      createdAt: u.createdAt,
    })),
  };
}

/**
 * Admin: change another account's `role` and/or `active` flag.
 * Self-lockout is refused — an admin who demotes or deactivates themself
 * would strand the panel with no way back in.
 */
export async function updateUser(id, patch = {}, actor = {}) {
  if (!mongoose.isValidObjectId(id)) throw badRequest('Invalid user id.');
  if (patch.role === undefined && patch.active === undefined) {
    throw badRequest('Nothing to update — provide role and/or active.');
  }
  if (patch.role !== undefined && !['user', 'admin'].includes(patch.role)) {
    throw badRequest('Role must be "user" or "admin".');
  }
  if (patch.active !== undefined && typeof patch.active !== 'boolean') {
    throw badRequest('active must be true or false.');
  }
  if (actor.userId != null && String(id) === String(actor.userId)) {
    throw badRequest('You cannot change your own role or access.');
  }

  const user = await User.findById(id);
  if (!user) throw notFound('User not found.');

  if (patch.role !== undefined) user.role = patch.role;
  if (patch.active !== undefined) user.active = patch.active;
  await user.save();

  return publicUser(user);
}
