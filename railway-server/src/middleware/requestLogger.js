import { logger } from '../utils/logger.js';

/**
 * Logs one line per completed request:
 *   2026-12-05T10:00:00.000Z INFO  GET /api/health 200 1.2ms
 *
 * Attached to `finish` (not `next`) so the real status code is available.
 */
export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    logger.info(
      `${req.method} ${req.originalUrl} ${res.statusCode} ${durationMs.toFixed(1)}ms`,
    );
  });

  next();
}
