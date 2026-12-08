/**
 * Search service — read-only (docs/ARCHITECTURE.md §2, `search` module).
 *
 * A train existing in `trains` does NOT imply it runs on a given date: only
 * a `trips` document proves a scheduled run (docs/DATABASE.md §3.7). Trips
 * are therefore the entry point — narrowed by the index
 * { serviceDate: 1, "stops.stationCode": 1 } — and stop order, departure
 * time, and active train/route are verified in the application.
 */
import { Station } from '../stations/model.js';
import { Train } from '../trains/model.js';
import { Route } from '../routes/model.js';
import { Trip } from '../trips/model.js';
import { Coach } from '../coaches/model.js';
import { CLASS_NAMES, fareFor } from '../../utils/fare.js';
import {
  DATE_RE,
  DAY_MS,
  MAX_ADVANCE_DAYS,
  dhakaDate,
  dhakaDayIndex,
  dhakaHhMm,
  isRealCalendarDate,
} from '../../utils/dhaka.js';

const STATION_CODE_RE = /^[A-Z0-9]{2,10}$/;

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function publicStation(station) {
  return { code: station.code, name: station.name, city: station.city };
}

/** Per-class indicative fare + capacity for one train over the distance. */
function buildClasses(trainId, distanceKm, coachesByTrain) {
  const byClass = new Map();
  for (const coach of coachesByTrain.get(trainId) || []) {
    const entry =
      byClass.get(coach.classCode) ||
      { classCode: coach.classCode, seats: 0, sortOrder: coach.sortOrder };
    entry.seats += coach.seatCount;
    entry.sortOrder = Math.min(entry.sortOrder, coach.sortOrder);
    byClass.set(coach.classCode, entry);
  }
  return [...byClass.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((entry) => ({
      classCode: entry.classCode,
      className: CLASS_NAMES[entry.classCode] || entry.classCode,
      fare: fareFor(entry.classCode, distanceKm),
      // No booking module yet, so every seat is free; subtract active
      // seat_reservations here once the inventory module lands.
      available: entry.seats,
      totalSeats: entry.seats,
    }));
}

function buildResult({ trip, boardIdx, alightIdx }, trainById, routeById, coachesByTrain) {
  const train = trainById.get(String(trip.trainId));
  const route = routeById.get(String(trip.routeId));
  const board = trip.stops[boardIdx];
  const alight = trip.stops[alightIdx];
  const departureAt = new Date(board.departureAt);
  const arrivalAt = new Date(alight.arrivalAt ?? alight.departureAt);
  const distanceKm = alight.kmFromOrigin - board.kmFromOrigin;

  return {
    tripId: String(trip._id),
    routeCode: route.code,
    trainNumber: train.number,
    name: train.name,
    type: train.type,
    departureTime: dhakaHhMm(departureAt),
    arrivalTime: dhakaHhMm(arrivalAt),
    departureAt: departureAt.toISOString(),
    arrivalAt: arrivalAt.toISOString(),
    arrivalNextDay: dhakaDayIndex(arrivalAt) > dhakaDayIndex(departureAt),
    durationMinutes: Math.round((arrivalAt - departureAt) / 60_000),
    distanceKm,
    boardSeq: board.seq,
    alightSeq: alight.seq,
    classes: buildClasses(String(train._id), distanceKm, coachesByTrain),
  };
}

/**
 * Execute a search. Throws errors carrying `statusCode` (400 for bad input);
 * the central handler renders them as `{ error }`.
 */
export async function searchTrains(query = {}) {
  const from = typeof query.from === 'string' ? query.from.trim().toUpperCase() : '';
  const to = typeof query.to === 'string' ? query.to.trim().toUpperCase() : '';
  const date = typeof query.date === 'string' ? query.date.trim() : '';

  if (!from) throw badRequest('from is required');
  if (!to) throw badRequest('to is required');
  if (!date) throw badRequest('date is required');
  if (from === to) throw badRequest('Origin and destination must be different');
  if (!DATE_RE.test(date) || !isRealCalendarDate(date)) {
    throw badRequest('Invalid date — expected YYYY-MM-DD');
  }

  const now = Date.now();
  if (date < dhakaDate(now)) throw badRequest('Journey date cannot be in the past');
  if (date > dhakaDate(now + MAX_ADVANCE_DAYS * DAY_MS)) {
    throw badRequest(`Journey date must be within the next ${MAX_ADVANCE_DAYS} days`);
  }

  if (!STATION_CODE_RE.test(from)) throw badRequest(`Invalid station code: ${from}`);
  if (!STATION_CODE_RE.test(to)) throw badRequest(`Invalid station code: ${to}`);

  const stations = await Station.find({ code: { $in: [from, to] }, active: true }).lean();
  const fromStation = stations.find((s) => s.code === from);
  const toStation = stations.find((s) => s.code === to);
  if (!fromStation) throw badRequest(`Station not found: ${from}`);
  if (!toStation) throw badRequest(`Station not found: ${to}`);

  const payload = {
    from: publicStation(fromStation),
    to: publicStation(toStation),
    date,
    results: [],
  };

  // Index-assisted candidates; status is a cheap post-filter.
  const candidates = await Trip.find({
    serviceDate: date,
    status: 'SCHEDULED',
    'stops.stationCode': { $all: [from, to] },
  }).lean();

  const matched = [];
  for (const trip of candidates) {
    const boardIdx = trip.stops.findIndex((s) => s.stationCode === from);
    const alightIdx = trip.stops.findIndex((s) => s.stationCode === to);
    // Routes are direction-specific: source must precede destination.
    if (boardIdx < 0 || alightIdx < 0 || boardIdx >= alightIdx) continue;
    // Skip trips whose boarding departure has already left.
    if (new Date(trip.stops[boardIdx].departureAt).getTime() <= now) continue;
    matched.push({ trip, boardIdx, alightIdx });
  }

  if (matched.length === 0) return payload;

  const trainIds = [...new Set(matched.map(({ trip }) => trip.trainId))];
  const routeIds = [...new Set(matched.map(({ trip }) => trip.routeId))];

  const [trains, routes, coaches] = await Promise.all([
    Train.find({ _id: { $in: trainIds }, active: true }).lean(),
    Route.find({ _id: { $in: routeIds }, active: true }).lean(),
    Coach.find({ trainId: { $in: trainIds } }).sort({ sortOrder: 1 }).lean(),
  ]);

  const trainById = new Map(trains.map((t) => [String(t._id), t]));
  const routeById = new Map(routes.map((r) => [String(r._id), r]));
  const coachesByTrain = new Map();
  for (const coach of coaches) {
    const key = String(coach.trainId);
    if (!coachesByTrain.has(key)) coachesByTrain.set(key, []);
    coachesByTrain.get(key).push(coach);
  }

  payload.results = matched
    .filter(({ trip }) => trainById.has(String(trip.trainId)) && routeById.has(String(trip.routeId)))
    .map((m) => buildResult(m, trainById, routeById, coachesByTrain))
    .sort((a, b) => a.departureAt.localeCompare(b.departureAt));

  return payload;
}
