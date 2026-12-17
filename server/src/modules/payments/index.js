/**
 * Payments module — provider-abstracted payment integration.
 *
 * Provider-specific code is confined to `provider/` (`mock-sandbox` for the
 * in-process simulator, `sslcommerz` for the real hosted checkout); the rest
 * of the app only sees the provider interface and the payments service
 * (docs/ARCHITECTURE.md §8).
 * Dependency direction: `payments → bookings` only (ARCHITECTURE §3) —
 * this module never writes a `Booking` or a `seat_reservations` document.
 */
export {
  PAYMENT_METHODS,
  SIMULATIONS,
  initiatePayment,
  getPaymentForBooking,
  handleWebhook,
  handleSslcommerzCallback,
  getPaymentConfig,
  expireStalePayments,
} from './service.js';

export { bookingPaymentRouter, paymentsRouter } from './routes.js';
export { getPaymentProvider, mockSandboxProvider, sslcommerzProvider } from './provider/index.js';
