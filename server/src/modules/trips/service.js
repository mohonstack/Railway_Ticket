/**
 * Admin schedule management — instantiate routes as trips, oversee them,
 * delay, cancel (forces seat release), and delete unbooked runs
 * (docs/ARCHITECTURE.md §2: the `schedules` module owns `routes` + `trips`,
 * `POST/PATCH/DELETE /admin/trips`).
 *
 * A trip is a denormalized snapshot of its route at creation time, so the
 * template's stops are frozen per trip (the routes service enforces the
 * mirror-image lock). Times are true instants: Bangladesh is fixed UTC+6
 * (utils/dhaka.js, assumption A-004), so the route's wall-clock origin
 * departure on `serviceDate` becomes `originDepartureAt` by subtracting
 * the offset.
 *
 * Cancel runs in ONE transaction — trip flip + seat release — so a crash
 * can never leave a cancelled trip holding active seats (ARCHITECTURE §2
 * "trip cancellation forces seat release"). Every route in `routes.js`
 * sits behind `requireAdmin`.
 */
import { collections } from '../../models/index.js';
import { TRIP_STATUSES } from '../../models/trip.js';
import { badRequest, conflict, notFound } from '../../utils/httpError.js';
import { exists, insertDoc } from '../../utils/documents.js';
import { toObjectId } from '../../utils/ids.js';
import { withTransaction } from '../../utils/transaction.js';
import {
  DATE_RE,
  DHAKA_OFFSET_MS,
  dhakaHhMm,
  isRealCalendarDate,
} from '../../utils/dhaka.js';

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MAX_DELAY_MINUTES = 1440; // 24 h — beyond that re-create the run
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;
const REASON_MAX = 200;

async function loadTripOr404(id) {
  const trip = await collections.trips.findOne({ _id: toObjectId(id, 'Trip id') });
  if (!trip) throw notFound('Trip not found.');
  return trip;
}

/** ISO string or null — the contract exposes instants as UTC ISO. */
function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

/**
 * Join route/train codes + booking counts onto trip documents (admin
 * read-only across modules, ARCHITECTURE §2). Flat fields — the admin
 * table renders them directly. `trips` may be a single doc.
 */
async function present(trips) {
  const list = Array.isArray(trips) ? trips : [trips];
  // Joined ids are hex strings — cast them or the driver matches nothing.
  const trainIds = [...new Set(list.map((t) => String(t.trainId)))].map((id) => toObjectId(id, 'Train id'));
  const routeIds = [...new Set(list.map((t) => String(t.routeId)))].map((id) => toObjectId(id, 'Route id'));

  const [trains, routes, counts] = await Promise.all([
    collections.trains.find(
      { _id: { $in: trainIds } },
      { projection: { number: 1, name: 1 } },
    ).toArray(),
    collections.routes.find(
      { _id: { $in: routeIds } },
      { projection: { code: 1, name: 1, originDepartureTime: 1 } },
    ).toArray(),
    collections.bookings
      .aggregate([
        { $match: { tripId: { $in: list.map((t) => t._id) } } },
        { $group: { _id: '$tripId', n: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const trainById = new Map(trains.map((t) => [String(t._id), t]));
  const routeById = new Map(routes.map((r) => [String(r._id), r]));
  const countById = new Map(counts.map((c) => [String(c._id), c.n]));

  const shaped = list.map((trip) => {
    const train = trainById.get(String(trip.trainId)) ?? null;
    const route = routeById.get(String(trip.routeId)) ?? null;
    const stops = trip.stops.map((s) => ({
      seq: s.seq,
      stationCode: s.stationCode,
      stationName: s.stationName,
      arrivalAt: iso(s.arrivalAt),
      departureAt: iso(s.departureAt),
      kmFromOrigin: s.kmFromOrigin,
    }));
    return {
      id: String(trip._id),
      serviceDate: trip.serviceDate,
      status: trip.status,
      delayMinutes: trip.delayMinutes ?? 0,
      cancelledReason: trip.cancelledReason ?? null,
      originDepartureAt: iso(trip.originDepartureAt),
      originDepartureHhMm: dhakaHhMm(new Date(trip.originDepartureAt)),
      trainNumber: train?.number ?? null,
      trainName: train?.name ?? null,
      routeCode: route?.code ?? null,
      routeName: route?.name ?? null,
      originDepartureTime: route?.originDepartureTime ?? null,
      from: stops[0]?.stationName ?? null,
      to: stops[stops.length - 1]?.stationName ?? null,
      stopCount: stops.length,
      stops,
      bookings: countById.get(String(trip._id)) ?? 0,
    };
  });

  return Array.isArray(trips) ? shaped : shaped[0];
}

/**
 * `GET /admin/trips` — filterable schedule overview.
 * `date`, `status`, `train` (number), `routeCode`, `limit` (1–500).
 * Unknown train/route filters → 404, malformed date/status → 400.
 */
export async function listTrips(query = {}) {
  const filter = {};

  const { date, status, train, routeCode, limit } = query;
  if (date !== undefined && date !== '') {
    if (!DATE_RE.test(date) || !isRealCalendarDate(date)) {
      throw badRequest('date must be a real YYYY-MM-DD date.');
    }
    filter.serviceDate = date;
  }
  if (status !== undefined && status !== '') {
    if (!TRIP_STATUSES.includes(status)) {
      throw badRequest('status must be SCHEDULED, CANCELLED or COMPLETED.');
    }
    filter.status = status;
  }
  if (train !== undefined && train !== '') {
    const found = await collections.trains.findOne(
      { number: String(train).trim().toUpperCase() },
      { projection: { _id: 1 } },
    );
    if (!found) throw notFound(`No train runs under "${train}".`);
    filter.trainId = found._id;
  }
  if (routeCode !== undefined && routeCode !== '') {
    const found = await collections.routes.findOne(
      { code: String(routeCode).trim().toUpperCase() },
      { projection: { _id: 1 } },
    );
    if (!found) throw notFound(`No route with code "${routeCode}".`);
    filter.routeId = found._id;
  }
  const rawLimit = Number(limit ?? DEFAULT_LIST_LIMIT);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_LIST_LIMIT) {
    throw badRequest(`limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`);
  }

  const trips = await collections.trips
    .find(filter)
    .sort({ serviceDate: 1, originDepartureAt: 1 })
    .limit(rawLimit)
    .toArray();

  return { trips: await present(trips) };
}

/**
 * `POST /admin/trips` — instantiate a route on a date. The trip's stops
 * are snapshotted from the route (DATABASE §3.7); the service date must
 * be a real, not-yet-departed date on which the route operates, and a
 * train runs at most one route per date (it cannot be in two places).
 */
export async function createTrip(body = {}) {
  const trainNumber = typeof body.trainNumber === 'string' ? body.trainNumber.trim().toUpperCase() : '';
  const routeCode = typeof body.routeCode === 'string' ? body.routeCode.trim().toUpperCase() : '';
  const serviceDate = typeof body.serviceDate === 'string' ? body.serviceDate.trim() : '';
  if (!trainNumber) throw badRequest('trainNumber is required.');
  if (!routeCode) throw badRequest('routeCode is required.');
  if (!serviceDate) throw badRequest('serviceDate is required.');
  if (!DATE_RE.test(serviceDate) || !isRealCalendarDate(serviceDate)) {
    throw badRequest('serviceDate must be a real YYYY-MM-DD date.');
  }

  const [train, route] = await Promise.all([
    collections.trains.findOne({ number: trainNumber }),
    collections.routes.findOne({ code: routeCode }),
  ]);
  if (!train) throw notFound(`No train runs under "${trainNumber}".`);
  if (!route) throw notFound(`No route with code "${routeCode}".`);
  if (train.active === false) throw badRequest(`Train ${trainNumber} is deactivated.`);
  if (route.active === false) throw badRequest(`Route ${routeCode} is deactivated.`);

  // The route must operate on that weekday (operatingDays: 0 = Sunday).
  const weekday = new Date(`${serviceDate}T00:00:00.000Z`).getUTCDay();
  if (!route.operatingDays.includes(weekday)) {
    throw badRequest(`Route ${routeCode} does not run on ${DAY_NAMES[weekday]}s.`);
  }

  const [hh, mm] = route.originDepartureTime.split(':').map(Number);
  const [y, mo, d] = serviceDate.split('-').map(Number);
  const originDepartureAt = new Date(Date.UTC(y, mo - 1, d, hh, mm) - DHAKA_OFFSET_MS);
  if (originDepartureAt.getTime() <= Date.now()) {
    throw badRequest(
      `That departure (${serviceDate} ${route.originDepartureTime} BST) has already left.`,
    );
  }

  const duplicate = await exists(collections.trips, {
    routeId: route._id,
    serviceDate,
    trainId: train._id,
  });
  if (duplicate) {
    throw conflict(`Train ${trainNumber} already runs route ${routeCode} on ${serviceDate}.`);
  }
  const clash = await exists(collections.trips, { trainId: train._id, serviceDate });
  if (clash) {
    throw conflict(
      `Train ${trainNumber} already runs a different route on ${serviceDate} — one route per train per day.`,
    );
  }

  const ordered = [...route.stops].sort((a, b) => a.seq - b.seq);
  const stops = ordered.map((s) => ({
    seq: s.seq,
    stationCode: String(s.stationCode).toUpperCase(),
    stationName: s.stationName,
    arrivalAt:
      s.arrivalOffsetMin == null
        ? null
        : new Date(originDepartureAt.getTime() + s.arrivalOffsetMin * 60_000),
    departureAt: new Date(originDepartureAt.getTime() + s.departureOffsetMin * 60_000),
    kmFromOrigin: s.kmFromOrigin,
  }));

  let trip;
  try {
    trip = await insertDoc(collections.trips, {
      routeId: route._id,
      trainId: train._id,
      serviceDate,
      originDepartureAt,
      status: 'SCHEDULED',
      delayMinutes: 0,
      stops,
      cancelledReason: null,
    });
  } catch (err) {
    // Unique index { routeId, serviceDate, trainId } is the backstop for
    // a concurrent double-create.
    if (err?.code === 11000) {
      throw conflict(`Train ${trainNumber} already runs route ${routeCode} on ${serviceDate}.`);
    }
    throw err;
  }

  return present(trip);
}

/**
 * `PATCH /admin/trips/:id` — set the delay of a SCHEDULED trip
 * (0–1440 minutes). Cancelling lives on `POST /:id/cancel`.
 */
export async function updateTrip(rawId, body = {}) {
  const id = String(rawId ?? '');
  const tripId = toObjectId(id, 'Trip id');

  const keys = Object.keys(body);
  if (keys.length === 0 || !('delayMinutes' in body)) {
    throw badRequest('Nothing to update — provide delayMinutes.');
  }
  for (const key of keys) {
    if (key !== 'delayMinutes') {
      throw badRequest(`Unknown field "${key}" — use POST /:id/cancel to cancel a trip.`);
    }
  }

  const minutes = body.delayMinutes;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_DELAY_MINUTES) {
    throw badRequest(`delayMinutes must be an integer between 0 and ${MAX_DELAY_MINUTES} (24 h).`);
  }

  const trip = await loadTripOr404(id);
  if (trip.status !== 'SCHEDULED') {
    throw badRequest(`Only scheduled trips can be delayed (this one is ${trip.status}).`);
  }

  const flipped = await collections.trips.updateOne(
    { _id: trip._id, status: 'SCHEDULED' },
    { $set: { delayMinutes: minutes, updatedAt: new Date() } },
  );
  if (flipped.matchedCount === 0) {
    throw conflict('Trip changed state concurrently — retry.');
  }

  return present(await collections.trips.findOne({ _id: tripId }));
}

/**
 * `POST /admin/trips/:id/cancel` — flip SCHEDULED → CANCELLED and free
 * every active seat claim in ONE transaction (ARCHITECTURE §2: trip
 * cancellation forces seat release). Returns `{ trip, released }`.
 * A second cancel is a 409 (the state machine has no un-cancel).
 */
export async function cancelTrip(rawId, body = {}) {
  const id = String(rawId ?? '');
  const trip = await loadTripOr404(id);
  if (trip.status !== 'SCHEDULED') {
    throw conflict(`Trip is already ${trip.status}.`);
  }
  if ('reason' in body && typeof body.reason !== 'string') {
    throw badRequest('reason must be a string.');
  }
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, REASON_MAX)
      : null;

  const released = await withTransaction(async (session) => {
    const flipped = await collections.trips.updateOne(
      { _id: trip._id, status: 'SCHEDULED' },
      { $set: { status: 'CANCELLED', cancelledReason: reason, updatedAt: new Date() } },
      { session },
    );
    if (flipped.matchedCount === 0) {
      throw conflict('Trip changed state concurrently — retry.');
    }
    const res = await collections.seatReservations.updateMany(
      { tripId: trip._id, active: true },
      { $set: { status: 'RELEASED', active: false, expiresAt: null, updatedAt: new Date() } },
      { session },
    );
    return res.modifiedCount;
  });

  return { trip: await present(await collections.trips.findOne({ _id: trip._id })), released };
}

/**
 * `DELETE /admin/trips/:id` — only while nothing references the run;
 * a trip with bookings must be cancelled instead (409).
 */
export async function deleteTrip(rawId) {
  const id = String(rawId ?? '');
  const trip = await loadTripOr404(id);

  const booking = await exists(collections.bookings, { tripId: trip._id });
  if (booking) {
    throw conflict('This trip has bookings — cancel it instead of deleting it.');
  }

  await withTransaction(async (session) => {
    await collections.trips.deleteOne({ _id: trip._id }, { session });
    await collections.seatReservations.updateMany(
      { tripId: trip._id, active: true },
      { $set: { status: 'RELEASED', active: false, expiresAt: null, updatedAt: new Date() } },
      { session },
    );
  });

  return { id };
}
