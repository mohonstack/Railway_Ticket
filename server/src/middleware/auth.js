/**
 * Authentication trio (docs/ARCHITECTURE.md §4): `optionalAuth` attaches
 * an identity when a token is presented, `requireAuth` demands one, and
 * `requireAdmin` demands the admin role.
 *
 * Two token formats are accepted from the `Authorization: Bearer <token>`
 * header, tried in order:
 *
 * 1. **Legacy HS256 JWT** — payload `{ sub: userId, role, phone? }`,
 *    7-day expiry, verified synchronously. Still issued by `/auth/*` so
 *    existing sessions, fixtures, and tests keep working unchanged.
 * 2. **Better Auth session token** — the opaque token the web client now
 *    stores (issued by Better Auth via `signUpEmail`/`signInEmail`).
 *    Validated through `auth.api.getSession` (bearer plugin), then mapped
 *    to the RailSathi `users` profile that owns the account
 *    (`betterAuthUserId`, with `email` as the fallback link).
 *
 * `phone` on the JWT is an optional claim used to prove ownership of a
 * *guest* booking (userId is null) — PNR + phone is the documented guest
 * ownership proof (ARCHITECTURE §4). It is only present when the issuing
 * side put it there; nothing here invents an identity.
 *
 * Every protected route re-verifies here — UI guards are cosmetic.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getBetterAuth } from '../config/betterAuth.js';
import { collections } from '../models/index.js';
import { unauthorized, forbidden } from '../utils/httpError.js';

const BEARER = /^Bearer\s+(\S+)$/i;

/** Build the identity object services compare against a booking. */
function toActor(decoded) {
  return {
    userId: decoded.sub ?? null,
    role: decoded.role === 'admin' ? 'admin' : 'user',
    phone: typeof decoded.phone === 'string' && decoded.phone ? decoded.phone : null,
  };
}

/**
 * Issue a legacy JWT. Exported for the auth module and for tests —
 * the payload shape (`{ sub, role, phone? }`, HS256, 7d) lives in exactly
 * one place.
 */
export function signAuthToken({ userId = null, role = 'user', phone = null } = {}) {
  const payload = { role };
  if (userId != null) payload.sub = String(userId);
  if (phone) payload.phone = phone;
  return jwt.sign(payload, env.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: env.jwtExpiresIn,
  });
}

/**
 * Synchronous legacy-JWT check.
 * Returns `{ actor }` / `{ error }` when the token *is* a JWT (valid or
 * carrying a broken-but-decodable payload), or `null` when it is not a
 * usable JWT at all — the caller then tries a Better Auth session.
 */
function readJwtActor(token) {
  try {
    const decoded = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded !== 'object' || (!decoded.sub && !decoded.phone)) {
      return { error: unauthorized('Token carries no usable identity.') };
    }
    return { actor: toActor(decoded) };
  } catch {
    return null;
  }
}

/**
 * Resolve the request's Better Auth session (bearer plugin reads the same
 * `Authorization` header) into an app actor. Returns `null` for "no usable
 * session" — expired token, unknown session, or a session whose account has
 * no RailSathi profile yet (the next login recreates the profile lazily).
 */
async function readSessionActor(req) {
  try {
    const session = await getBetterAuth().api.getSession({ headers: req.headers });
    const baUser = session?.user;
    if (!baUser?.id) return null;

    let profile = await collections.users.findOne({ betterAuthUserId: baUser.id });
    if (!profile && baUser.email) {
      profile = await collections.users.findOne({
        email: String(baUser.email).trim().toLowerCase(),
      });
    }
    if (!profile) return null;

    return {
      actor: {
        userId: String(profile._id),
        role: profile.role === 'admin' ? 'admin' : 'user',
        phone: typeof profile.phone === 'string' && profile.phone ? profile.phone : null,
      },
    };
  } catch {
    // A broken/unreachable session store must not crash a route — treat
    // the token as unusable so the caller answers with the usual 401.
    return null;
  }
}

/**
 * Read `Authorization: Bearer <token>` into `{ actor }`, `{ error }`, or
 * `{}` (no header at all). A header that is present but unusable is an
 * error — silently ignoring a bad token would mask tampering.
 */
async function readActor(req) {
  const header = req.headers.authorization;
  if (!header) return {};

  const match = BEARER.exec(header);
  if (!match) {
    return { error: unauthorized('Authorization header must use the "Bearer <token>" scheme.') };
  }

  const jwtResult = readJwtActor(match[1]);
  if (jwtResult) return jwtResult;

  const sessionResult = await readSessionActor(req);
  if (sessionResult) return sessionResult;

  return { error: unauthorized('Invalid or expired authentication token.') };
}

/** Attach `req.actor` when a valid token is presented; absence is fine. */
export function optionalAuth(req, _res, next) {
  readActor(req)
    .then((result) => {
      if (result.error) return next(result.error);
      if (result.actor) req.actor = result.actor;
      return next();
    })
    .catch(next);
}

/** 401 when no usable identity is presented. */
export function requireAuth(req, _res, next) {
  readActor(req)
    .then((result) => {
      if (result.error) return next(result.error);
      if (!result.actor) return next(unauthorized('Authentication required.'));
      req.actor = result.actor;
      return next();
    })
    .catch(next);
}

/** 401 with no identity, 403 for a non-admin identity. */
export function requireAdmin(req, _res, next) {
  readActor(req)
    .then((result) => {
      if (result.error) return next(result.error);
      if (!result.actor) return next(unauthorized('Authentication required.'));
      if (result.actor.role !== 'admin') {
        return next(forbidden('Administrator access required.'));
      }
      req.actor = result.actor;
      return next();
    })
    .catch(next);
}
