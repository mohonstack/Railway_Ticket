import { Router } from 'express';
import { healthRouter } from './health.js';
import { searchRouter } from '../modules/search/routes.js';
import { stationsRouter } from '../modules/stations/routes.js';
import { bookingsRouter, meRouter } from '../modules/bookings/routes.js';
import { authRouter, adminUsersRouter } from '../modules/auth/routes.js';
import { adminRouter } from '../modules/admin/routes.js';
import { adminStationsRouter } from '../modules/stations/routes.js';
import { adminTrainsRouter } from '../modules/trains/routes.js';
import { adminRoutesRouter } from '../modules/routes/routes.js';
import { adminTripsRouter } from '../modules/trips/routes.js';
import { bookingPaymentRouter, paymentsRouter } from '../modules/payments/routes.js';

/**
 * All API routes hang off this router and are mounted at `/api`.
 * Domain modules (auth, bookings, admin, …) get mounted here later —
 * one line each, keeping the surface area visible in a single file.
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/stations', stationsRouter);
apiRouter.use('/search', searchRouter);
apiRouter.use('/auth', authRouter);

// Admin surface (ARCHITECTURE §2). Every admin router applies
// `requireAdmin` itself, so a router can never be mounted unprotected.
apiRouter.use('/admin/users', adminUsersRouter);
apiRouter.use('/admin/stations', adminStationsRouter);
apiRouter.use('/admin/trains', adminTrainsRouter);
apiRouter.use('/admin/routes', adminRoutesRouter);
apiRouter.use('/admin/trips', adminTripsRouter);
apiRouter.use('/admin', adminRouter);

// Bookings owns `POST /bookings`, `GET /bookings/:pnr` and
// `POST /bookings/:pnr/cancel` (ARCHITECTURE §2); payments' booking routes
// mount alongside it — `/:pnr/pay` and `/:pnr/payment` never collide.
apiRouter.use('/bookings', bookingsRouter);
apiRouter.use('/bookings', bookingPaymentRouter);
apiRouter.use('/payments', paymentsRouter);

// `GET /me/bookings` — history for the signed-in account (or `?phone=`).
apiRouter.use('/me', meRouter);
