/**
 * Provider registry — the seam that keeps provider-specific code isolated
 * (docs/ARCHITECTURE.md §8). `payments` and `bookings` only ever see the
 * interface returned by `getPaymentProvider()`.
 *
 * The registry is closed on purpose: `PAYMENT_PROVIDER` is validated
 * against this same allowlist at boot, so a typo fails fast instead of
 * silently falling back to the mock.
 */
import { env } from '../../../config/env.js';
import { mockSandboxProvider } from './mockSandbox.js';

const PROVIDERS = Object.freeze({
  'mock-sandbox': mockSandboxProvider,
});

export function getPaymentProvider() {
  const provider = PROVIDERS[env.paymentProvider];
  if (!provider) {
    throw new Error(`No payment provider registered for "${env.paymentProvider}".`);
  }
  return provider;
}

export { mockSandboxProvider };
