/**
 * Inventory engine — trip-scoped, segment-aware seat availability and
 * temporary reservations (HELD → CONFIRMED / EXPIRED / RELEASED).
 *
 * Concurrency model (docs/DATABASE.md §5–§7):
 *   - the partial unique multikey index {tripId, seatId, segments} where
 *     active:true is the serialization point. Overlapping claims collide
 *     with E11000; disjoint segment ranges on the same seat coexist.
 *   - multi-document operations run inside MongoDB transactions (manual
 *     start/commit/abort for explicit control); single-document flips are
 *     atomic by construction.
 *   - seat selection (findFreeSeats) is advisory — a first-free READ. The
 *     index decides: on a unique-key collision a bounded retry reclaims
 *     stale HELD rows (lazy reclamation, §6.1) and retries; fresh conflicts
 *     resolve to HTTP 409 (SRS EC-007).
 *
 * No HTTP surface (ARCHITECTURE §2) — the future bookings module composes
 * these primitives. Mutating primitives require an `actor` (401 when
 * omitted or identity-less, 403 for the wrong owner — requirement 8) and
 * accept an optional external `session` so a booking and its reservations
 * can span ONE transaction (DATABASE §8); with an external session the
 * caller owns commit/abort and conflicts are thrown immediately.
 */
import { ObjectId } from 'mongodb';
import { collections } from '../../models/index.js';
import { CLASS_CODES } from '../../models/coach.js';
import { MAX_PASSENGERS as BR_MAX_PASSENGERS } from '../../models/booking.js';
import { logger } from '../../utils/logger.js';
import { insertDoc } from '../../utils/documents.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../utils/httpError.js';
import { getClient } from '../../config/db.js';

/** Hold deadline — BR-011 / DATABASE §6 (15 minutes). */
export const HOLD_TTL_MS = 15 * 60 * 1000;

/** BR-005 — one booking holds at most 4 seats. */
export const MAX_PASSENGERS = BR_MAX_PASSENGERS;

/** Bounded retry for transient conflicts — SRS EC-007. */
const MAX_HOLD_ATTEMPTS = 5;

const SEATS_TAKEN_MSG =
  'Those seats were just taken for part of this journey. Please try another train or class.';

/* ------------------------------------------------------------------ helpers */

/**
 * Journey segments `[b … a-1]` for a trip with `stopsLength` stops
 * (DATABASE §3.6). Returns null when the geometry is impossible:
 * non-integers, negative board, board >= alight, or alight past the last
 * stop — callers map that to 400.
 */
export function buildSegments(boardSeq, alightSeq, stopsLength) {
  if (!Number.isInteger(boardSeq) || !Number.isInteger(alightSeq)) return null;
  if (boardSeq < 0 || boardSeq >= alightSeq) return null;
  if (alightSeq > stopsLength - 1) return null;
  return Array.from({ length: alightSeq - boardSeq }, (_, i) => boardSeq + i);
}

/** Mongoose used to cast these for us; a malformed id is a 400. */
function toObjectId(value, label) {
  const text = String(value ?? '');
  if (value instanceof ObjectId) return value;
  if (ObjectId.isValid(text) && String(new ObjectId(text)) === text) return new ObjectId(text);
  throw badRequest(`Invalid ${label} id.`);
}

/** A malformed trip id is a 400; a well-formed unknown one is a 404. */
async function loadTrip(tripId) {
  const id = toObjectId(tripId, 'trip');
  const trip = await collections.trips.findOne({ _id: id });
  if (!trip) throw notFound('Trip not found.');
  return trip;
}

/**
 * A malformed booking id is a 400; a well-formed unknown one is a 404.
 * With a `session` the read joins the caller's transaction, so a booking
 * inserted in that same transaction is visible (composition mode, DATABASE §8).
 */
async function loadBooking(bookingId, session) {
  const id = toObjectId(bookingId, 'booking');
  const booking = await collections.bookings.findOne(
    { _id: id },
    session ? { session } : {},
  );
  if (!booking) throw notFound('Booking not found.');
  return booking;
}

const isDuplicateKey = (err) => err?.code === 11000;

const isPassengerIndexDuplicate = (err) =>
  isDuplicateKey(err) && Boolean(err?.keyPattern?.bookingId && err?.keyPattern?.passengerIndex);

const isTransient = (err) =>
  err?.code === 112 || // WriteConflict
  Boolean(err?.errorLabels?.includes?.('TransientTransactionError'));

/**
 * Run `fn(session)` in a transaction. With an external session the caller
 * owns commit/abort (composition mode, DATABASE §8); otherwise this helper
 * starts, commits, and aborts explicitly.
 */
async function inTransaction(fn, externalSession) {
  if (externalSession) return fn(externalSession);
  const session = await getClient().startSession();
  try {
    session.startTransaction();
    const result = await fn(session);
    await session.commitTransaction();
    return result;
  } catch (err) {
    try {
      await session.abortTransaction();
    } catch {
      // already aborted — the original error is what matters
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Conflict read for a failed insert: active rows on our seats that overlap
 * our segments. Stale HELD rows (deadline passed, sweep not yet run) are
 * flipped to EXPIRED/active:false with a guarded atomic update — lazy
 * reclamation, DATABASE §6.1 — so a dead hold never blocks its seat.
 * Fresh rows are reported so the caller can answer 409 instead of retrying
 * forever.
 */
async function inspectConflicts({ tripId, seatIds, segments, bookingId, now = new Date() }) {
  const conflicts = await collections.seatReservations
    .find(
      {
        tripId,
        active: true,
        seatId: { $in: seatIds },
        segments: { $in: segments },
      },
      { projection: { status: 1, expiresAt: 1, bookingId: 1 } },
    )
    .toArray();

  let ownFresh = false;
  let otherFresh = false;
  let reclaimed = 0;

  for (const row of conflicts) {
    const stale =
      row.status === 'HELD' &&
      row.expiresAt instanceof Date &&
      row.expiresAt.getTime() < now.getTime();

    if (!stale) {
      if (String(row.bookingId) === String(bookingId)) ownFresh = true;
      else otherFresh = true;
      continue;
    }

    const res = await collections.seatReservations.updateOne(
      { _id: row._id, status: 'HELD', active: true, expiresAt: { $lt: now } },
      { $set: { status: 'EXPIRED', active: false, updatedAt: new Date() } },
    );
    if (res.modifiedCount === 1) reclaimed += 1;
  }

  if (reclaimed > 0) {
    logger.warn(`[inventory] reclaimed ${reclaimed} stale hold(s) on trip ${tripId}`);
  }
  return { ownFresh, otherFresh, reclaimed };
}

/* ------------------------------------------------------------- availability */

/**
 * Accurate segment-aware availability for ONE trip (requirements 1, 2, 10).
 *
 * @returns {{ classes: Array }} per class:
 *   `{ classCode, totalSeats, availableSeats, occupiedSeats, freeSeats }`
 *   where `freeSeats = [{ seatId, coachCode, seatNumber }]` in boarding
 *   order and `availableSeats === freeSeats.length`.
 *
 * A seat counts as taken when an active reservation overlaps the requested
 * segments — stale HELD rows (deadline passed, sweep not yet run) are
 * treated as NOT occupying: they are logically expired, and safety is
 * preserved because the unique index still blocks inserts until lazy
 * reclamation or the sweep flips them (§5, §6).
 *
 * An unknown trip is a 404; a malformed trip id, impossible geometry, or
 * unknown classCode is a 400; a cancelled trip or a class with no coaches
 * reports no classes. Read-only: momentary staleness is acceptable
 * (§8 — worst case the insert path answers 409).
 */
export async function getAvailability({ tripId, boardSeq, alightSeq, classCode } = {}) {
  const trip = await loadTrip(tripId);

  if (trip.status === 'CANCELLED') {
    return { tripId: trip._id, classes: [] };
  }

  const segments = buildSegments(boardSeq, alightSeq, trip.stops.length);
  if (!segments) {
    throw badRequest('Invalid journey: boarding must precede alighting within this trip’s stops.');
  }

  if (classCode !== undefined && classCode !== null && !CLASS_CODES.includes(classCode)) {
    throw badRequest(`Unknown classCode "${classCode}".`);
  }

  const coaches = await collections.coaches
    .find({
      trainId: trip.trainId,
      ...(classCode ? { classCode } : {}),
    })
    .sort({ sortOrder: 1 })
    .toArray();
  if (coaches.length === 0) {
    return { tripId: trip._id, boardSeq, alightSeq, segments, classes: [] };
  }

  const seats = await collections.seats
    .find({ coachId: { $in: coaches.map((c) => c._id) } })
    .sort({ sortOrder: 1 })
    .toArray();

  const conflicts = await collections.seatReservations
    .find(
      {
        tripId: trip._id,
        active: true,
        segments: { $in: segments },
        $or: [{ status: { $ne: 'HELD' } }, { expiresAt: { $gt: new Date() } }],
      },
      { projection: { seatId: 1 } },
    )
    .toArray();
  const taken = new Set(conflicts.map((r) => String(r.seatId)));

  const coachById = new Map(coaches.map((c) => [String(c._id), c]));
  const classes = [];
  for (const seat of seats) {
    const seatCoach = coachById.get(String(seat.coachId));
    if (!seatCoach) continue;
    let group = classes.find((g) => g.classCode === seatCoach.classCode);
    if (!group) {
      group = {
        classCode: seatCoach.classCode,
        totalSeats: 0,
        availableSeats: 0,
        occupiedSeats: 0,
        freeSeats: [],
      };
      classes.push(group);
    }
    group.totalSeats += 1;
    if (taken.has(String(seat._id))) {
      group.occupiedSeats += 1;
    } else {
      group.freeSeats.push({
        seatId: seat._id,
        coachCode: seatCoach.coachCode,
        seatNumber: seat.seatNumber,
      });
    }
  }
  for (const group of classes) group.availableSeats = group.freeSeats.length;

  return {
    tripId: trip._id,
    boardSeq,
    alightSeq,
    segments,
    classes,
  };
}

/**
 * The first `count` free seats for a segment range in one class, ordered by
 * coach then seat (informational helper — the bookings module owns the
 * assignment policy, BR-010). Throws HTTP 409 when the class cannot serve
 * the journey (not enough free seats).
 */
export async function findFreeSeats({ tripId, boardSeq, alightSeq, classCode, count = 1 } = {}) {
  if (!classCode) throw badRequest('classCode is required to find free seats.');
  const { classes } = await getAvailability({ tripId, boardSeq, alightSeq, classCode });
  const group = classes.find((g) => g.classCode === classCode);
  const free = group ? group.freeSeats : [];
  if (free.length < count) throw conflict(SEATS_TAKEN_MSG);
  return free.slice(0, Math.max(0, count));
}

/* ------------------------------------------------------- hold / confirm / … */

/**
 * Atomically claim `seats` (explicit seatId + passengerIndex pairs, 1–4) on
 * a trip for a segment range — requirements 3–7, 9.
 *
 * All-or-nothing: every passenger row inserts inside one transaction, so a
 * partial conflict rolls the whole group back. On a unique-index collision
 * the service inspects the conflict: stale HELD rows are reclaimed and the
 * attempt retries (≤ MAX_HOLD_ATTEMPTS); fresh conflicts throw HTTP 409;
 * transient WriteConflicts retry. A cancelled trip rejects with 409; input
 * problems reject with 400.
 *
 * `actor` is optional here (the caller may hold on behalf of a booking it
 * just created) but is validated when given — same 401/403 rules as the
 * other mutating primitives.
 */
export async function holdSeats(
  { tripId, bookingId, boardSeq, alightSeq, seats, ttlMs = HOLD_TTL_MS, actor } = {},
  { session: externalSession } = {},
) {
  if (!Array.isArray(seats) || seats.length === 0) {
    throw badRequest('At least one seat is required.');
  }
  if (seats.length > MAX_PASSENGERS) {
    throw badRequest(`A booking can hold at most ${MAX_PASSENGERS} seats.`);
  }
  const seenIndexes = new Set();
  for (const s of seats) {
    if (!s || s.seatId === undefined || s.seatId === null ||
        !Number.isInteger(s.passengerIndex) || s.passengerIndex < 0) {
      throw badRequest('Each seat needs a seatId and an integer passengerIndex ≥ 0.');
    }
    if (seenIndexes.has(s.passengerIndex)) {
      throw badRequest(`Duplicate passengerIndex ${s.passengerIndex}.`);
    }
    seenIndexes.add(s.passengerIndex);
  }

  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw badRequest('ttlMs must be a positive number of milliseconds.');
  }

  const trip = await loadTrip(tripId); // malformed → 400, unknown → 404

  if (trip.status === 'CANCELLED') {
    throw conflict('This trip has been cancelled — no seats can be sold.');
  }

  const segments = buildSegments(boardSeq, alightSeq, trip.stops.length);
  if (!segments) {
    throw badRequest('Invalid journey: boarding must precede alighting within this trip’s stops.');
  }

  // With an external session the booking was just inserted in that same
  // transaction — the read must join it or the insert would look like a 404.
  const booking = await loadBooking(bookingId, externalSession); // malformed → 400, unknown → 404
  if (String(booking.tripId) !== String(trip._id)) {
    throw badRequest('That booking belongs to a different trip.');
  }
  if (booking.status !== 'PENDING_PAYMENT') {
    throw badRequest(`Booking is ${booking.status} and cannot hold seats.`);
  }
  if (booking.expiresAt && booking.expiresAt.getTime() < Date.now()) {
    throw badRequest('The payment hold for this booking has expired.');
  }
  if (actor != null) assertBookingOwnership(booking, actor);

  // Seat sanity: every seat must exist and belong to this trip's train.
  const seatIds = seats.map((s) => toObjectId(s.seatId, 'seat'));
  const seatDocs = await collections.seats.find({ _id: { $in: seatIds } }).toArray();
  if (seatDocs.length !== seatIds.length) {
    throw badRequest('One or more seats do not exist.');
  }
  // Dedup by hex string, then cast — the driver does not cast for us, and a
  // Set of ObjectId instances would not dedup (each doc owns its own copy).
  const coachIds = [...new Set(seatDocs.map((s) => String(s.coachId)))].map((id) => toObjectId(id, 'coach'));
  const coachDocs = await collections.coaches.find({ _id: { $in: coachIds } }).toArray();
  if (coachDocs.length !== coachIds.length) {
    throw badRequest('One or more seats have no coach.');
  }
  for (const seatCoach of coachDocs) {
    if (String(seatCoach.trainId) !== String(trip.trainId)) {
      throw badRequest('That seat does not belong to this trip’s train.');
    }
  }
  const coachById = new Map(coachDocs.map((c) => [String(c._id), c]));
  const seatById = new Map(seatDocs.map((s) => [String(s._id), s]));

  const expiresAt = new Date(Date.now() + ttlMs);
  const rows = seats.map((s) => {
    const seat = seatById.get(String(s.seatId));
    const seatCoach = coachById.get(String(seat.coachId));
    return {
      tripId: trip._id,
      seatId: seat._id,
      coachId: seatCoach._id,
      coachCode: seatCoach.coachCode,
      seatNumber: seat.seatNumber,
      bookingId: booking._id,
      passengerIndex: s.passengerIndex,
      segments,
      boardSeq,
      alightSeq,
      boardStationCode: trip.stops[boardSeq].stationCode,
      alightStationCode: trip.stops[alightSeq].stationCode,
      status: 'HELD',
      active: true,
      expiresAt,
    };
  });

  for (let attempt = 1; attempt <= MAX_HOLD_ATTEMPTS; attempt += 1) {
    try {
      const held = await inTransaction(async (session) => {
        // Re-read the booking in this snapshot: it may have changed between
        // the checks above and the insert (cancellation, expiry, payment).
        const fresh = await collections.bookings.findOne(
          { _id: booking._id },
          { session },
        );
        if (!fresh) throw notFound('Booking not found.');
        if (fresh.status !== 'PENDING_PAYMENT') {
          throw badRequest(`Booking is ${fresh.status} and cannot hold seats.`);
        }
        if (fresh.expiresAt && fresh.expiresAt.getTime() < Date.now()) {
          throw badRequest('The payment hold for this booking has expired.');
        }
        // Sequential inserts keep driver-level duplicate-key errors intact
        // (code 11000 + keyPattern); any throw aborts the whole transaction,
        // so a half-filled group never leaks rows (all-or-nothing).
        const inserted = [];
        for (const row of rows) {
          inserted.push(await insertDoc(collections.seatReservations, row, { session }));
        }
        return inserted;
      }, externalSession);

      return {
        tripId: trip._id,
        bookingId: booking._id,
        segments,
        expiresAt,
        held: held.map((r) => ({
          seatId: String(r.seatId),
          passengerIndex: r.passengerIndex,
          coachCode: r.coachCode,
          seatNumber: r.seatNumber,
        })),
      };
    } catch (err) {
      if (isPassengerIndexDuplicate(err)) {
        throw badRequest('This booking already holds one of those seats.');
      }
      if (isDuplicateKey(err)) {
        // Composition mode: the caller owns the (now failed) transaction.
        if (externalSession) throw conflict(SEATS_TAKEN_MSG);
        const { ownFresh, otherFresh } = await inspectConflicts({
          tripId: trip._id,
          seatIds,
          segments,
          bookingId: booking._id,
        });
        if (ownFresh) {
          throw badRequest('This booking already holds one of those seats for this journey.');
        }
        if (otherFresh) throw conflict(SEATS_TAKEN_MSG);
        continue; // conflicts were stale and reclaimed — retry the insert
      }
      if (isTransient(err) && !externalSession) continue; // WriteConflict — retry
      throw err;
    }
  }

  throw conflict('Could not reserve those seats after several attempts — please try again.');
}

/**
 * Flip a booking's HELD rows to CONFIRMED (the inventory side of a
 * successful payment — no payment logic here). `expiresAt` is cleared while
 * `active` stays true, so the unique index keeps guarding the seats.
 * Idempotent: confirming again reports 0. Requires an actor (401/403).
 */
export async function confirmHolds(bookingId, { session, actor } = {}) {
  const booking = await loadBooking(bookingId);
  assertBookingOwnership(booking, actor);
  return inTransaction(async (s) => {
    const res = await collections.seatReservations.updateMany(
      { bookingId: booking._id, status: 'HELD', active: true },
      { $set: { status: 'CONFIRMED', expiresAt: null, updatedAt: new Date() } },
      { session: s },
    );
    return { confirmed: res.modifiedCount };
  }, session);
}

/**
 * Release every ACTIVE claim of a booking (cancellation → seats freed,
 * HELD or CONFIRMED alike). Returns `{ released }`. Ownership is validated
 * first: no actor or identity-less actor → 401, someone else's booking →
 * 403 (requirement 8).
 */
export async function releaseHolds(bookingId, { session, actor } = {}) {
  const booking = await loadBooking(bookingId);
  assertBookingOwnership(booking, actor);
  return inTransaction(async (s) => {
    const res = await collections.seatReservations.updateMany(
      { bookingId: booking._id, active: true },
      { $set: { status: 'RELEASED', active: false, expiresAt: null, updatedAt: new Date() } },
      { session: s },
    );
    return { released: res.modifiedCount };
  }, session);
}

/**
 * Release every ACTIVE reservation on a trip — the trip-level counterpart
 * of `releaseHolds`, used when an admin cancels a schedule (trips module,
 * ARCHITECTURE §2). CONFIRMED rows are included: a cancelled trip sells
 * nothing, so no claim on it can ever matter again. Booking documents are
 * untouched — passengers cancel their own bookings for the tiered refund.
 * Returns `{ released }`; composes via an external session like the rest.
 */
export async function releaseSeatsForTrip(tripId, { session } = {}) {
  const id = toObjectId(tripId, 'trip');
  return inTransaction(async (s) => {
    const res = await collections.seatReservations.updateMany(
      { tripId: id, active: true },
      { $set: { status: 'RELEASED', active: false, expiresAt: null, updatedAt: new Date() } },
      { session: s },
    );
    return { released: res.modifiedCount };
  }, session);
}

/**
 * Expire a booking's HELD rows — the reservation half of the booking-level
 * sweep (DATABASE §6.2). CONFIRMED rows are left alone: payment succeeded,
 * so they are not lapsed holds. The future bookings module flips the
 * booking document itself inside the SAME transaction by passing its
 * session here. Returns `{ expired }`. Requires an actor (401/403).
 */
export async function expireHoldsForBooking(bookingId, { session, actor } = {}) {
  const booking = await loadBooking(bookingId);
  assertBookingOwnership(booking, actor);
  return inTransaction(async (s) => {
    const res = await collections.seatReservations.updateMany(
      { bookingId: booking._id, status: 'HELD', active: true },
      { $set: { status: 'EXPIRED', active: false, updatedAt: new Date() } },
      { session: s },
    );
    return { expired: res.modifiedCount };
  }, session);
}

/**
 * Reservation-level sweep (DATABASE §6.3, secondary safety net): flip every
 * stale HELD row to EXPIRED/active:false. Idempotent — a second run frees
 * nothing. A single statement: each document flips atomically, so no
 * transaction is needed (independent rows). Returns `{ expired }`.
 */
export async function sweepExpiredHolds({ now = new Date() } = {}) {
  const res = await collections.seatReservations.updateMany(
    { status: 'HELD', active: true, expiresAt: { $lt: now } },
    { $set: { status: 'EXPIRED', active: false, updatedAt: new Date() } },
  );
  if (res.modifiedCount > 0) {
    logger.warn(`[inventory] sweep expired ${res.modifiedCount} stale hold(s)`);
  }
  return { expired: res.modifiedCount };
}

/**
 * True when a `holdSeats` failure is worth retrying after a sweep (the
 * bookings module's bounded retry loop, ARCHITECTURE §5): a seat conflict
 * in composition mode (E11000 reported as this 409), a raw duplicate key
 * (a PNR collision), or a transient transaction error the driver could not
 * absorb. Validation failures, cancelled trips and exhausted attempts are
 * terminal and must surface to the caller.
 */
export function isRetryableHoldError(err) {
  if (isDuplicateKey(err)) return true;
  if (isTransient(err)) return true;
  return err?.statusCode === 409 && err?.message === SEATS_TAKEN_MSG;
}

/**
 * Ownership gate (requirement 8, BR-017): the actor must be an admin, the
 * logged-in user who owns the booking, or the phone number it was placed
 * with. No actor at all, or an actor presenting no identity → 401; an
 * identity that simply doesn't match → 403.
 */
export function assertBookingOwnership(booking, actor) {
  if (!booking) throw notFound('Booking not found.');
  if (actor == null) throw unauthorized('Authentication required to manage this booking.');
  if (actor.role === 'admin') return booking;

  const hasIdentity = actor.userId != null || Boolean(actor.phone);
  if (!hasIdentity) throw unauthorized('Authentication required to manage this booking.');

  const userMatch =
    actor.userId != null && booking.userId != null &&
    String(actor.userId) === String(booking.userId);
  const phoneMatch =
    Boolean(actor.phone) && Boolean(booking.phone) && actor.phone === booking.phone;
  if (!userMatch && !phoneMatch) {
    throw forbidden('You do not own this booking.');
  }
  return booking;
}
