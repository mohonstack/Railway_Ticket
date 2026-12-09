/**
 * Admin route management: create, edit, delete (ARCHITECTURE §2 — the
 * routes module owns `routes`, the timetable corridors trips are made from).
 *
 * A route is the schedule template: origin wall-clock departure, operating
 * days, and ordered stops with minute offsets + distances. Trips snapshot
 * these stops when they are created, so once a route has trips its
 * `stops` and `operatingDays` are immutable — editing them would desync
 * the generated schedule from the template (409, deactivate/new route
 * instead). `name`, `originDepartureTime` and `active` stay editable.
 *
 * `stationName` is denormalized from the stations collection at write
 * time — the client never supplies it, so it can never go stale on create.
 */
import { collections } from '../../models/index.js';
import { exists, insertDoc, setPatch } from '../../utils/documents.js';
import { badRequest, conflict, notFound } from '../../utils/httpError.js';

const CODE_RE = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_STOPS = 40;

function normalizeCode(raw) {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!CODE_RE.test(code) || code.length < 2 || code.length > 20) {
    throw badRequest('Code must be 2–20 letters, digits or single dashes (e.g. DHK-CTG).');
  }
  return code;
}

function validateName(raw) {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw badRequest('Route name is required.');
  if (name.length > 80) throw badRequest('Route name must be 80 characters or fewer.');
  return name;
}

function validateTime(raw) {
  const time = typeof raw === 'string' ? raw.trim() : '';
  if (!TIME_RE.test(time)) throw badRequest('Origin departure must be HH:MM (e.g. 06:30).');
  return time;
}

function validateDays(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw badRequest('Select at least one operating day.');
  }
  const days = [...new Set(raw)];
  if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    throw badRequest('Operating days must be integers 0–6 (0 = Sunday).');
  }
  return days.sort((a, b) => a - b);
}

/**
 * Validate stop rows and resolve each station's name from the stations
 * collection. Seq is assigned by array position (a route's stops must have
 * `seq === index`), so the client never sends it.
 */
async function normalizeStops(raw) {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw badRequest('A route needs at least 2 stops.');
  }
  if (raw.length > MAX_STOPS) {
    throw badRequest(`A route can have at most ${MAX_STOPS} stops.`);
  }

  const codes = raw.map((s) =>
    typeof s?.stationCode === 'string' ? s.stationCode.trim().toUpperCase() : '',
  );
  const stations = await collections.stations
    .find({ code: { $in: [...new Set(codes)] } }, { projection: { code: 1, name: 1 } })
    .toArray();
  const stationByCode = new Map(stations.map((s) => [s.code, s]));

  const stops = [];
  let prevDeparture = 0;
  let prevKm = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i] ?? {};
    const code = codes[i];
    if (!code || !stationByCode.has(code)) {
      throw badRequest(`Stop ${i + 1}: unknown station "${code || '?'}".`);
    }
    if (codes.indexOf(code) !== i) {
      throw badRequest(`Station ${code} appears twice in the route.`);
    }

    // Strict typeof: JSON numbers only — `Number(null)`/`Number('')` would
    // silently coerce to 0 and invent an offset the admin never entered.
    const km = row.kmFromOrigin;
    if (typeof km !== 'number' || !Number.isInteger(km) || km < 0) {
      throw badRequest(`Stop ${i + 1}: distance must be a whole number of km (0 or more).`);
    }
    if (i > 0 && km < prevKm) {
      throw badRequest(`Stop ${i + 1}: distance cannot be less than the previous stop.`);
    }

    const departure = row.departureOffsetMin;
    if (typeof departure !== 'number' || !Number.isInteger(departure) || departure < 0) {
      throw badRequest(`Stop ${i + 1}: departure offset must be whole minutes (0 or more).`);
    }

    let arrival = null;
    if (i === 0) {
      if (departure !== 0) {
        throw badRequest('The first stop departs at the origin — its departure offset must be 0.');
      }
    } else {
      arrival = row.arrivalOffsetMin;
      if (typeof arrival !== 'number' || !Number.isInteger(arrival) || arrival < 0) {
        throw badRequest(`Stop ${i + 1}: arrival offset must be whole minutes (0 or more).`);
      }
      if (arrival < prevDeparture) {
        throw badRequest(`Stop ${i + 1}: cannot arrive before the previous stop departs.`);
      }
      if (departure < arrival) {
        throw badRequest(`Stop ${i + 1}: departure cannot precede arrival.`);
      }
    }

    stops.push({
      seq: i,
      stationCode: code,
      stationName: stationByCode.get(code).name,
      arrivalOffsetMin: arrival,
      departureOffsetMin: departure,
      kmFromOrigin: km,
    });
    prevDeparture = departure;
    prevKm = km;
  }
  return stops;
}

/** Comparable signatures for the two layout fields (stationName excluded —
 *  a station rename must not count as a layout change). */
function stopsKey(stops) {
  return stops
    .map((s) => `${s.stationCode}:${s.arrivalOffsetMin}:${s.departureOffsetMin}:${s.kmFromOrigin}`)
    .join('|');
}

function daysKey(days) {
  return [...days].sort((a, b) => a - b).join(',');
}

function publicRoute(doc, trips = 0) {
  return {
    code: doc.code,
    name: doc.name,
    originDepartureTime: doc.originDepartureTime,
    operatingDays: doc.operatingDays,
    active: doc.active,
    stops: doc.stops.map((s) => ({
      seq: s.seq,
      stationCode: s.stationCode,
      stationName: s.stationName,
      arrivalOffsetMin: s.arrivalOffsetMin ?? null,
      departureOffsetMin: s.departureOffsetMin,
      kmFromOrigin: s.kmFromOrigin,
    })),
    trips,
  };
}

/** GET /admin/routes — every route with its stop list and trip count. */
export async function listRoutes() {
  const routes = await collections.routes.find().sort({ code: 1 }).toArray();
  const counts = await collections.trips
    .aggregate([{ $group: { _id: '$routeId', n: { $sum: 1 } } }])
    .toArray();
  const countByRoute = new Map(counts.map((c) => [String(c._id), c.n]));
  return {
    routes: routes.map((r) => publicRoute(r, countByRoute.get(String(r._id)) ?? 0)),
  };
}

/** POST /admin/routes */
export async function createRoute(body = {}) {
  const code = normalizeCode(body.code);
  const name = validateName(body.name);
  const originDepartureTime = validateTime(body.originDepartureTime);
  const operatingDays = validateDays(body.operatingDays);
  const stops = await normalizeStops(body.stops);

  try {
    const route = await insertDoc(collections.routes, {
      code,
      name,
      originDepartureTime,
      operatingDays,
      stops,
      active: true,
    });
    return publicRoute(route, 0);
  } catch (err) {
    if (err?.code === 11000) throw conflict(`Route ${code} already exists.`);
    throw err;
  }
}

/** PATCH /admin/routes/:code — partial update, layout locked once trips exist. */
export async function updateRoute(rawCode, body = {}) {
  const code = normalizeCode(rawCode);
  if (body.code !== undefined && body.code !== null && body.code !== '') {
    if (normalizeCode(body.code) !== code) {
      throw badRequest('Route code cannot be changed.');
    }
  }

  const route = await collections.routes.findOne({ code });
  if (!route) throw notFound(`Route ${code} not found.`);

  const hasName = body.name !== undefined;
  const hasTime = body.originDepartureTime !== undefined;
  const hasActive = body.active !== undefined;
  const hasDays = body.operatingDays !== undefined && body.operatingDays !== null;
  const hasStops = body.stops !== undefined && body.stops !== null;
  if (!hasName && !hasTime && !hasActive && !hasDays && !hasStops) {
    throw badRequest('Nothing to update — provide name, originDepartureTime, active, operatingDays and/or stops.');
  }

  // Validate the new layout first so malformed input is a 400 even when
  // the trip check below would end up refusing the change anyway.
  const nextDays = hasDays ? validateDays(body.operatingDays) : null;
  const nextStops = hasStops ? await normalizeStops(body.stops) : null;

  const daysChanging = hasDays && daysKey(nextDays) !== daysKey(route.operatingDays);
  const stopsChanging = hasStops && stopsKey(nextStops) !== stopsKey(route.stops);
  if ((daysChanging || stopsChanging) && (await exists(collections.trips, { routeId: route._id }))) {
    throw conflict(
      `Route ${code} has trips — its stops and operating days cannot be changed. Create a new route instead.`,
    );
  }

  const patch = {};
  if (hasName) patch.name = validateName(body.name);
  if (hasTime) patch.originDepartureTime = validateTime(body.originDepartureTime);
  if (hasActive) {
    if (typeof body.active !== 'boolean') throw badRequest('active must be true or false.');
    patch.active = body.active;
  }
  if (daysChanging) patch.operatingDays = nextDays;
  if (stopsChanging) patch.stops = nextStops;

  if (Object.keys(patch).length > 0) {
    await collections.routes.updateOne({ _id: route._id }, { $set: setPatch(patch) });
  }

  const trips = await collections.trips.countDocuments({ routeId: route._id });
  return publicRoute({ ...route, ...patch }, trips);
}

/** DELETE /admin/routes/:code — 409 while any trip references it. */
export async function deleteRoute(rawCode) {
  const code = normalizeCode(rawCode);

  const route = await collections.routes.findOne({ code });
  if (!route) throw notFound(`Route ${code} not found.`);

  const hasTrips = await exists(collections.trips, { routeId: route._id });
  if (hasTrips) {
    throw conflict(
      `Route ${code} has trips and cannot be deleted. Deactivate it instead.`,
    );
  }

  await collections.routes.deleteOne({ _id: route._id });
  return { code };
}
