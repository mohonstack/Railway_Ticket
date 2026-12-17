/**
 * Bookings module — the booking lifecycle plus the payment-facing surface
 * (docs/ARCHITECTURE.md §2). `routes.js` owns the HTTP surface; `payments`
 * consumes this service in-process (dependency direction `payments →
 * bookings`, §3).
 */
export {
  CUTOFF_MS,
  parsePnr,
  loadByPnr,
  loadById,
  getOwnedBooking,
  getPayableBooking,
  expireLapsedBooking,
  markPaid,
  markExpired,
  confirmSeats,
  createBooking,
  getBookingDetails,
  cancelBooking,
  listBookings,
  sweepExpiredBookings,
} from './service.js';
