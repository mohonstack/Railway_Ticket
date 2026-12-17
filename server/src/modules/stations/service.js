/**
 * Admin station management: create, edit, delete (ARCHITECTURE §2 — the
 * stations module owns writes to the `stations` collection).
 *
 * Rules:
 *  - `code` is the public business key used by search, routes and bookings,
 *    so it is immutable once created — a rename would silently orphan every
 *    route/trip/booking referencing the old code.
 *  - A station referenced anywhere (route stop, trip stop, booking leg)
 *    cannot be deleted — 409 tells the admin exactly that instead of
 *    corrupting referential integrity.
 *  - Validation mirrors the admin form (client admin/stations):
 *    code 2–10 letters/digits, name/city required.
 */
import { collections } from '../../models/index.js';
import { exists, insertDoc, setPatch } from '../../utils/documents.js';
import { badRequest, conflict, notFound } from '../../utils/httpError.js';

const CODE_RE = /^[A-Z0-9]{2,10}$/;

function publicStation(doc) {
  return {
    code: doc.code,
    name: doc.name,
    city: doc.city,
    active: doc.active,
  };
}

function normalizeCode(raw) {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!CODE_RE.test(code)) {
    throw badRequest('Code must be 2–10 letters or digits (e.g. DHK).');
  }
  return code;
}

function validateNameCity(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const city = typeof body.city === 'string' ? body.city.trim() : '';
  if (!name) throw badRequest('Name is required.');
  if (name.length > 80) throw badRequest('Name must be 80 characters or fewer.');
  if (!city) throw badRequest('City is required.');
  if (city.length > 80) throw badRequest('City must be 80 characters or fewer.');
  return { name, city };
}

/**
 * GET /admin/stations — full admin list: every station including inactive
 * ones (the public list hides `active: false`, so without this an admin
 * could never see or restore a soft-disabled station). Sorted by name so
 * the table is stable; same public projection as `createStation`.
 */
export async function listStationsAdmin() {
  const stations = await collections.stations
    .find({}, { projection: { _id: 0, code: 1, name: 1, city: 1, active: 1 } })
    .sort({ name: 1, code: 1 })
    .toArray();
  return stations.map((doc) => publicStation(doc));
}

/** POST /admin/stations */
export async function createStation(body = {}) {
  const code = normalizeCode(body.code);
  const { name, city } = validateNameCity(body);

  try {
    const station = await insertDoc(collections.stations, { code, name, city, active: true });
    return publicStation(station);
  } catch (err) {
    if (err?.code === 11000) throw conflict(`Station ${code} already exists.`);
    throw err;
  }
}

/**
 * PATCH /admin/stations/:code — partial update: name/city and/or `active`
 * (soft-disable per DATABASE.md §3.2 — mirrors the trains PATCH). The code
 * is the public business key and never changes.
 */
export async function updateStation(rawCode, body = {}) {
  const code = normalizeCode(rawCode);
  if (body.code !== undefined && body.code !== null && body.code !== '') {
    if (normalizeCode(body.code) !== code) {
      throw badRequest('Station code cannot be changed.');
    }
  }

  const patch = {};
  if (body.name !== undefined || body.city !== undefined) {
    Object.assign(patch, validateNameCity(body));
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw badRequest('active must be true or false.');
    patch.active = body.active;
  }
  if (Object.keys(patch).length === 0) {
    throw badRequest('Nothing to update — provide name, city and/or active.');
  }

  const station = await collections.stations.findOne({ code });
  if (!station) throw notFound(`Station ${code} not found.`);

  await collections.stations.updateOne({ _id: station._id }, { $set: setPatch(patch) });
  return publicStation({ ...station, ...patch });
}

/**
 * DELETE /admin/stations/:code — 409 while any route stop, trip stop or
 * booking leg still references the code.
 */
export async function deleteStation(rawCode) {
  const code = normalizeCode(rawCode);

  const station = await collections.stations.findOne({ code });
  if (!station) throw notFound(`Station ${code} not found.`);

  const [routeHit, tripHit, bookingHit] = await Promise.all([
    exists(collections.routes, { 'stops.stationCode': code }),
    exists(collections.trips, { 'stops.stationCode': code }),
    exists(collections.bookings, { $or: [{ boardStationCode: code }, { alightStationCode: code }] }),
  ]);
  if (routeHit || tripHit || bookingHit) {
    throw conflict(
      `Station ${code} is used by routes, trips or bookings and cannot be deleted.`,
    );
  }

  await collections.stations.deleteOne({ _id: station._id });
  return { code };
}
