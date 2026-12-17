/**
 * SSLCommerz hosted-checkout provider (docs/ARCHITECTURE.md §8).
 *
 * Flow (`flow: 'redirect'`):
 *   1. `charge()` opens a payment session via SSLCommerz's session API and
 *      returns the hosted `GatewayPageURL`; the browser is sent there and
 *      enters card/wallet details on SSLCommerz's own page.
 *   2. SSLCommerz POSTs the customer back to our `success` / `fail` /
 *      `cancel` callback URLs (derived from `BETTER_AUTH_URL`) and sends an
 *      `ipn` server-to-server notification.
 *   3. `verify()` is the ONLY thing allowed to confirm a payment: it calls
 *      SSLCommerz's validator API with the `val_id`, then checks status
 *      (`VALID` / `VALIDATED`), `tran_id`, amount and currency against the
 *      payment record before the service may settle it.
 *
 * Sandbox by default (`PAYMENT_MODE=sandbox` → sandbox.sslcommerz.com with
 * the shared `testbox` store unless overridden); live mode requires explicit
 * `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD` env values.
 *
 * No card data ever reaches this server or is persisted — SSLCommerz hosts
 * the payment page, and our payment document only stores `tran_id`
 * (`providerRef`) and the bank transaction id returned by validation.
 *
 * Uses the native `fetch` (Node 18+) instead of an SDK dependency: the API is
 * two documented form/GET endpoints and this keeps the provider trivially
 * testable against a local stub via `SSLCOMMERZ_BASE_URL` (non-production).
 */
import crypto from 'node:crypto';
import { env } from '../../../config/env.js';

const REQUEST_TIMEOUT_MS = 10_000;
const ACCEPTED_VALIDATION_STATUSES = new Set(['VALID', 'VALIDATED']);

/** Unique SSLCommerz `tran_id` — alphanumeric, generated per attempt. */
function newTranId() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RTB${stamp}${rand}`;
}

/** Serialize a flat object as application/x-www-form-urlencoded. */
function encodeFields(fields) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  return params.toString();
}

function failed(providerRef, error) {
  return {
    providerRef,
    status: 'FAILED',
    transactionId: null,
    error,
    expiresAt: null,
  };
}

/** Only allow redirects to SSLCommerz itself (or the pinned dev/test stub). */
function allowedGatewayUrl(rawValue) {
  let url;
  try {
    url = new URL(rawValue);
  } catch {
    return null;
  }
  const base = new URL(env.sslcommerzBaseUrl);
  const isSslcommerz = base.hostname === 'sslcommerz.com' || base.hostname.endsWith('.sslcommerz.com');
  const protocolOk = url.protocol === 'https:' || (base.protocol === 'http:' && url.protocol === 'http:');
  if (!protocolOk) return null;
  if (isSslcommerz) {
    const hostOk = url.hostname === base.hostname || url.hostname.endsWith('.sslcommerz.com');
    return hostOk ? url.href : null;
  }
  // Local stub / custom non-production base: pin strictly to the same origin.
  return url.origin === base.origin ? url.href : null;
}

/** Callback URLs SSLCommerz posts to (API origin from BETTER_AUTH_URL). */
function callbackUrls() {
  const apiBase = env.betterAuthUrl.replace(/\/+$/, '');
  return {
    successUrl: `${apiBase}/api/payments/sslcommerz/success`,
    failUrl: `${apiBase}/api/payments/sslcommerz/fail`,
    cancelUrl: `${apiBase}/api/payments/sslcommerz/cancel`,
    ipnUrl: `${apiBase}/api/payments/sslcommerz/ipn`,
  };
}

const trimReason = (value) =>
  typeof value === 'string' ? value.trim().slice(0, 200) : '';

export const sslcommerzProvider = {
  name: 'sslcommerz',
  mode: env.paymentMode,
  isMock: false,
  flow: 'redirect',
  supportsSimulation: false,
  methods: Object.freeze(['sslcommerz']),

  /**
   * Open a hosted-checkout session. Always resolves to a provider result:
   * network/API failures become a `FAILED` domain outcome (HTTP 200 with a
   * retryable payment), never an exception the UI cannot recover from.
   */
  async charge({ booking, amount, currency = 'BDT' } = {}) {
    const tranId = newTranId();
    if (!booking) return failed(tranId, 'SSLCommerz session requires a booking.');

    const passengerName =
      String(booking.passengers?.[0]?.name || 'Railway Passenger').trim() || 'Railway Passenger';
    const urls = callbackUrls();

    const fields = {
      store_id: env.sslcommerzStoreId,
      store_passwd: env.sslcommerzStorePassword,
      total_amount: Number(amount).toFixed(2),
      currency,
      tran_id: tranId,
      success_url: urls.successUrl,
      fail_url: urls.failUrl,
      cancel_url: urls.cancelUrl,
      ipn_url: urls.ipnUrl,
      shipping_method: 'NO',
      num_of_item: booking.passengers?.length || 1,
      product_name: `RailSathi train ticket ${booking.pnr}`,
      product_category: 'Travel',
      product_profile: 'general',
      cus_name: passengerName,
      cus_email: booking.email || 'passenger@example.com',
      cus_add1: 'Dhaka',
      cus_add2: 'Dhaka',
      cus_city: 'Dhaka',
      cus_state: 'Dhaka',
      cus_postcode: '1000',
      cus_country: 'Bangladesh',
      cus_phone: booking.phone,
      cus_fax: '',
      ship_name: passengerName,
      ship_add1: 'Dhaka',
      ship_add2: 'Dhaka',
      ship_city: 'Dhaka',
      ship_state: 'Dhaka',
      ship_postcode: '1000',
      ship_country: 'Bangladesh',
    };

    let response;
    try {
      response = await fetch(`${env.sslcommerzBaseUrl}/gwprocess/v4/api.php`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: encodeFields(fields),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return failed(
        tranId,
        'Could not reach SSLCommerz. Check your connection and try again.',
      );
    }

    if (!response.ok) {
      return failed(tranId, `SSLCommerz could not start the payment (HTTP ${response.status}).`);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return failed(tranId, 'SSLCommerz returned an unreadable response. Please try again.');
    }

    const gatewayUrl =
      data && typeof data.GatewayPageURL === 'string'
        ? allowedGatewayUrl(data.GatewayPageURL)
        : null;
    if (data?.status !== 'SUCCESS' || !gatewayUrl) {
      const reason = trimReason(data?.failedreason);
      return failed(
        tranId,
        `SSLCommerz could not start the payment.${reason ? ` ${reason}` : ' Please try again.'}`,
      );
    }

    return {
      providerRef: tranId,
      status: 'PENDING',
      transactionId: null,
      error: null,
      expiresAt: new Date(Date.now() + env.paymentPendingTtlMs),
      redirectUrl: gatewayUrl,
    };
  },

  /**
   * Authoritative server-to-server verification via SSLCommerz's validator
   * API. Returns `null` while no `val_id` exists (nothing to verify yet);
   * `PENDING` when the validator cannot be reached (never settle on an
   * outage); `FAILED` on invalid/mismatched validation; `PAID` only when
   * status, tran_id, amount and currency all match.
   */
  async verify({ providerRef, valId, amount, currency = 'BDT' } = {}) {
    if (!providerRef || !valId) return null;

    const params = new URLSearchParams({
      val_id: String(valId),
      store_id: env.sslcommerzStoreId,
      store_passwd: env.sslcommerzStorePassword,
      format: 'json',
      v: '1',
    });

    let response;
    try {
      response = await fetch(
        `${env.sslcommerzBaseUrl}/validator/api/validationserverAPI.php?${params.toString()}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      return {
        providerRef,
        status: 'PENDING',
        transactionId: null,
        error: 'SSLCommerz verification is temporarily unavailable. Please check again shortly.',
        expiresAt: null,
      };
    }

    if (!response.ok) {
      return {
        providerRef,
        status: 'PENDING',
        transactionId: null,
        error: 'SSLCommerz verification is temporarily unavailable. Please check again shortly.',
        expiresAt: null,
      };
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return {
        providerRef,
        status: 'PENDING',
        transactionId: null,
        error: 'SSLCommerz verification returned an unreadable response.',
        expiresAt: null,
      };
    }

    const validationStatus =
      typeof data?.status === 'string' ? data.status.trim().toUpperCase() : '';
    if (!ACCEPTED_VALIDATION_STATUSES.has(validationStatus)) {
      return failed(
        providerRef,
        `SSLCommerz did not validate this payment${validationStatus ? ` (${validationStatus})` : ''}.`,
      );
    }

    if (String(data.tran_id ?? '') !== String(providerRef)) {
      return failed(providerRef, 'SSLCommerz validation did not match this transaction.');
    }

    const expectedAmount = Math.round(Number(amount) * 100);
    const validatedAmount = Math.round(Number(data.amount) * 100);
    if (
      !Number.isFinite(expectedAmount) ||
      !Number.isFinite(validatedAmount) ||
      expectedAmount !== validatedAmount
    ) {
      return failed(providerRef, 'SSLCommerz validation amount did not match the booking total.');
    }

    if (String(data.currency ?? '').trim().toUpperCase() !== String(currency).trim().toUpperCase()) {
      return failed(providerRef, 'SSLCommerz validation currency did not match the booking.');
    }

    const bankTranId = typeof data.bank_tran_id === 'string' ? data.bank_tran_id.trim() : '';
    return {
      providerRef,
      status: 'PAID',
      transactionId: (bankTranId || String(valId)).slice(0, 120),
      error: null,
      expiresAt: null,
    };
  },
};
