import { Router } from 'express';
import { dbState, isDbConnected } from '../config/db.js';

export const healthRouter = Router();

/**
 * GET /api/health
 *
 * Readiness-style check: 200 when the API can reach MongoDB, 503 otherwise.
 * The database is pinged live (cached for a second), so this doubles as the
 * proof that the connection actually works — not just that it once did.
 */
healthRouter.get('/', async (_req, res) => {
  const connected = await isDbConnected();

  res.status(connected ? 200 : 503).json({
    status: connected ? 'ok' : 'unavailable',
    service: 'railway-server',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: { state: dbState(), connected },
  });
});
