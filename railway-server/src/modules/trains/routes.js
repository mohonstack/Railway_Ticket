import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { createTrain, deleteTrain, listTrains, updateTrain } from './service.js';

/**
 * Admin transport: `GET /admin/trains`, `POST /admin/trains`,
 * `PATCH /admin/trains/:number`, `DELETE /admin/trains/:number`.
 * Router-level `requireAdmin` — 401 with no identity, 403 for a non-admin
 * token (ARCHITECTURE §4/§7). Rules live in `service.js`.
 */
export const adminTrainsRouter = Router();

adminTrainsRouter.use(requireAdmin);

adminTrainsRouter.get('/', (req, res, next) => {
  listTrains()
    .then((data) => res.json(data))
    .catch(next);
});

adminTrainsRouter.post('/', (req, res, next) => {
  createTrain(req.body ?? {})
    .then((train) => res.status(201).json({ train }))
    .catch(next);
});

adminTrainsRouter.patch('/:number', (req, res, next) => {
  updateTrain(req.params.number, req.body ?? {})
    .then((train) => res.json({ train }))
    .catch(next);
});

adminTrainsRouter.delete('/:number', (req, res, next) => {
  deleteTrain(req.params.number)
    .then(({ number }) => res.json({ ok: true, number }))
    .catch(next);
});
