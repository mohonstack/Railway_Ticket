/**
 * JWT authentication trio (docs/ARCHITECTURE.md §4): `optionalAuth` attaches
 * an identity when a token is presented, `requireAuth` demands one, and
 * `requireAdmin` demands the admin role.
 *
 * Token payload: `{ sub: userId, role, phone? }`, HS256, 7-day expiry.
 * `phone` is an optional claim used to prove ownership of a *guest* booking
 * (userId is null) — PNR + phone is the documented guest ownership proof
 * (ARCHITECTURE §4). It is only present when the issuing side put it there;
 * nothing here invents an identity.
 *
 * Every protected route re-verifies here — UI guards are cosmetic.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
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
 * Issue a token. Exported for the (future) auth module and for tests —
 * there is no login endpoint yet, so nothing at runtime calls this.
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
 * Read `Authorization: Bearer <jwt>` into `{ actor }`, `{ error }`, or
 * `{}` (no header at all). A header that is present but unusable is an
 * error — silently ignoring a bad token would mask tampering.
 */
function readActor(req) {
  const header = req.headers.authorization;
  if (!header) return {};

  const match = BEARER.exec(header);
  if (!match) {
    return { error: unauthorized('Authorization header must use the "Bearer <token>" scheme.') };
  }

  try {
    const decoded = jwt.verify(match[1], env.jwtSecret, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded !== 'object' || (!decoded.sub && !decoded.phone)) {
      return { error: unauthorized('Token carries no usable identity.') };
    }
    return { actor: toActor(decoded) };
  } catch {
    return { error: unauthorized('Invalid or expired authentication token.') };
  }
}

/** Attach `req.actor` when a valid token is presented; absence is fine. */
export function optionalAuth(req, _res, next) {
  const result = readActor(req);
  if (result.error) return next(result.error);
  if (result.actor) req.actor = result.actor;
  return next();
}

/** 401 when no usable identity is presented. */
export function requireAuth(req, _res, next) {
  const result = readActor(req);
  if (result.error) return next(result.error);
  if (!result.actor) return next(unauthorized('Authentication required.'));
  req.actor = result.actor;
  return next();
}

/** 401 with no identity, 403 for a non-admin identity. */
export function requireAdmin(req, _res, next) {
  const result = readActor(req);
  if (result.error) return next(result.error);
  if (!result.actor) return next(unauthorized('Authentication required.'));
  if (result.actor.role !== 'admin') return next(forbidden('Administrator access required.'));
  req.actor = result.actor;
  return next();
}
