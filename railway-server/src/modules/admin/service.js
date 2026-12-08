/**
 * Admin module — aggregated statistics and booking oversight
 * (docs/ARCHITECTURE.md §2: "admin → read-only across modules").
 *
 * Everything here only READS other modules' collections; user management
 * lives in the auth module (auth owns `users` — see `auth/service.js`).
 *
 * Every route in `routes.js` sits behind `requireAdmin` — the UI guard in
 * `railway-client/src/app/admin/layout.jsx` is cosmetic (ARCHITECTURE §7).
 */
import { Booking, Station, Train, Route, Trip, User } from '../../models/index.js';
import { badRequest } from '../../utils/httpError.js';

const BOOKING_STATUSES = ['PENDING_PAYMENT', 'BOOKED', 'EXPIRED', 'CANCELLED', 'REFUNDED'];
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;

/** Today's service date (YYYY-MM-DD) — trips before it don't count as upcoming. */
function todayString() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Dashboard counters in one round trip. `passengers` counts the passenger
 * rows of ticketed (BOOKED) bookings; `revenue` is booked fare minus
 * refunds already issued — never negative.
 */
export async function stats() {
  const [stations, trains, routes, upcomingTrips, bookings, passengersAgg, users, revenueAgg] =
    await Promise.all([
      Station.countDocuments(),
      Train.countDocuments(),
      Route.countDocuments(),
      Trip.countDocuments({ status: 'SCHEDULED', serviceDate: { $gte: todayString() } }),
      Booking.countDocuments(),
      Booking.aggregate([
        { $match: { status: 'BOOKED' } },
        { $group: { _id: null, n: { $sum: { $size: '$passengers' } } } },
      ]),
      User.countDocuments(),
      Booking.aggregate([
        {
          $group: {
            _id: null,
            booked: { $sum: { $cond: [{ $eq: ['$status', 'BOOKED'] }, '$totalFare', 0] } },
            refunded: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'REFUNDED'] },
                  { $ifNull: ['$refundAmount', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

  const passengers = passengersAgg[0]?.n ?? 0;
  const revenue = Math.max(0, (revenueAgg[0]?.booked ?? 0) - (revenueAgg[0]?.refunded ?? 0));

  return { stations, trains, routes, trips: upcomingTrips, bookings, passengers, users, revenue };
}

/**
 * Full booking list, newest first, joined with trip + train so the table
 * can show names without a second request. `status` filters exactly one
 * status (validated — an unknown value is a 400, not a silent empty list).
 */
export async function listBookings({ status, limit } = {}) {
  if (status !== undefined && status !== null && status !== '') {
    if (!BOOKING_STATUSES.includes(status)) {
      throw badRequest(`Unknown status "${status}".`);
    }
  }

  const requested = Number(limit);
  const capped =
    Number.isFinite(requested) && requested >= 1
      ? Math.min(Math.floor(requested), MAX_LIST_LIMIT)
      : DEFAULT_LIST_LIMIT;

  const filter = status ? { status } : {};
  const rows = await Booking.find(filter)
    .sort({ createdAt: -1 })
    .limit(capped)
    .lean();

  const tripIds = [...new Set(rows.map((b) => String(b.tripId)))];
  const trips = await Trip.find({ _id: { $in: tripIds } })
    .select('trainId serviceDate')
    .lean();
  const trainIds = [...new Set(trips.map((t) => String(t.trainId)))];
  const trains = await Train.find({ _id: { $in: trainIds } })
    .select('number name')
    .lean();

  const tripById = new Map(trips.map((t) => [String(t._id), t]));
  const trainById = new Map(trains.map((t) => [String(t._id), t]));

  return {
    bookings: rows.map((b) => {
      const trip = tripById.get(String(b.tripId));
      const train = trip ? trainById.get(String(trip.trainId)) : undefined;
      return {
        pnr: b.pnr,
        status: b.status,
        classCode: b.classCode,
        date: b.serviceDate,
        passengers: b.passengers,
        phone: b.phone,
        totalFare: b.totalFare,
        refundAmount: b.refundAmount,
        createdAt: b.createdAt,
        trainName: train?.name ?? null,
        trainNumber: train?.number ?? null,
        journey: { fromCode: b.boardStationCode, toCode: b.alightStationCode },
      };
    }),
  };
}

