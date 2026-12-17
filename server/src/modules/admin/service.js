/**
 * Admin module — aggregated statistics and booking oversight
 * (docs/ARCHITECTURE.md §2: "admin → read-only across modules").
 *
 * Everything here only READS other modules' collections; user management
 * lives in the auth module (auth owns `users` — see `auth/service.js`).
 *
 * Every route in `routes.js` sits behind `requireAdmin` — the UI guard in
 * `client/src/app/admin/layout.jsx` is cosmetic (ARCHITECTURE §7).
 */
import { collections } from '../../models/index.js';
import { BOOKING_STATUSES } from '../../models/booking.js';
import { badRequest } from '../../utils/httpError.js';
import { toObjectId } from '../../utils/ids.js';
import {
  DAY_MS,
  DHAKA_OFFSET_MS,
  dhakaDate,
  dhakaDayIndex,
} from '../../utils/dhaka.js';

const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;

/** Dashboard range chips (UI-UX §5.1): Today · 7 days · 30 days. */
export const STATS_RANGES = { today: 1, '7d': 7, '30d': 30 };
const DEFAULT_STATS_RANGE = '30d';
/** A PENDING_PAYMENT booking this close to expiry (or past it) needs attention. */
const EXPIRING_SOON_MS = 5 * 60 * 1000;

function resolveRange(range) {
  const normalized =
    range === undefined || range === null || range === '' ? DEFAULT_STATS_RANGE : range;
  if (
    typeof normalized !== 'string' ||
    !Object.prototype.hasOwnProperty.call(STATS_RANGES, normalized)
  ) {
    throw badRequest(`Unknown range "${String(normalized)}" — use today, 7d or 30d.`);
  }
  return normalized;
}

/**
 * Dhaka-calendar day windows for the chosen range: [start, end) is the
 * selected span (whole days, today inclusive) and [prevStart, prevEnd) is
 * the equally long span immediately before it — the delta baseline.
 */
function rangeWindows(range, now) {
  const days = STATS_RANGES[range];
  // Tomorrow 00:00 Dhaka as a UTC instant; whole-day buckets keep the
  // comparison independent of what time of day the admin opens the page.
  const end = (dhakaDayIndex(new Date(now)) + 1) * DAY_MS - DHAKA_OFFSET_MS;
  const start = end - days * DAY_MS;
  return {
    start: new Date(start),
    end: new Date(end),
    prevStart: new Date(start - days * DAY_MS),
    prevEnd: new Date(start),
  };
}

/**
 * Booking aggregates for one window, bucketed by status. Revenue follows
 * the all-time definition: ticketed (BOOKED) fare minus refunds already
 * issued (REFUNDED) — never negative; unpaid PENDING_PAYMENT never counts.
 */
async function periodMetrics(start, end) {
  const rows = await collections.bookings
    .aggregate([
      { $match: { createdAt: { $gte: start, $lt: end } } },
      {
        $group: {
          _id: '$status',
          n: { $sum: 1 },
          fare: { $sum: { $ifNull: ['$totalFare', 0] } },
          refund: { $sum: { $ifNull: ['$refundAmount', 0] } },
        },
      },
    ])
    .toArray();

  const byStatus = Object.fromEntries(BOOKING_STATUSES.map((status) => [status, 0]));
  let bookedFare = 0;
  let refunds = 0;
  for (const row of rows) {
    if (!BOOKING_STATUSES.includes(row._id)) continue;
    byStatus[row._id] = row.n;
    if (row._id === 'BOOKED') bookedFare += row.fare;
    if (row._id === 'REFUNDED') refunds += row.refund;
  }

  return {
    total: BOOKING_STATUSES.reduce((sum, status) => sum + byStatus[status], 0),
    revenue: Math.max(0, bookedFare - refunds),
    pendingPayments: byStatus.PENDING_PAYMENT,
    cancelledRefunded: byStatus.CANCELLED + byStatus.REFUNDED,
    byStatus,
  };
}

function metric(value, previous) {
  return { value, previous, delta: value - previous };
}

/**
 * Dashboard counters in one round trip (UI-UX §5.1).
 *
 * Legacy all-time keys (`stations` … `revenue`) are unchanged. The §5.1
 * dashboard additions are scoped to `?range=today|7d|30d` (default 30d):
 * `period` holds the selected window + the previous window for delta tiles,
 * `snapshot` the point-in-time tiles, and `attention` the three lists the
 * attention panel renders.
 */
export async function stats({ range } = {}) {
  const selected = resolveRange(range);
  const now = Date.now();
  const today = dhakaDate(now);
  const windows = rangeWindows(selected, now);
  const expiringBy = new Date(now + EXPIRING_SOON_MS);

  const [
    stations,
    trains,
    routes,
    upcomingTrips,
    bookings,
    passengersAgg,
    users,
    revenueAgg,
    current,
    previous,
    activeTrains,
    upcomingTripsToday,
    cancelledTripDocs,
    expiringDocs,
    scheduledTrainIds,
    activeTrainDocs,
  ] = await Promise.all([
    collections.stations.countDocuments(),
    collections.trains.countDocuments(),
    collections.routes.countDocuments(),
    collections.trips.countDocuments({ status: 'SCHEDULED', serviceDate: { $gte: today } }),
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
    periodMetrics(windows.start, windows.end),
    periodMetrics(windows.prevStart, windows.prevEnd),
    collections.trains.countDocuments({ active: true }),
    collections.trips.countDocuments({ status: 'SCHEDULED', serviceDate: today }),
    collections.trips
      .find(
        { status: 'CANCELLED', serviceDate: today },
        { projection: { trainId: 1, routeId: 1 } },
      )
      .sort({ originDepartureAt: 1 })
      .limit(20)
      .toArray(),
    collections.bookings
      .find(
        { status: 'PENDING_PAYMENT', expiresAt: { $lte: expiringBy } },
        { projection: { _id: 0, pnr: 1, totalFare: 1, expiresAt: 1 } },
      )
      .sort({ expiresAt: 1 })
      .limit(20)
      .toArray(),
    collections.trips.distinct('trainId', { status: 'SCHEDULED', serviceDate: { $gte: today } }),
    collections.trains
      .find({ active: true }, { projection: { _id: 1, number: 1, name: 1 } })
      .sort({ number: 1 })
      .toArray(),
  ]);

  const passengers = passengersAgg[0]?.n ?? 0;
  const revenue = Math.max(0, (revenueAgg[0]?.booked ?? 0) - (revenueAgg[0]?.refunded ?? 0));

  // Attention joins: names for today's cancelled trips, active trains with
  // no SCHEDULED trip on/after today.
  const trainIdList = [
    ...new Set(cancelledTripDocs.map((trip) => String(trip.trainId))),
  ].map((id) => toObjectId(id, 'Train id'));
  const routeIdList = [
    ...new Set(cancelledTripDocs.map((trip) => String(trip.routeId))),
  ].map((id) => toObjectId(id, 'Route id'));
  const [cancelledTrains, cancelledRoutes] = await Promise.all([
    collections.trains
      .find({ _id: { $in: trainIdList } }, { projection: { _id: 1, number: 1, name: 1 } })
      .toArray(),
    collections.routes
      .find({ _id: { $in: routeIdList } }, { projection: { _id: 1, name: 1 } })
      .toArray(),
  ]);
  const trainById = new Map(cancelledTrains.map((t) => [String(t._id), t]));
  const routeById = new Map(cancelledRoutes.map((r) => [String(r._id), r]));
  const scheduledTrainSet = new Set(scheduledTrainIds.map(String));

  return {
    // All-time counters — legacy keys unchanged.
    stations,
    trains,
    routes,
    trips: upcomingTrips,
    bookings,
    passengers,
    users,
    revenue,
    // §5.1 dashboard extras.
    range: selected,
    period: {
      bookings: metric(current.total, previous.total),
      revenue: metric(current.revenue, previous.revenue),
      pendingPayments: metric(current.pendingPayments, previous.pendingPayments),
      cancelledRefunded: metric(current.cancelledRefunded, previous.cancelledRefunded),
      byStatus: current.byStatus,
    },
    snapshot: {
      activeTrains,
      totalTrains: trains,
      upcomingTripsToday,
    },
    attention: {
      cancelledTripsToday: cancelledTripDocs.map((trip) => {
        const train = trainById.get(String(trip.trainId));
        const route = routeById.get(String(trip.routeId));
        return {
          trainNumber: train?.number ?? null,
          trainName: train?.name ?? null,
          routeName: route?.name ?? null,
        };
      }),
      expiringPayments: expiringDocs.map((booking) => ({
        pnr: booking.pnr,
        totalFare: booking.totalFare,
        expiresAt: booking.expiresAt,
      })),
      unscheduledTrains: activeTrainDocs
        .filter((train) => !scheduledTrainSet.has(String(train._id)))
        .map((train) => ({ number: train.number, name: train.name })),
    },
  };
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
