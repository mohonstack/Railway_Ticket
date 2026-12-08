import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import {
  initiatePayment,
  getPaymentForBooking,
  handleWebhook,
} from './service.js';

/**
 * HTTP surface for payments (docs/ARCHITECTURE.md §2).
 *
 * `bookingPaymentRouter` is mounted at `/bookings` because the documented
 * endpoint is `POST /bookings/:pnr/pay`; `paymentsRouter` is mounted at
 * `/payments` for the provider callback. Two mounts keep each path readable
 * in `src/routes/index.js` while both stay owned by this module.
 *
 * Validation lives in the service so every failure flows through the
 * central `{ error }` contract with its status code (ARCHITECTURE §6).
 */

/** Project a payment + booking into the response body (no card data exists). */
function present({ payment, booking, outcome, ...flags }) {
  return {
    outcome,
    alreadySettled: Boolean(flags.alreadySettled),
    duplicate: Boolean(flags.duplicate),
    alreadyPending: Boolean(flags.alreadyPending),
    pnr: booking.pnr,
    booking: {
      pnr: booking.pnr,
      status: booking.status,
      expiresAt: booking.expiresAt,
    },
    payment: {
      id: payment._id,
      status: payment.status,
      amount: payment.amount,
      currency: payment.currency,
      method: payment.method,
      transactionId: payment.transactionId,
      paidAt: payment.paidAt,
      expiresAt: payment.expiresAt,
      lastError: payment.lastError,
      attemptCount: payment.attempts?.length ?? 0,
    },
  };
}

/** Mounted at `/bookings` → `/api/bookings/:pnr/…` */
export const bookingPaymentRouter = Router();

/**
 * POST /api/bookings/:pnr/pay
 * Body: { method: "bkash_test" | "card_test", simulation?: "success"|"failure"|"pending" }
 * Header (optional): Idempotency-Key: <opaque>
 *
 * Returns 200 with the payment outcome — including FAILED, which is a
 * domain outcome and NOT an error (ARCHITECTURE §6), so the UI can offer a
 * retry. Never accepts a client-declared success.
 */
bookingPaymentRouter.post('/:pnr/pay', requireAuth, (req, res, next) => {
  const body = req.body ?? {};
  initiatePayment({
    pnr: req.params.pnr,
    actor: req.actor,
    method: body.method,
    simulation: body.simulation,
    idempotencyKey: req.get('idempotency-key') ?? body.idempotencyKey,
  })
    .then((result) => res.json(present(result)))
    .catch(next);
});

/** GET /api/bookings/:pnr/payment — poll a PENDING attempt (or read a settled one). */
bookingPaymentRouter.get('/:pnr/payment', requireAuth, (req, res, next) => {
  getPaymentForBooking({ pnr: req.params.pnr, actor: req.actor })
    .then((result) => res.json(present(result)))
    .catch(next);
});

/** Mounted at `/payments` → `/api/payments/…` */
export const paymentsRouter = Router();

/**
 * POST /api/payments/webhook
 *
 * Authenticated by an HMAC-SHA256 signature over the RAW request body
 * (`x-webhook-signature`), not by a user token: the caller is the provider.
 * A bad signature is a 401; a re-delivery is an idempotent 200.
 */
paymentsRouter.post('/webhook', (req, res, next) => {
  handleWebhook({
    rawBody: req.rawBody ?? null,
    signature: req.get('x-webhook-signature'),
  })
    .then((result) =>
      res.json({
        received: true,
        duplicate: Boolean(result.duplicate),
        outcome: result.outcome,
        pnr: result.booking.pnr,
      }),
    )
    .catch(next);
});
