import { Router } from 'express';
import { optionalAuth } from '../../middleware/auth.js';
import { env } from '../../config/env.js';
import {
  initiatePayment,
  getPaymentForBooking,
  handleWebhook,
  handleSslcommerzCallback,
  getPaymentConfig,
} from './service.js';

/**
 * HTTP surface for payments (docs/ARCHITECTURE.md §2).
 *
 * `bookingPaymentRouter` is mounted at `/bookings` because the documented
 * endpoint is `POST /bookings/:pnr/pay`; `paymentsRouter` is mounted at
 * `/payments` for provider metadata and callbacks (mock webhook, SSLCommerz
 * redirect + IPN callbacks). Two mounts keep each path readable in
 * `src/routes/index.js` while both stay owned by this module.
 *
 * Validation lives in the service so every failure flows through the
 * central `{ error }` contract with its status code (ARCHITECTURE §6).
 */

/** Project a payment + booking into the response body (no card data exists). */
function present({ payment, booking, outcome, ...flags }) {
  const redirectUrl =
    flags.redirectUrl ?? (payment?.status === 'PENDING' ? payment?.redirectUrl : null);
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
    ...(redirectUrl ? { redirectUrl } : {}),
  };
}

/** Mounted at `/bookings` → `/api/bookings/:pnr/…` */
export const bookingPaymentRouter = Router();

/**
 * POST /api/bookings/:pnr/pay
 * Body: { method: <provider method>, phone?: <booking phone>, simulation?: ... }
 *   mock-sandbox methods: "bkash_test" | "card_test" (+ optional simulation)
 *   sslcommerz method:    "sslcommerz"            (returns `redirectUrl`)
 * Ownership: signed-in owner/admin token OR the booking's phone number
 * (guest flow, same rule as lookup/cancel). No proof → 401, wrong phone → 403.
 * Header (optional): Idempotency-Key: <opaque>
 *
 * Returns 200 with the payment outcome — including FAILED, which is a
 * domain outcome and NOT an error (ARCHITECTURE §6), so the UI can offer a
 * retry. For hosted checkout the result is PENDING plus `redirectUrl`; the
 * browser is sent there and the gateway callbacks settle it server-side.
 * Never accepts a client-declared success.
 */
bookingPaymentRouter.post('/:pnr/pay', optionalAuth, (req, res, next) => {
  const body = req.body ?? {};
  const phone = typeof body.phone === 'string' && body.phone ? body.phone.trim() : null;
  initiatePayment({
    pnr: req.params.pnr,
    actor: req.actor ?? null,
    phone,
    method: body.method,
    simulation: body.simulation,
    idempotencyKey: req.get('idempotency-key') ?? body.idempotencyKey,
  })
    .then((result) => res.json(present(result)))
    .catch(next);
});

/** GET /api/bookings/:pnr/payment?phone=… — poll a PENDING attempt (or read a settled one). */
bookingPaymentRouter.get('/:pnr/payment', optionalAuth, (req, res, next) => {
  const phone = typeof req.query.phone === 'string' && req.query.phone ? req.query.phone.trim() : null;
  getPaymentForBooking({ pnr: req.params.pnr, actor: req.actor ?? null, phone })
    .then((result) => res.json(present(result)))
    .catch(next);
});

/** Mounted at `/payments` → `/api/payments/…` */
export const paymentsRouter = Router();

/** GET /api/payments/config — public, secret-free provider metadata for the pay page. */
paymentsRouter.get('/config', (_req, res) => {
  res.json(getPaymentConfig());
});

/**
 * POST /api/payments/webhook
 *
 * The mock provider's webhook: authenticated by an HMAC-SHA256 signature
 * over the RAW request body (`x-webhook-signature`), not by a user token.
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

/**
 * Where the browser lands after an SSLCommerz callback. One page per
 * outcome (`/payment/success`, `/payment/fail`, `/payment/cancel`); the
 * `pending` (validator outage) and unknown states keep the generic
 * `/payment/result` page. The origin comes from the server's own CORS
 * allowlist (never from the request), so this can never become an open
 * redirect. The `status` param is kept on every URL for compatibility.
 */
const CLIENT_RESULT_PAGES = Object.freeze({
  paid: '/payment/success',
  failed: '/payment/fail',
  cancelled: '/payment/cancel',
  pending: '/payment/result',
});

function clientResultUrl({ status, booking = null }) {
  const page = CLIENT_RESULT_PAGES[status] ?? '/payment/result';
  const params = new URLSearchParams({ status });
  if (booking?.pnr) params.set('pnr', booking.pnr);
  if (booking?.phone) params.set('phone', booking.phone);
  return `${env.corsOrigins[0]}${page}?${params.toString()}`;
}

/**
 * POST (form-urlencoded) callbacks from SSLCommerz:
 *   /sslcommerz/success · /sslcommerz/fail · /sslcommerz/cancel
 * The browser is redirected (303) to the client result page with the
 * authoritative outcome. Validation/settlement happens server-side first.
 *
 * POST /api/payments/sslcommerz/ipn — server-to-server notification; runs
 * the same validation and answers JSON (never redirects).
 */
function sslcommerzCallback(type) {
  return (req, res, next) => {
    const body = { ...(req.query ?? {}), ...(req.body ?? {}) };
    if (type === 'ipn') {
      handleSslcommerzCallback({ type, body })
        .then((result) =>
          res.json({
            received: true,
            duplicate: Boolean(result.duplicate),
            outcome: result.outcome,
            pnr: result.booking?.pnr ?? null,
          }),
        )
        .catch(next);
      return;
    }

    handleSslcommerzCallback({ type, body })
      .then((result) => {
        let status = 'failed';
        if (result.outcome === 'PAID') status = 'paid';
        else if (result.outcome === 'PENDING') status = 'pending';
        else if (type === 'cancel') status = 'cancelled';
        res.redirect(303, clientResultUrl({ status, booking: result.booking }));
      })
      .catch((err) => {
        // Browser-facing callback: never dump JSON at the customer. Known
        // failures (unknown transaction, invalid validation) land on the
        // generic failed result page; unexpected 5xx go to the error handler.
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        if (statusCode >= 500) {
          next(err);
          return;
        }
        res.redirect(303, clientResultUrl({ status: type === 'cancel' ? 'cancelled' : 'failed' }));
      });
  };
}

for (const type of ['success', 'fail', 'cancel']) {
  // SSLCommerz posts the customer back with form-urlencoded data; GET is
  // accepted too for manual/sandbox redirects carrying the same query fields.
  paymentsRouter.get(`/sslcommerz/${type}`, sslcommerzCallback(type));
  paymentsRouter.post(`/sslcommerz/${type}`, sslcommerzCallback(type));
}
paymentsRouter.post('/sslcommerz/ipn', sslcommerzCallback('ipn'));
