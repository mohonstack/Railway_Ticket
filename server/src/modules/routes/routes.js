import { Router } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { createRoute, deleteRoute, listRoutes, updateRoute } from './service.js';

/**
 * Admin transport: `GET /admin/routes`, `POST /admin/routes`,
 * `PATCH /admin/routes/:code`, `DELETE /admin/routes/:code`.
 * Router-level `requireAdmin` — 401 with no identity, 403 for a non-admin
 * token (ARCHITECTURE §4/§7). Rules live in `service.js`.
 */
export const adminRoutesRouter = Router();

adminRoutesRouter.use(requireAdmin);

adminRoutesRouter.get('/', (req, res, next) => {
  listRoutes()
    .then((data) => res.json(data))
    .catch(next);
});

adminRoutesRouter.post('/', (req, res, next) => {
  createRoute(req.body ?? {})
    .then((route) => res.status(201).json({ route }))
    .catch(next);
});

adminRoutesRouter.patch('/:code', (req, res, next) => {
  updateRoute(req.params.code, req.body ?? {})
    .then((route) => res.json({ route }))
    .catch(next);
});

adminRoutesRouter.delete('/:code', (req, res, next) => {
  deleteRoute(req.params.code)
    .then(({ code }) => res.json({ ok: true, code }))
    .catch(next);
});
