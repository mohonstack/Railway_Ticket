import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { listBookings, stats } from './service.js';

/**
 * Admin transport: `GET /admin/stats` and `GET /admin/bookings`.
 * `requireAdmin` is applied at the router level so every route added here
 * is admin-gated by construction — 401 with no identity, 403 for a
 * non-admin token (ARCHITECTURE §4/§7).
 */
export const adminRouter = Router();

adminRouter.use(requireAdmin);

adminRouter.get('/stats', (req, res, next) => {
  stats({ range: req.query.range })
    .then((data) => res.json(data))
    .catch(next);
});

adminRouter.get('/bookings', (req, res, next) => {
  listBookings({ status: req.query.status, limit: req.query.limit })
    .then((data) => res.json(data))
    .catch(next);
});
