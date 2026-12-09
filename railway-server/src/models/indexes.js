/**
 * Model registry — every collection the app owns, with the indexes it
 * depends on (docs/ARCHITECTURE.md §2 — models are cross-cutting; modules
 * compose them through services, they never own their definitions).
 *
 * Deliberately free of any database import: `config/db.js` reads this list
 * to build the indexes at startup, so keeping it dependency-free avoids an
 * import cycle between the connection and the models.
 */
import { stationModel } from './station.js';
import { trainModel } from './train.js';
import { coachModel } from './coach.js';
import { seatModel } from './seat.js';
import { routeModel } from './route.js';
import { tripModel } from './trip.js';
import { bookingModel } from './booking.js';
import { paymentModel } from './payment.js';
import { seatReservationModel } from './seatReservation.js';
import { userModel } from './user.js';

export const allModels = [
  stationModel,
  trainModel,
  coachModel,
  seatModel,
  routeModel,
  tripModel,
  bookingModel,
  paymentModel,
  seatReservationModel,
  userModel,
];
