import { Router } from 'express';
import { dbState, isDbConnected } from '../config/db.js';

export const healthRouter = Router();

/**
 * GET /api/health
 *
 * Readiness-style check: 200 when the API can reach MongoDB, 503 otherwise.
 * The DB state is read live from Mongoose, so this doubles as the proof that
 * the database connection works.
 */
healthRouter.get('/', (req, res) => {
  const connected = isDbConnected();

  res.status(connected ? 200 : 503).json({
    status: connected ? 'ok' : 'unavailable',
    service: 'railway-server',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: { state: dbState(), connected },
  });
});
