import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { collections } from '../../models/index.js';
import { createStation, deleteStation, listStationsAdmin, updateStation } from './service.js';

export const stationsRouter = Router();

/**
 * GET /api/stations — public, read-only list that feeds the frontend's
 * station combobox (docs/ARCHITECTURE.md §2: "stations — public list").
 *
 * Only `active` stations are served: an inactive station is not searchable,
 * so offering it in the picker would only produce a 400 at search time.
 * Sorted by name so the combobox list is stable across calls. The payload
 * carries the public business key (`code`) — search and bookings address
 * stations by code, never by ObjectId — and nothing internal (`_id`,
 * `active`, timestamps).
 */
stationsRouter.get('/', (req, res, next) => {
  collections.stations
    .find({ active: true }, { projection: { _id: 0, code: 1, name: 1, city: 1 } })
    .sort({ name: 1, code: 1 })
    .toArray()
    .then((stations) => res.json({ stations }))
    .catch(next);
});

/**
 * Admin transport: `GET /admin/stations` (full list incl. inactive),
 * `POST /admin/stations`, `PATCH /admin/stations/:code`,
 * `DELETE /admin/stations/:code`. Router-level `requireAdmin` — 401 with
 * no identity, 403 for a non-admin token (ARCHITECTURE §4/§7).
 * Rules live in `service.js`.
 */
export const adminStationsRouter = Router();

adminStationsRouter.use(requireAdmin);

adminStationsRouter.get('/', (req, res, next) => {
  listStationsAdmin()
    .then((stations) => res.json({ stations }))
    .catch(next);
});

adminStationsRouter.post('/', (req, res, next) => {
  createStation(req.body ?? {})
    .then((station) => res.status(201).json({ station }))
    .catch(next);
});

adminStationsRouter.patch('/:code', (req, res, next) => {
  updateStation(req.params.code, req.body ?? {})
    .then((station) => res.json({ station }))
    .catch(next);
});

adminStationsRouter.delete('/:code', (req, res, next) => {
  deleteStation(req.params.code)
    .then(({ code }) => res.json({ ok: true, code }))
    .catch(next);
});
