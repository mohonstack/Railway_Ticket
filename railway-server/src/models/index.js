/**
 * Shared model registry (docs/ARCHITECTURE.md §2 — models are cross-cutting;
 * modules compose them through services, they never own schemas).
 */
export { Train } from './train.js';
export { Station } from './station.js';
export { Coach } from './coach.js';
export { Seat } from './seat.js';
export { Route } from './route.js';
export { Trip } from './trip.js';
export { Booking } from './booking.js';
export { Payment } from './payment.js';
export { SeatReservation } from './seatReservation.js';
export { User } from './user.js';
