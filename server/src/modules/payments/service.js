/**
 * Payments service — orchestration only.
 *
 * Provider-specific behaviour lives behind `provider/index.js`; this file
 * never knows how a charge is made, only how to ask for one, **verify the
 * result server-side**, and persist it safely.
 *
 * Rules enforced here (requirements 1–10):
 *   • the browser never reports a payment outcome — every result comes from
 *     `provider.verify()` (validated server-to-server) or a HMAC-signed
 *     webhook;
 *   • the gateway call happens OUTSIDE any transaction (DATABASE §8);
 *   • booking + payment + seats flip together in ONE transaction, and only
 *     after the payment is verified (requirements 3 & 7);
 *   • the settlement write is conditional, so a replay or a concurrent
 *     duplicate can never confirm twice (requirements 5 & 6);
 *   • a gateway decline/unreachable session is a 200 domain outcome, not an
 *     HTTP error (ARCHITECTURE §6), so the UI can offer a retry;
 *   • no card data is accepted or stored anywhere: the mock provider accepts
 *     only `bkash_test` / `card_test`, and SSLCommerz hosts the card form on
 *     its own page (we only ever see a validated transaction reference).
 */
import { collections } from '../../models/index.js';
import { PAYMENT_METHODS as ACCEPTED_METHODS } from '../../models/payment.js';
import { env } from '../../config/env.js';
import { insertDoc } from '../../utils/documents.js';
import { badRequest, notFound, conflict, unauthorized } from '../../utils/httpError.js';
import { withTransaction } from '../../utils/transaction.js';
import * as bookings from '../bookings/index.js';
import { getPaymentProvider } from './provider/index.js';

/** The only accepted method tokens (AGENTS.md — no real instruments). */
export const PAYMENT_METHODS = Object.freeze([...ACCEPTED_METHODS]);

/** Sandbox-only outcome triggers; `success` is the default. */
export const SIMULATIONS = Object.freeze(['success', 'failure', 'pending']);

const SETTLED = new Set(['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED']);
const FAILED = 'FAILED';
const PENDING = 'PENDING';

const isTimedOut = (payment) =>
  payment.status === PENDING &&
  payment.expiresAt instanceof Date &&
  payment.expiresAt.getTime() <= Date.now();

/**
 * Ownership proof for payment: the booking phone (guest flow, same rule as
 * lookup/cancel) or the authenticated actor (owner/admin). No proof at all
 * stays `null`, which `assertBookingOwnership` turns into a 401.
 */
function paymentActor({ actor, phone } = {}) {
  const trimmed = typeof phone === 'string' ? phone.trim() : '';
  if (trimmed) return { phone: trimmed };
  return actor ?? null;
}

function normaliseKey(key) {
  if (key === undefined || key === null || key === '') return null;
  const value = String(key).trim();
  if (value.length > 128) throw badRequest('Idempotency-Key must be 128 characters or fewer.');
  return value;
}

/* ─────────────────────── persistence helpers ─────────────────────── */

/** One payment per booking — created lazily, enforced by a unique index. */
async function ensurePayment(booking, { method, idempotencyKey }) {
  const existing = await collections.payments.findOne({ bookingId: booking._id });
  if (existing) return existing;

  try {
    return await insertDoc(collections.payments, {
      bookingId: booking._id,
      // Payer identity copied from the booking (null for guest bookings —
      // docs/DATABASE.md §3.9); kept on the payment for the audit trail.
      userId: booking.userId ?? null,
      amount: booking.totalFare,
      currency: booking.currency || 'BDT',
      method,
      status: PENDING,
      transactionId: null,
      providerRef: null,
      redirectUrl: null,
      attempts: [],
      refundAmount: 0,
      refundedAt: null,
      paidAt: null,
      expiresAt: null,
      idempotencyKey,
      lastError: null,
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // Two concurrent first payments, or the key belongs to another booking.
    const raced = await collections.payments.findOne({ bookingId: booking._id });
    if (raced) return raced;
    throw conflict('That Idempotency-Key has already been used for a different booking.');
  }
}

/** Attach this attempt's key; a key owned by another booking is a 409. */
async function rememberIdempotencyKey(payment, idempotencyKey) {
  if (!idempotencyKey || payment.idempotencyKey === idempotencyKey) return payment;
  try {
    return await collections.payments.findOneAndUpdate(
      { _id: payment._id },
      { $set: { idempotencyKey, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
    throw conflict('That Idempotency-Key has already been used for a different booking.');
  }
}

const attempt = (payment, status, { transactionId = null, error = null, at = new Date() } = {}) => ({
  at,
  method: payment.method,
  status,
  transactionId,
  error,
});

/** A PENDING attempt past its deadline becomes a FAILED timeout. */
async function recordTimeout(payment) {
  return collections.payments.findOneAndUpdate(
    { _id: payment._id, status: PENDING },
    {
      $set: {
        status: FAILED,
        lastError: 'payment timeout',
        expiresAt: null,
        redirectUrl: null,
        updatedAt: new Date(),
      },
      $push: { attempts: attempt(payment, FAILED, { error: 'payment timeout' }) },
    },
    { returnDocument: 'after' },
  );
}

/* ─────────────────────── outcome handling ─────────────────────── */

/**
 * THE confirmation transaction (DATABASE §8): payment PAID → booking BOOKED
 * → seats CONFIRMED, as one atomic unit, and only because the provider said
 * so. The conditional update on `status` is the duplicate-confirmation
 * guard: exactly one caller can ever move a payment to PAID.
 */
async function settlePayment({ payment, booking, result, actor }) {
  const transactionId = result.transactionId ?? payment.transactionId ?? null;

  const outcome = await withTransaction(async (session) => {
    const paid = await collections.payments.findOneAndUpdate(
      { _id: payment._id, status: { $in: [PENDING, FAILED] } },
      {
        $set: {
          status: 'PAID',
          transactionId,
          providerRef: result.providerRef ?? payment.providerRef,
          paidAt: new Date(),
          expiresAt: null,
          redirectUrl: null,
          lastError: null,
          updatedAt: new Date(),
        },
        $push: { attempts: attempt(payment, 'PAID', { transactionId }) },
      },
      { session, returnDocument: 'after' },
    );

    // Already settled by a concurrent or earlier call — write nothing else.
    if (!paid) return { duplicate: true };

    // Booking status is owned by the bookings service (ARCHITECTURE §3).
    const booked = await bookings.markPaid(booking._id, { paymentId: paid._id, session });
    if (!booked) throw conflict('This booking can no longer be paid.');

    await bookings.confirmSeats(booking._id, { session, actor });
    return { duplicate: false, payment: paid };
  });

  if (outcome.duplicate) {
    const fresh = await collections.payments.findOne({ _id: payment._id });
    const freshBooking = await bookings.loadById(booking._id);
    return { outcome: fresh.status, payment: fresh, booking: freshBooking, duplicate: true };
  }

  const freshBooking = await bookings.loadById(booking._id);
  return { outcome: 'PAID', payment: outcome.payment, booking: freshBooking };
}

/** Simulated decline: record it, leave the booking PENDING_PAYMENT (§5). */
async function recordFailure({ payment, booking, result }) {
  const error = result.error || 'payment failed';
  const updated = await collections.payments.findOneAndUpdate(
    { _id: payment._id, status: { $in: [PENDING, FAILED] } },
    {
      $set: {
        status: FAILED,
        lastError: error,
        expiresAt: null,
        redirectUrl: null,
        providerRef: result.providerRef ?? payment.providerRef,
        transactionId: result.transactionId ?? payment.transactionId ?? null,
        updatedAt: new Date(),
      },
      $push: { attempts: attempt(payment, FAILED, { transactionId: result.transactionId, error }) },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    const fresh = await collections.payments.findOne({ _id: payment._id });
    return { outcome: fresh.status, payment: fresh, booking, duplicate: SETTLED.has(fresh.status) };
  }
  // Booking deliberately untouched → seats stay held, retry allowed.
  return { outcome: FAILED, payment: updated, booking };
}

/** Not yet resolved: remember it and let the client poll or await a webhook. */
async function recordPending({ payment, booking, result }) {
  const expiresAt =
    result.expiresAt ?? new Date(Date.now() + env.paymentPendingTtlMs);
  const updated = await collections.payments.findOneAndUpdate(
    { _id: payment._id, status: { $in: [PENDING, FAILED] } },
    {
      $set: {
        status: PENDING,
        providerRef: result.providerRef ?? payment.providerRef,
        redirectUrl: result.redirectUrl ?? null,
        expiresAt,
        lastError: result.error ?? null,
        updatedAt: new Date(),
      },
      $push: { attempts: attempt(payment, PENDING) },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    const fresh = await collections.payments.findOne({ _id: payment._id });
    return { outcome: fresh.status, payment: fresh, booking, duplicate: SETTLED.has(fresh.status) };
  }
  return {
    outcome: PENDING,
    payment: updated,
    booking,
    ...(updated.redirectUrl ? { redirectUrl: updated.redirectUrl } : {}),
  };
}

/** Route a verified provider result to the right persistence path. */
async function applyResult({ payment, booking, result, actor }) {
  if (result.status === 'PAID') return settlePayment({ payment, booking, result, actor });
  if (result.status === FAILED) return recordFailure({ payment, booking, result });
  if (result.status === PENDING) return recordPending({ payment, booking, result });
  throw badRequest('Provider returned an unknown payment status.');
}

/* ─────────────────────── public API ─────────────────────── */

/**
 * `POST /bookings/:pnr/pay` (requirement 1).
 *
 * Charge → verify → persist. The client supplies only *how* to pay and an
 * optional sandbox directive; it never supplies an outcome.
 */
export async function initiatePayment({ pnr, actor, phone, method, simulation, idempotencyKey } = {}) {
  const provider = getPaymentProvider();
  if (!provider.methods.includes(method)) {
    throw badRequest(`method must be one of: ${provider.methods.join(', ')}.`);
  }
  const hasSimulation = simulation !== undefined && simulation !== null;
  if (hasSimulation && !provider.supportsSimulation) {
    throw badRequest('simulation is only supported by the mock-sandbox provider.');
  }
  if (hasSimulation && !SIMULATIONS.includes(simulation)) {
    throw badRequest(`simulation must be one of: ${SIMULATIONS.join(', ')}.`);
  }
  const key = normaliseKey(idempotencyKey);
  const owner = paymentActor({ actor, phone });

  // Ownership first — a stranger can never learn a booking's payment state.
  const owned = await bookings.getOwnedBooking(pnr, owner);
  const existing = await collections.payments.findOne({ bookingId: owned._id });

  // Idempotent replay (requirement 5): the booking is already paid AND this
  // is provably the same request — hand the result straight back and open no
  // second charge. A different Idempotency-Key is a new request for something
  // already done → 409, never a silent second confirmation (requirement 6).
  if (existing && SETTLED.has(existing.status) && owned.status === 'BOOKED') {
    const sameKey = (key ?? null) === (existing.idempotencyKey ?? null);
    if (!sameKey) throw conflict('This booking has already been paid.');
    return { outcome: existing.status, payment: existing, booking: owned, alreadySettled: true };
  }

  // Full payability gate: state machine, seat-hold liveness, departure
  // cutoff — all bookings-owned checks (ARCHITECTURE §3).
  const booking = await bookings.getPayableBooking(pnr, owner);

  let payment = existing ?? (await ensurePayment(booking, { method, idempotencyKey: key }));

  // Settled between the two reads above — same idempotent answer, no charge.
  if (SETTLED.has(payment.status)) {
    const sameKey = (key ?? null) === (payment.idempotencyKey ?? null);
    if (!sameKey) throw conflict('This booking has already been paid.');
    return { outcome: payment.status, payment, booking, alreadySettled: true };
  }

  payment = (await rememberIdempotencyKey(payment, key)) ?? payment;

  // In-flight attempt: verify it server-side before doing anything else.
  if (payment.status === PENDING && payment.providerRef) {
    if (provider.flow === 'redirect') {
      // Hosted checkout: an unexpired session with its redirect URL is
      // reused — opening another session would duplicate the charge.
      if (!isTimedOut(payment) && payment.redirectUrl) {
        return {
          outcome: PENDING,
          payment,
          booking,
          alreadyPending: true,
          redirectUrl: payment.redirectUrl,
        };
      }
    } else {
      const known = await provider.verify({ providerRef: payment.providerRef });
      if (known && known.status === PENDING && !isTimedOut(payment)) {
        return { outcome: PENDING, payment, booking, alreadyPending: true };
      }
      if (known && known.status !== PENDING) {
        return applyResult({ payment, booking, result: known, actor: owner });
      }
      // Unknown to the provider (sandbox restarted) → fall through and re-charge.
    }
  }

  // A PENDING attempt past its deadline is a timeout (requirement 9).
  if (payment.status === PENDING && isTimedOut(payment)) {
    const timedOut = await recordTimeout(payment);
    if (!timedOut) {
      const fresh = await collections.payments.findOne({ _id: payment._id });
      if (SETTLED.has(fresh.status)) {
        return { outcome: fresh.status, payment: fresh, booking, alreadySettled: true };
      }
      payment = fresh;
    } else {
      payment = timedOut;
    }
  }

  // A fresh charge must reflect THIS attempt's method — a retry may switch
  // from `card_test` to `bkash_test` (DATABASE §3.9 example). In-flight and
  // settled payments keep the method their own attempt was made with.
  if (payment.method !== method) {
    const remethoded = await collections.payments.findOneAndUpdate(
      { _id: payment._id, status: { $in: [PENDING, FAILED] } },
      { $set: { method, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (remethoded) payment = remethoded;
  }

  // ── Gateway call: deliberately OUTSIDE any transaction (DATABASE §8). ──
  const result = await provider.charge({
    bookingId: booking._id,
    booking,
    amount: payment.amount,
    currency: payment.currency,
    method: payment.method,
    simulation: provider.supportsSimulation ? (simulation ?? undefined) : undefined,
    idempotencyKey: key ?? undefined,
  });

  return applyResult({ payment, booking, result, actor: owner });
}

/**
 * `GET /bookings/:pnr/payment` — status polling for a PENDING attempt.
 * Re-verifies with the provider, so a resolved sandbox payment settles here
 * even if the webhook never arrived.
 */
export async function getPaymentForBooking({ pnr, actor, phone } = {}) {
  const owner = paymentActor({ actor, phone });
  const booking = await bookings.getOwnedBooking(pnr, owner);
  const payment = await collections.payments.findOne({ bookingId: booking._id });
  if (!payment) throw notFound('No payment has been started for this booking.');

  if (SETTLED.has(payment.status)) {
    return { outcome: payment.status, payment, booking, alreadySettled: true };
  }

  const provider = getPaymentProvider();
  if (payment.providerRef) {
    const known = await provider.verify({ providerRef: payment.providerRef });
    if (known && known.status !== PENDING) {
      return applyResult({ payment, booking, result: known, actor: owner });
    }
  }

  if (isTimedOut(payment)) {
    const timedOut = await recordTimeout(payment);
    if (timedOut) return { outcome: FAILED, payment: timedOut, booking };
    const fresh = await collections.payments.findOne({ _id: payment._id });
    return { outcome: fresh.status, payment: fresh, booking, duplicate: SETTLED.has(fresh.status) };
  }

  return { outcome: payment.status, payment, booking };
}

/**
 * `POST /payments/webhook` — provider → server (requirements 4 & 5).
 *
 * 1. HMAC signature over the RAW body is checked first (401 on mismatch).
 * 2. The payload is only a hint: `provider.verify()` is re-run and wins.
 * 3. Settlement is idempotent — a re-delivered webhook writes nothing.
 *
 * The caller here is the provider (server-to-server), so the actor is the
 * admin role; the signature, not a user token, is what authenticates it.
 */
export async function handleWebhook({ rawBody, signature } = {}) {
  const provider = getPaymentProvider();

  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    throw badRequest('Webhook requires the raw request body.');
  }
  if (typeof provider.verifySignature !== 'function') {
    throw badRequest(
      'The active payment provider does not accept signed webhooks; use its callback endpoints.',
    );
  }
  if (!provider.verifySignature(rawBody, signature)) {
    throw unauthorized('Invalid webhook signature.');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw badRequest('Malformed webhook payload.');
  }

  const data = payload?.data ?? {};
  const providerRef = data.providerRef;
  if (!providerRef || typeof providerRef !== 'string') {
    throw badRequest('Webhook is missing data.providerRef.');
  }

  const payment = await collections.payments.findOne({ providerRef });
  if (!payment) throw notFound('No payment matches that provider reference.');
  if (SETTLED.has(payment.status)) {
    const booking = await bookings.loadById(payment.bookingId);
    return { outcome: payment.status, payment, booking, duplicate: true };
  }

  // Server-side re-verification — the signed payload never decides alone.
  const verified = await provider.verify({ providerRef });
  const result = verified ?? {
    providerRef,
    status: data.status,
    transactionId: data.transactionId ?? null,
    error: data.error ?? null,
  };
  if (!['PAID', 'FAILED', PENDING].includes(result.status)) {
    throw badRequest('Webhook carries an unknown payment status.');
  }

  const booking = await bookings.loadById(payment.bookingId);
  const actor = { role: 'admin' };

  if (booking.status !== 'PENDING_PAYMENT') {
    if (booking.status !== 'BOOKED') {
      throw conflict(`This booking is ${booking.status} and cannot be settled.`);
    }
    const fresh = await collections.payments.findOne({ _id: payment._id });
    return { outcome: fresh.status, payment: fresh, booking, duplicate: true };
  }

  return applyResult({ payment, booking, result, actor });
}

/**
 * Public provider metadata for the payment page — no secrets. Lets the
 * client render the right checkout UI (mock test methods + simulation
 * toggle, or the SSLCommerz hosted redirect) without a rebuild.
 */
export function getPaymentConfig() {
  const provider = getPaymentProvider();
  return {
    provider: provider.name,
    mode: provider.mode,
    flow: provider.flow,
    methods: [...provider.methods],
    supportsSimulation: Boolean(provider.supportsSimulation),
  };
}

/**
 * SSLCommerz browser + IPN callbacks (`POST /payments/sslcommerz/…`).
 *
 * `success` / `ipn` payloads are only hints: SSLCommerz's validator API is
 * called with `val_id` and must confirm tran_id, amount and currency before
 * the payment can settle. `fail` / `cancel` only record a failure on a
 * not-yet-settled attempt (booking + seat hold untouched → retry allowed).
 * Settled payments are never rewritten, so duplicate deliveries are no-ops.
 */
export async function handleSslcommerzCallback({ type, body } = {}) {
  if (!['success', 'fail', 'cancel', 'ipn'].includes(type)) {
    throw badRequest('Unknown SSLCommerz callback type.');
  }
  const provider = getPaymentProvider();
  if (provider.name !== 'sslcommerz') {
    throw notFound('SSLCommerz is not the active payment provider.');
  }

  const input = body && typeof body === 'object' ? body : {};
  const tranId = typeof input.tran_id === 'string' ? input.tran_id.trim() : '';
  if (!tranId) throw badRequest('Missing tran_id.');

  const payment = await collections.payments.findOne({ providerRef: tranId });
  if (!payment) throw notFound('Unknown payment transaction.');
  const booking = await bookings.loadById(payment.bookingId);
  if (!booking) throw notFound('Booking not found.');

  // A settled payment is final — a late fail/cancel/success replay writes
  // nothing. (A success callback after a recorded failure still settles.)
  if (SETTLED.has(payment.status)) {
    return { outcome: payment.status, payment, booking, duplicate: true };
  }

  if (type === 'fail' || type === 'cancel') {
    if (payment.status === FAILED) {
      return { outcome: FAILED, payment, booking, duplicate: true };
    }
    const error =
      type === 'cancel' ? 'Payment cancelled at SSLCommerz.' : 'Payment failed at SSLCommerz.';
    return applyResult({
      payment,
      booking,
      result: { providerRef: tranId, status: FAILED, transactionId: null, error, expiresAt: null },
      actor: { role: 'admin' },
    });
  }

  // success / ipn → authoritative validation API check before settlement.
  const valId = typeof input.val_id === 'string' ? input.val_id.trim() : '';
  if (!valId) throw badRequest('Missing val_id.');
  const verified = await provider.verify({
    providerRef: tranId,
    valId,
    amount: payment.amount,
    currency: payment.currency,
  });
  if (!verified) throw badRequest('SSLCommerz could not verify this payment.');
  return applyResult({ payment, booking, result: verified, actor: { role: 'admin' } });
}

/**
 * Sweep for requirement 9: PENDING attempts past `expiresAt` become FAILED
 * with reason `payment timeout`. Bookings keep their own hold deadline — a
 * timed-out payment does not by itself release seats, it only makes the
 * attempt retryable.
 */
export async function expireStalePayments({ now = new Date() } = {}) {
  const stale = await collections.payments.find({
    status: PENDING,
    expiresAt: { $ne: null, $lte: now },
  }).toArray();

  let expired = 0;
  for (const payment of stale) {
    const updated = await recordTimeout(payment);
    if (updated) expired += 1;
  }
  return { expired };
}
