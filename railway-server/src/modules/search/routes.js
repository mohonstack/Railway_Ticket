import { Router } from 'express';
import { searchTrains } from './service.js';

export const searchRouter = Router();

/**
 * GET /api/search?from=DHK&to=CTG&date=2026-12-10
 * Public, read-only. Validation lives in the service so every failure flows
 * through the central `{ error }` contract with its status code.
 */
searchRouter.get('/', (req, res, next) => {
  searchTrains(req.query)
    .then((payload) => res.json(payload))
    .catch(next);
});
