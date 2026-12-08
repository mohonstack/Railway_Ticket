import { Router } from 'express';
import { optionalAuth } from '../../middleware/auth.js';
import {
  cancelBooking,
  createBooking,
  getBookingDetails,
  listBookings,
} from './service.js';

/**
 * Bookings HTTP surface (ARCHITECTURE §2): creation, e-ticket details,
 * cancellation with the tiered refund, and history. Input shaping only —
 * the rules live in the service, so every failure flows through the
 * central `{ error }` contract with its status code (ARCHITECTURE §6).
 *
 * Ownership for guests is PNR + phone (ARCHITECTURE §4): passed as
 * `?phone=` on reads and `{ phone }` on cancel; a signed-in token
 * (`optionalAuth`) works instead or as well. Neither → 400 (the client
 * prompts for the phone), a mismatched identity → 403, unknown PNR → 404.
 *
 * Mounted at `/bookings` alongside `payments`' `bookingPaymentRouter`
 * (`POST /:pnr/pay`, `GET /:pnr/payment`) — no path collides with these.
 */
export const bookingsRouter = Router();

bookingsRouter.post('/', optionalAuth, (req, res, next) => {
  createBooking(req.body ?? {}, req.actor ?? null)
    .then((booking) => res.status(201).json({ booking }))
    .catch(next);
});

bookingsRouter.get('/:pnr', optionalAuth, (req, res, next) => {
  const phone =
    typeof req.query.phone === 'string' && req.query.phone ? req.query.phone.trim() : null;
  getBookingDetails({ pnr: req.params.pnr, phone, actor: req.actor ?? null })
    .then((booking) => res.json({ booking }))
    .catch(next);
});

bookingsRouter.post('/:pnr/cancel', optionalAuth, (req, res, next) => {
  const body = req.body ?? {};
  const phone = typeof body.phone === 'string' && body.phone ? body.phone.trim() : null;
  cancelBooking({ pnr: req.params.pnr, phone, actor: req.actor ?? null })
    .then((result) => res.json(result))
    .catch(next);
});

/**
 * History — mounted at `/me` (`GET /me/bookings`): signed-in callers see
 * their account's bookings, guests pass `?phone=` (the guest ownership
 * proof). No identity → 401, which the account page already treats as
 * "redirect to login".
 */
export const meRouter = Router();

meRouter.get('/bookings', optionalAuth, (req, res, next) => {
  const phone =
    typeof req.query.phone === 'string' && req.query.phone ? req.query.phone.trim() : null;
  listBookings({ actor: req.actor ?? null, phone })
    .then((bookings) => res.json({ bookings }))
    .catch(next);
});
