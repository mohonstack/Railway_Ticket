import { logger } from '../utils/logger.js';

/** Pull a status off an error, tolerating both `statusCode` and `status`. */
function resolveStatus(err) {
  if (Number.isInteger(err?.statusCode)) return err.statusCode;
  if (Number.isInteger(err?.status)) return err.status;
  return 500;
}

/**
 * Central error handler — must be registered last (after routes and the 404
 * handler). Express detects it by the 4-argument signature.
 *
 * Contract (see docs/ARCHITECTURE.md §6):
 *   - every failure is `{ "error": "<human-readable message>" }`
 *   - 4xx messages may be specific; 5xx are always generic
 *   - stack traces and internal details never leave the server
 */
export function errorHandler(err, req, res, next) {
  // Headers already streamed — hand off to Express's default handler.
  if (res.headersSent) {
    return next(err);
  }

  const status = resolveStatus(err);
  const isClientFault = status < 500;
  const message = isClientFault && err?.message ? err.message : 'Internal server error';

  if (isClientFault) {
    logger.warn(`${req.method} ${req.originalUrl} -> ${status} ${message}`);
  } else {
    logger.error(`${req.method} ${req.originalUrl} -> ${status}`, err);
  }

  res.status(status).json({ error: message });
}
