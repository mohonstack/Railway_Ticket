/**
 * Payments module — simulated gateway integration.
 *
 * Provider-specific code is confined to `provider/`; everything else deals
 * only in the `charge → verify` interface (docs/ARCHITECTURE.md §8).
 * Dependency direction: `payments → bookings` only (ARCHITECTURE §3) —
 * this module never writes a `Booking` or a `seat_reservations` document.
 */
export {
  PAYMENT_METHODS,
  SIMULATIONS,
  initiatePayment,
  getPaymentForBooking,
  handleWebhook,
  expireStalePayments,
} from './service.js';

export { bookingPaymentRouter, paymentsRouter } from './routes.js';
export { getPaymentProvider, mockSandboxProvider } from './provider/index.js';
