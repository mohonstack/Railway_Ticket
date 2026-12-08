import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.js';
import { listUsers, login, me, register, updateUser } from './service.js';

/**
 * Auth transport (ARCHITECTURE §4): `POST /auth/register`,
 * `POST /auth/login`, `GET /auth/me`. Input shaping only — the rules
 * live in the service. Every response is `{ token, user }` / `{ user }`;
 * failures flow to the central handler as `{ error }`.
 */
export const authRouter = Router();

authRouter.post('/register', (req, res, next) => {
  register(req.body ?? {})
    .then((out) => res.status(201).json(out))
    .catch(next);
});

authRouter.post('/login', (req, res, next) => {
  login(req.body ?? {})
    .then((out) => res.json(out))
    .catch(next);
});

authRouter.get('/me', requireAuth, (req, res, next) => {
  me(req.actor)
    .then((user) => res.json({ user }))
    .catch(next);
});

/**
 * User management: `GET /admin/users`, `PATCH /admin/users/:id`
 * (mounted at `/admin/users` in routes/index.js). Lives with auth because
 * auth owns the `users` collection — the admin module never writes it.
 * Router-level `requireAdmin`: no identity → 401, non-admin → 403.
 */
export const adminUsersRouter = Router();

adminUsersRouter.use(requireAdmin);

adminUsersRouter.get('/', (req, res, next) => {
  listUsers()
    .then((data) => res.json(data))
    .catch(next);
});

adminUsersRouter.patch('/:id', (req, res, next) => {
  updateUser(req.params.id, req.body ?? {}, req.actor)
    .then((user) => res.json({ user }))
    .catch(next);
});
