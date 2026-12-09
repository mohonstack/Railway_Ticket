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
import { collections } from '../../models/index.js';
import { BOOKING_STATUSES } from '../../models/booking.js';
import { badRequest } from '../../utils/httpError.js';
import { toObjectId } from '../../utils/ids.js';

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
      collections.stations.countDocuments(),
      collections.trains.countDocuments(),
      collections.routes.countDocuments(),
      collections.trips.countDocuments({ status: 'SCHEDULED', serviceDate: { $gte: todayString() } }),
      collections.bookings.countDocuments(),
      collections.bookings
        .aggregate([
          { $match: { status: 'BOOKED' } },
          { $group: { _id: null, n: { $sum: { $size: '$passengers' } } } },
        ])
        .toArray(),
      collections.users.countDocuments(),
      collections.bookings
        .aggregate([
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
        ])
        .toArray(),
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
  const rows = await collections.bookings
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(capped)
    .toArray();

  // Joined ids are hex strings in the documents — the driver needs real
  // ObjectIds to match (search/service.js does the same).
  const tripIds = [...new Set(rows.map((b) => String(b.tripId)))].map((id) => toObjectId(id, 'Trip id'));
  const trips = await collections.trips.find(
    { _id: { $in: tripIds } },
    { projection: { trainId: 1, serviceDate: 1 } },
  ).toArray();
  const trainIds = [...new Set(trips.map((t) => String(t.trainId)))].map((id) => toObjectId(id, 'Train id'));
  const trains = await collections.trains.find(
    { _id: { $in: trainIds } },
    { projection: { number: 1, name: 1 } },
  ).toArray();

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
