/**
 * Minimal HTTP error carrying a status code.
 *
 * The central error handler (`src/middleware/errorHandler.js`) reads
 * `statusCode` and exposes `message` for 4xx, replacing it with a generic
 * string for 5xx so internals never leak (docs/ARCHITECTURE.md §6).
 */
export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

/** 400 — malformed input or business precondition. */
export const badRequest = (msg) => new HttpError(400, msg);
/** 401 — no identity. */
export const unauthorized = (msg = 'Authentication required') => new HttpError(401, msg);
/** 403 — identity present but not allowed. */
export const forbidden = (msg = 'You do not have access to this resource') =>
  new HttpError(403, msg);
/** 404 — not found. */
export const notFound = (msg = 'Resource not found') => new HttpError(404, msg);
/** 409 — conflict; seats taken, illegal state transition, duplicate key. */
export const conflict = (msg) => new HttpError(409, msg);
