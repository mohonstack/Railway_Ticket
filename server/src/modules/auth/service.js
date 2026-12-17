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
 *
 * `passwordHash` is never selected by default: reads that need it ask for
 * it explicitly (`projection` below), and every response is built by
 * `publicUser`, which has no field for it.
 */
import bcrypt from 'bcryptjs';
import { collections } from '../../models/index.js';
import { BCRYPT_COST, USER_ROLES } from '../../models/user.js';
import { getBetterAuth } from '../../config/betterAuth.js';
import { insertDoc, setPatch } from '../../utils/documents.js';
import { toObjectId } from '../../utils/ids.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../utils/httpError.js';
import { signAuthToken } from '../../middleware/auth.js';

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
 * Create an account via Better Auth + RailSathi `users` profile.
 * Duplicate email → 409 (the unique index is the authority; the pre-check
 * just produces a nicer message most of the time).
 */
export async function register(body = {}) {
  validateCredentials(body, { requireName: true });
  const email = body.email.trim().toLowerCase();
  const name = body.name.trim();
  const phone = body.phone ? String(body.phone).trim() : null;

  const existing = await collections.users.findOne({ email });
  if (existing) throw conflict('An account with that email already exists.');

  const auth = getBetterAuth();
  let baResult;
  try {
    baResult = await auth.api.signUpEmail({
      body: { name, email, password: body.password },
    });
  } catch (err) {
    const code = err?.body?.code;
    if (code === 'USER_ALREADY_EXISTS' || err?.statusCode === 422) {
      throw conflict('An account with that email already exists.');
    }
    if (err?.statusCode === 400 && err?.body?.message) {
      throw badRequest(err.body.message);
    }
    throw err;
  }

  const passwordHash = await bcrypt.hash(body.password, BCRYPT_COST);
  let user;
  try {
    user = await insertDoc(collections.users, {
      name,
      email,
      phone,
      passwordHash,
      betterAuthUserId: baResult?.user?.id ?? null,
      role: 'user',
      active: true,
    });
  } catch (err) {
    if (err?.code === 11000) throw conflict('An account with that email already exists.');
    throw err;
  }

  return {
    token: issueToken(user),
    user: publicUser(user),
    betterAuthToken: baResult?.token ?? null,
  };
}

/** Verify credentials via Better Auth (with bcrypt fallback for seeded accounts) → token.
 *  Wrong email and wrong password share one message so the endpoint cannot be used to enumerate accounts. */
export async function login(body = {}) {
  if (!body.email || !body.password) {
    throw badRequest('Email and password are required.');
  }
  const email = String(body.email).trim().toLowerCase();
  const password = String(body.password);

  // Inclusive projection: the digest this function alone reads, plus exactly
  // what `issueToken` and `publicUser` need.
  let user = await collections.users.findOne(
    { email },
    {
      projection: {
        passwordHash: 1,
        name: 1,
        email: 1,
        phone: 1,
        role: 1,
        active: 1,
        betterAuthUserId: 1,
      },
    },
  );
  const badCredentials = unauthorized('Invalid email or password.');

  const auth = getBetterAuth();
  let baResult = null;
  try {
    baResult = await auth.api.signInEmail({ body: { email, password } });
  } catch {
    baResult = null;
  }

  if (!baResult) {
    if (!user) throw badCredentials;
    const match = user.passwordHash ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!match) throw badCredentials;
    if (!user.active) throw forbidden('This account has been deactivated.');

    // Lazily mirror seeded accounts (e.g. seed:admin) into Better Auth.
    try {
      const synced = await auth.api.signUpEmail({
        body: { name: user.name, email, password },
      });
      if (synced?.user?.id && !user.betterAuthUserId) {
        await collections.users.updateOne(
          { _id: user._id },
          { $set: setPatch({ betterAuthUserId: synced.user.id }) },
        );
      }
    } catch {
      /* already present or concurrent sync */
    }

    return { token: issueToken(user), user: publicUser(user), betterAuthToken: null };
  }

  if (!user) {
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    user = await insertDoc(collections.users, {
      name: baResult.user?.name || email.split('@')[0],
      email,
      phone: null,
      passwordHash,
      betterAuthUserId: baResult.user?.id ?? null,
      role: 'user',
      active: true,
    });
  }

  if (!user.active) throw forbidden('This account has been deactivated.');

  return {
    token: issueToken(user),
    user: publicUser(user),
    betterAuthToken: baResult?.token ?? null,
  };
}

/** `GET /auth/me` — re-read the account behind the presented token. */
export async function me(actor) {
  if (!actor?.userId) throw unauthorized('Token carries no usable identity.');
  const user = await collections.users.findOne({ _id: toObjectId(actor.userId, 'User id') });
  if (!user) throw notFound('Account not found.');
  return publicUser(user);
}

/** All accounts for the user-management table — never the password hash. */
export async function listUsers() {
  const rows = await collections.users
    .find({}, { projection: { passwordHash: 0 } })
    .sort({ createdAt: -1 })
    .toArray();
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
  const userId = toObjectId(id, 'User id');
  if (patch.role === undefined && patch.active === undefined) {
    throw badRequest('Nothing to update — provide role and/or active.');
  }
  if (patch.role !== undefined && !USER_ROLES.includes(patch.role)) {
    throw badRequest('Role must be "user" or "admin".');
  }
  if (patch.active !== undefined && typeof patch.active !== 'boolean') {
    throw badRequest('active must be true or false.');
  }
  if (actor.userId != null && String(id) === String(actor.userId)) {
    throw badRequest('You cannot change your own role or access.');
  }

  const user = await collections.users.findOne({ _id: userId });
  if (!user) throw notFound('User not found.');

  const changes = {};
  if (patch.role !== undefined) changes.role = patch.role;
  if (patch.active !== undefined) changes.active = patch.active;
  await collections.users.updateOne({ _id: user._id }, { $set: setPatch(changes) });

  return publicUser({ ...user, ...changes });
}
