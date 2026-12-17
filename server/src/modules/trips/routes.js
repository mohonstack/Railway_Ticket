import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { cancelTrip, createTrip, deleteTrip, listTrips, updateTrip } from './service.js';

/**
 * Admin transport: `GET/POST /admin/trips`, `PATCH /admin/trips/:id`,
 * `POST /admin/trips/:id/cancel`, `DELETE /admin/trips/:id`
 * (docs/ARCHITECTURE.md §2 — schedules module). Router-level
 * `requireAdmin` — 401 with no identity, 403 for a non-admin token.
 * Rules live in `service.js`.
 */
export const adminTripsRouter = Router();

adminTripsRouter.use(requireAdmin);

adminTripsRouter.get('/', (req, res, next) => {
  listTrips(req.query)
    .then((data) => res.json(data))
    .catch(next);
});

adminTripsRouter.post('/', (req, res, next) => {
  createTrip(req.body ?? {})
    .then((trip) => res.status(201).json({ trip }))
    .catch(next);
});

adminTripsRouter.patch('/:id', (req, res, next) => {
  updateTrip(req.params.id, req.body ?? {})
    .then((trip) => res.json({ trip }))
    .catch(next);
});

adminTripsRouter.post('/:id/cancel', (req, res, next) => {
  cancelTrip(req.params.id, req.body ?? {})
    .then((data) => res.json(data))
    .catch(next);
});

adminTripsRouter.delete('/:id', (req, res, next) => {
  deleteTrip(req.params.id)
    .then(({ id }) => res.json({ ok: true, id }))
    .catch(next);
});
