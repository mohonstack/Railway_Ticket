/**
 * ══════════════════════════════════════════════════════════════════════
 *  MOCK / SANDBOX PAYMENT ADAPTER — NOT A REAL PAYMENT PROVIDER
 * ══════════════════════════════════════════════════════════════════════
 *
 * This project holds **no payment credentials** and is forbidden by
 * `AGENTS.md` from integrating bKash, Nagad, SSLCommerz or any other real
 * gateway. The shape below is *our own* tiny provider interface
 * (`charge → verify`, docs/ARCHITECTURE.md §8). It deliberately does **not**
 * imitate any real provider's API — inventing one would be dishonest.
 *
 * Everything is in-process and deterministic:
 *   • outcomes are driven by an explicit `simulation` directive
 *   • no network calls, no card data, no PII ever leave this file
 *   • transaction ids are prefixed `TEST-` (docs/DATABASE.md §3.9)
 *
 * Swapping in a real provider later means writing one more file that
 * implements this same interface — `bookings` and `payments` do not change.
 */
import crypto from 'node:crypto';
import { env } from '../../../config/env.js';

export const SIGNATURE_HEADER = 'x-webhook-signature';

/** Allowed simulation directives — the documented test-failure trigger. */
export const SIMULATIONS = Object.freeze(['success', 'failure', 'pending']);

/** In-memory sandbox ledger: providerRef → recorded result. */
const ledger = new Map();
/** In-memory idempotency map: key → providerRef (a replay recharges nothing). */
const byIdempotencyKey = new Map();

const hex = (buf) => buf.toString('hex');

/** Constant-time comparison that tolerates length mismatches. */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function newProviderRef() {
  return `SANDBOX-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
}

function newTransactionId() {
  return `TEST-${crypto.randomInt(100000, 999999)}`;
}

/** Turn a simulation directive into a provider-side result. */
function simulate(simulation, now) {
  const directive = SIMULATIONS.includes(simulation) ? simulation : 'success';
  if (directive === 'failure') {
    return { status: 'FAILED', transactionId: newTransactionId(), error: 'simulated decline', expiresAt: null };
  }
  if (directive === 'pending') {
    return {
      status: 'PENDING',
      transactionId: null,
      error: null,
      expiresAt: new Date(now.getTime() + env.paymentPendingTtlMs),
    };
  }
  return { status: 'PAID', transactionId: newTransactionId(), error: null, expiresAt: null };
}

export const mockSandboxProvider = {
  name: 'mock-sandbox',
  mode: 'sandbox',
  isMock: true,

  /**
   * Take a payment. Idempotent on `idempotencyKey`: replaying the same key
   * returns the original reference instead of opening a second charge.
   */
  async charge({ bookingId, amount, currency = 'BDT', method, simulation, idempotencyKey } = {}) {
    if (idempotencyKey && byIdempotencyKey.has(idempotencyKey)) {
      const existing = ledger.get(byIdempotencyKey.get(idempotencyKey));
      return { ...existing, replayed: true };
    }

    const now = new Date();
    const outcome = simulate(simulation, now);
    const record = {
      providerRef: newProviderRef(),
      bookingId: String(bookingId),
      amount,
      currency,
      method,
      status: outcome.status,
      transactionId: outcome.transactionId,
      error: outcome.error,
      expiresAt: outcome.expiresAt,
      chargedAt: now,
    };

    ledger.set(record.providerRef, record);
    if (idempotencyKey) byIdempotencyKey.set(idempotencyKey, record.providerRef);

    return { ...record, replayed: false };
  },

  /**
   * Authoritative server-side lookup — the ONLY thing that decides whether
   * a payment counts as settled. The browser's opinion is never consulted.
   * Returns `null` for an unknown reference (e.g. after a sandbox restart).
   */
  async verify({ providerRef } = {}) {
    if (!providerRef) return null;
    const record = ledger.get(providerRef);
    if (!record) return null;
    return {
      providerRef: record.providerRef,
      status: record.status,
      transactionId: record.transactionId,
      error: record.error,
      expiresAt: record.expiresAt,
    };
  },

  /** Advance a PENDING sandbox payment — used by tests and the mock UI. */
  async resolve({ providerRef, status, error = null } = {}) {
    const record = ledger.get(providerRef);
    if (!record) return null;
    if (record.status !== 'PENDING') return { ...record };
    record.status = status === 'PAID' ? 'PAID' : 'FAILED';
    record.transactionId = record.transactionId ?? newTransactionId();
    record.error = record.status === 'FAILED' ? (error ?? 'simulated decline') : null;
    record.expiresAt = null;
    return { ...record };
  },

  /** HMAC-SHA256 over the RAW request body. */
  sign(rawBody) {
    return hex(crypto.createHmac('sha256', env.paymentWebhookSecret).update(rawBody).digest());
  },

  /** Timing-safe signature check — requirement 4. */
  verifySignature(rawBody, signature) {
    if (!rawBody || !signature) return false;
    const provided = String(signature).replace(/^sha256=/i, '').trim();
    if (!/^[0-9a-f]+$/i.test(provided)) return false;
    const expected = this.sign(rawBody);
    if (provided.length !== expected.length) return false;
    return safeEqual(provided.toLowerCase(), expected);
  },

  /**
   * Build a signed webhook delivery — used by tests to simulate the
   * provider calling back. The payload shape is this mock's own.
   */
  buildWebhook({ providerRef, status, transactionId = null, error = null } = {}) {
    const body = Buffer.from(
      JSON.stringify({
        event: status === 'PAID' ? 'payment.settled' : 'payment.failed',
        data: { providerRef, status, transactionId, error },
        timestamp: new Date().toISOString(),
      }),
      'utf8',
    );
    return { body, signature: this.sign(body) };
  },

  /** Test-only: wipe the sandbox ledger. */
  _reset() {
    ledger.clear();
    byIdempotencyKey.clear();
  },

  /** Test-only: inspect the sandbox ledger. */
  _ledger() {
    return ledger;
  },
};
