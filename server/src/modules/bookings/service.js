/**
 * Bookings service — the booking lifecycle (docs/ARCHITECTURE.md §2).
 *
 * This module owns the `bookings` collection: *only* this service changes a
 * booking's status. It exists because `payments` must reach a booking
 * transition through a bookings service method rather than writing the
 * document itself (ARCHITECTURE §3, dependency direction `payments → bookings`).
 *
 * Implemented here: creation with seat hold + PNR generation (one
 * transaction, bounded retry on seat races), e-ticket details with lazy
 * hold expiry, cancellation with the tiered refund (BR-014, DATABASE §9),
 * my-bookings history, the lapsed-booking sweep (DATABASE §6.2), and the
 * payment-facing surface — PNR lookup, ownership, payability checks (state,
 * seat-hold expiry, departure cutoff) and the `PENDING_PAYMENT → BOOKED` /
 * `→ EXPIRED` transitions.
 *
 * The frontend is never trusted for money or state: fare is computed here
 * from trip geometry (BR-007) and every status transition is guarded.
 *
 * Ids arriving as strings (URL params, the JWT `sub`) are cast here — the
 * driver compares ObjectId to ObjectId and would otherwise silently match
 * nothing.
 */
import { randomBytes } from 'node:crypto';
import { collections } from '../../models/index.js';
import { badRequest, notFound, conflict, unauthorized } from '../../utils/httpError.js';
import { insertDoc, setPatch } from '../../utils/documents.js';
import { toObjectId, toOptionalObjectId } from '../../utils/ids.js';
import { withTransaction } from '../../utils/transaction.js';
import { logger } from '../../utils/logger.js';
import {
  HOLD_TTL_MS,
  assertBookingOwnership,
  confirmHolds,
  expireHoldsForBooking,
  findFreeSeats,
  holdSeats,
  isRetryableHoldError,
  releaseHolds,
  sweepExpiredHolds,
} from '../inventory/index.js';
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

/** Booking closes 2 hours before departure (AGENTS.md). */
export const CUTOFF_MS = 2 * 60 * 60 * 1000;

/** Public lookup key, e.g. `RTB-K7Q2M9` or `RTB-000001`. */
const PNR_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,63}$/;

/** New PNRs: `RTB-` + 6 chars from `[A-Z2-9]` (0/1 kept out of the pool). */
const PNR_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';

const CLASS_CODES = ['AC_SITTING', 'SNIGDHA', 'SHOVAN'];
const GENDERS = ['M', 'F', 'O'];
const PHONE_RE = /^\d{10,15}$/; // BR-018 — guest ownership proof
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Bounded retry for seat races (ARCHITECTURE §5). */
const CREATE_ATTEMPTS = 5;

/** System identity for sweeps — inventory requires an actor (requirement 8). */
const SYSTEM_ACTOR = { role: 'admin' };

/** Normalise and validate a PNR coming from the URL. */
export function parsePnr(pnr) {
  const value = String(pnr ?? '').trim().toUpperCase();
  if (!PNR_PATTERN.test(value)) throw badRequest('Invalid PNR format.');
  return value;
}

/** Resolve a PNR to a booking document, or 404. */
export async function loadByPnr(pnr) {
  const value = parsePnr(pnr);
  const booking = await collections.bookings.findOne({ pnr: value });
  if (!booking) throw notFound('Booking not found.');
  return booking;
}

/** Resolve an id to a booking document, or 404 (read-only). */
export async function loadById(bookingId) {
  const _id = toObjectId(bookingId, 'booking');
  const booking = await collections.bookings.findOne({ _id });
  if (!booking) throw notFound('Booking not found.');
  return booking;
}

/**
 * The booking a caller is allowed to act on: exists + ownership proven
 * (401 no identity, 403 wrong owner — inventory's gate, reused verbatim).
 */
export async function getOwnedBooking(pnr, actor) {
  const booking = await loadByPnr(pnr);
  assertBookingOwnership(booking, actor);
  return booking;
}

/**
 * Flip a lapsed `PENDING_PAYMENT` booking to `EXPIRED` and free its seats,
 * in ONE transaction (DATABASE §8): the booking document and its N
 * reservations must not disagree about whether the hold is alive.
 *
 * Idempotent — a booking already moved by a concurrent sweep yields `null`
 * and changes nothing. Returns the updated booking, or `null`.
 */
export async function expireLapsedBooking(bookingId, { actor } = {}) {
  const _id = toObjectId(bookingId, 'booking');
  return withTransaction(async (session) => {
    const updated = await collections.bookings.findOneAndUpdate(
      { _id, status: 'PENDING_PAYMENT' },
      { $set: { status: 'EXPIRED', expiresAt: null, updatedAt: new Date() } },
      { session, returnDocument: 'after' },
    );
    if (!updated) return null;
    await expireHoldsForBooking(_id, { session, actor });
    return updated;
  });
}

/**
 * Resolve a PNR to a booking that is genuinely safe to charge right now.
 *
 * Checks, in order: ownership → state machine → seat-hold liveness →
 * departure cutoff → trip still operating. A lapsed hold is not just
 * reported, it is *closed out* (booking EXPIRED + seats freed) before the
 * 409 is thrown, so a dead hold can never be paid for.
 *
 * This is the only entry point `payments` uses to reach a booking.
 */
export async function getPayableBooking(pnr, actor, now = new Date()) {
  const booking = await getOwnedBooking(pnr, actor);

  if (booking.status === 'BOOKED') throw conflict('This booking is already paid.');
  if (booking.status !== 'PENDING_PAYMENT') {
    throw conflict(`This booking is ${booking.status} and can no longer be paid.`);
  }

  if (booking.expiresAt && booking.expiresAt.getTime() <= now.getTime()) {
    await expireLapsedBooking(booking._id, { actor });
    throw conflict('Your seat hold expired before payment completed — please search again.');
  }

  const trip = await collections.trips.findOne({ _id: booking.tripId });
  if (!trip) throw notFound('Trip not found.');
  if (trip.status !== 'SCHEDULED') {
    throw conflict('This train is no longer operating — the booking cannot be paid.');
  }

  const stop = (trip.stops ?? []).find((s) => s.seq === booking.boardSeq);
  const departureAt = stop?.departureAt;
  if (departureAt instanceof Date && departureAt.getTime() - now.getTime() < CUTOFF_MS) {
    throw conflict('Booking has closed — this train departs in under 2 hours.');
  }

  return booking;
}

/**
 * `PENDING_PAYMENT → BOOKED`, linking the payment. The caller owns the
 * transaction (`session` is mandatory) so the payment record and the seat
 * reservations flip with it — DATABASE §8.
 *
 * Returns the updated booking, or `null` when the booking was no longer
 * `PENDING_PAYMENT`. **`null` is how duplicate confirmation is detected**:
 * a second settle attempt finds nothing to transition and must not write
 * again (requirement 6).
 */
export async function markPaid(bookingId, { paymentId, session } = {}) {
  if (!session) throw new Error('bookings.markPaid requires an open transaction session.');
  const _id = toObjectId(bookingId, 'booking');
  return collections.bookings.findOneAndUpdate(
    { _id, status: 'PENDING_PAYMENT' },
    {
      $set: {
        status: 'BOOKED',
        paymentId: toOptionalObjectId(paymentId, 'Payment'),
        expiresAt: null,
        updatedAt: new Date(),
      },
    },
    { session, returnDocument: 'after' },
  );
}

/**
 * `PENDING_PAYMENT → EXPIRED` for a booking whose hold lapsed *after* a
 * charge came back. Runs inside the caller's transaction so an aborted
 * settle leaves the booking untouched.
 */
export async function markExpired(bookingId, { session } = {}) {
  if (!session) throw new Error('bookings.markExpired requires an open transaction session.');
  const _id = toObjectId(bookingId, 'booking');
  return collections.bookings.findOneAndUpdate(
    { _id, status: 'PENDING_PAYMENT' },
    { $set: { status: 'EXPIRED', expiresAt: null, updatedAt: new Date() } },
    { session, returnDocument: 'after' },
  );
}

/**
 * Inventory half of a successful payment: HELD → CONFIRMED inside the
 * caller's transaction. Delegates to `inventory` so the payments module's
 * only cross-module edge stays `payments → bookings` (ARCHITECTURE §3) —
 * `inventory` remains the sole writer of `seat_reservations`.
 */
export async function confirmSeats(bookingId, { session, actor } = {}) {
  if (!session) throw new Error('bookings.confirmSeats requires an open transaction session.');
  const _id = toObjectId(bookingId, 'booking');
  return confirmHolds(_id, { session, actor });
}

/* ------------------------------------------------------------------ helpers */

/** Fresh public reference — regenerated on every create attempt. */
function generatePnr() {
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) out += PNR_ALPHABET[bytes[i] % PNR_ALPHABET.length];
  return `RTB-${out}`;
}

/**
 * PNR + phone is the documented guest ownership proof (ARCHITECTURE §4):
 * an explicit phone claim wins, else the signed-in identity, else 400 so
 * the client can prompt for the phone.
 */
function resolveOwner(phone, actor, action) {
  if (phone) return { phone: String(phone).trim() };
  if (actor) return actor;
  throw badRequest(`Provide the phone number used at booking, or sign in, to ${action}.`);
}

/**
 * Lazy expiry (DATABASE §6.2): a lapsed `PENDING_PAYMENT` booking is
 * closed out — status `EXPIRED`, seats freed — before it is read or acted
 * on. Already-final documents pass through untouched.
 */
async function closeIfLapsed(booking) {
  if (booking.status !== 'PENDING_PAYMENT') return booking;
  if (!booking.expiresAt || booking.expiresAt.getTime() > Date.now()) return booking;
  const expired = await expireLapsedBooking(booking._id, { actor: SYSTEM_ACTOR });
  return expired ?? booking;
}

/** Payment facts for a ticket — the booking document carries only the link. */
async function loadPayment(booking) {
  if (!booking.paymentId) return null;
  return collections.payments.findOne({ _id: booking.paymentId });
}

/** Ticket seat label: `A1` when the number already carries the coach. */
function seatLabel(coachCode, seatNumber) {
  if (!seatNumber) return null;
  if (coachCode && seatNumber.startsWith(coachCode)) return seatNumber;
  return coachCode ? `${coachCode}${seatNumber}` : seatNumber;
}

/**
 * The public e-ticket projection — every field the ticket and account
 * screens read. Fare and refund come straight from the document (computed
 * at write time here, never re-derived from client input).
 */
function presentDetails(booking, { trip, train, payment = null } = {}) {
  const board = trip.stops.find((s) => s.seq === booking.boardSeq) ?? trip.stops[booking.boardSeq];
  const alight = trip.stops.find((s) => s.seq === booking.alightSeq) ?? trip.stops[booking.alightSeq];
  const departureAt = new Date(board.departureAt);
  const arrivalAt = new Date(alight.arrivalAt ?? alight.departureAt);
  const paid =
    booking.status === 'BOOKED' ||
    booking.status === 'REFUNDED' ||
    booking.cancelReason === 'Cancelled after payment (refund applied)';

  return {
    pnr: booking.pnr,
    status: booking.status,
    date: booking.serviceDate,
    phone: booking.phone,
    email: booking.email ?? null,
    createdAt: booking.createdAt,
    trainName: train?.name ?? null,
    trainNumber: train?.number ?? null,
    className: CLASS_NAMES[booking.classCode] ?? booking.classCode,
    classCode: booking.classCode,
    totalFare: booking.totalFare,
    farePerPassenger: booking.farePerPassenger,
    refundAmount: booking.refundAmount ?? null,
    refundPercent: booking.refundPercent ?? null,
    cancelledAt: booking.cancelledAt ?? null,
    // Last moment a refund can still be earned — departure minus 12h (§9).
    cancelDeadline: new Date(departureAt.getTime() - 12 * 60 * 60 * 1000),
    expiresAt: booking.expiresAt ?? null,
    journey: {
      fromName: booking.journeyFromName,
      fromCode: booking.boardStationCode,
      toName: booking.journeyToName,
      toCode: booking.alightStationCode,
      departureTime: dhakaHhMm(departureAt),
      arrivalTime: dhakaHhMm(arrivalAt),
      arrivalNextDay: dhakaDayIndex(arrivalAt) > dhakaDayIndex(departureAt),
      durationMinutes: Math.round((arrivalAt - departureAt) / 60_000),
      distanceKm: alight.kmFromOrigin - board.kmFromOrigin,
    },
    passengers: booking.passengers.map((p) => ({
      name: p.name,
      age: p.age,
      gender: p.gender,
      seat: seatLabel(p.coachCode, p.seatNumber),
      coachCode: p.coachCode ?? null,
      seatNumber: p.seatNumber ?? null,
    })),
    payment: {
      status: paid ? 'PAID' : 'PENDING',
      method: payment?.method ?? null,
      transactionId: payment?.transactionId ?? null,
      paidAt: payment?.paidAt ?? null,
    },
  };
}

/* -------------------------------------------------------------------- sweep */

/**
 * Booking-level sweep (DATABASE §6.2): close every lapsed
 * `PENDING_PAYMENT` booking — status → EXPIRED and its seats freed — one
 * transaction per booking via `expireLapsedBooking`. Runs at the start of
 * every create so a dead hold can never race a fresh one for a seat;
 * lazy expiry on details/cancel/pay covers single documents.
 * Returns `{ expired }`.
 */
export async function sweepExpiredBookings({ now = new Date(), limit = 100 } = {}) {
  const lapsed = await collections.bookings
    .find(
      { status: 'PENDING_PAYMENT', expiresAt: { $lte: now } },
      { projection: { _id: 1 } },
    )
    .limit(limit)
    .toArray();
  let expired = 0;
  for (const row of lapsed) {
    if (await expireLapsedBooking(row._id, { actor: SYSTEM_ACTOR })) expired += 1;
  }
  if (expired > 0) logger.warn(`[bookings] sweep expired ${expired} lapsed booking(s)`);
  return { expired };
}

/* ---------------------------------------------------------------- creation */

/** Shape and validate the raw body; throws 400 with a field-level message. */
function shapeCreateInput(body) {
  const trainNumber = String(body.trainNumber ?? '').trim().toUpperCase();
  const date = String(body.date ?? '').trim();
  const classCode = String(body.classCode ?? '').trim().toUpperCase();
  const from = String(body.from ?? '').trim().toUpperCase();
  const to = String(body.to ?? '').trim().toUpperCase();
  const phone = String(body.phone ?? '').trim();
  const emailRaw = body.email == null ? '' : String(body.email).trim();

  if (!trainNumber) throw badRequest('trainNumber is required.');
  if (!DATE_RE.test(date) || !isRealCalendarDate(date)) {
    throw badRequest('date must be a real calendar date as YYYY-MM-DD.');
  }
  if (!CLASS_CODES.includes(classCode)) throw badRequest(`Unknown classCode "${classCode}".`);
  if (!from || !to) throw badRequest('from and to are required station codes.');
  if (from === to) throw badRequest('from and to must be different stations.');
  if (!PHONE_RE.test(phone)) throw badRequest('phone must be 10–15 digits (BR-018).');
  if (emailRaw && !EMAIL_RE.test(emailRaw)) throw badRequest('Invalid email address.');

  // Journey window in Dhaka days (BR-002): today … today + 30.
  const today = dhakaDate(Date.now());
  const lastDay = dhakaDate(Date.now() + MAX_ADVANCE_DAYS * DAY_MS);
  if (date < today) throw badRequest('Travel date has already passed.');
  if (date > lastDay) {
    throw badRequest(`Bookings open at most ${MAX_ADVANCE_DAYS} days ahead (BR-002).`);
  }

  const raw = body.passengers;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) {
    throw badRequest('A booking needs 1 to 4 passengers (BR-005).');
  }
  const passengers = raw.map((p, i) => {
    const label = `Passenger ${i + 1}`;
    const name = String(p?.name ?? '').trim();
    const age = Number(p?.age);
    const gender = String(p?.gender ?? '').trim().toUpperCase();
    if (!name) throw badRequest(`${label}: name is required.`);
    if (!Number.isInteger(age) || age < 1 || age > 120) {
      throw badRequest(`${label}: age must be a whole number between 1 and 120.`);
    }
    if (!GENDERS.includes(gender)) throw badRequest(`${label}: gender must be M, F or O.`);
    return { name, age, gender };
  });

  return { trainNumber, date, classCode, from, to, phone, email: emailRaw || null, passengers };
}

/**
 * Train → trip → segment geometry, in the documented order: unknown train
 * or journey → 404, cancelled trip → 409, inside the 2-hour cutoff → 400
 * (EC-005). Fare is derived from this geometry, never from the body.
 */
async function resolveJourney({ trainNumber, date, from, to }) {
  const train = await collections.trains.findOne({ number: trainNumber, active: true });
  if (!train) throw notFound('No active train runs under that train number.');

  const trip = await collections.trips.findOne({
    serviceDate: date,
    trainId: train._id,
    'stops.stationCode': { $all: [from, to] },
  });
  const boardSeq = trip ? trip.stops.findIndex((s) => s.stationCode === from) : -1;
  const alightSeq = trip ? trip.stops.findIndex((s) => s.stationCode === to) : -1;
  if (!trip || boardSeq < 0 || alightSeq < 0 || boardSeq >= alightSeq) {
    throw notFound('That train does not run from your origin to your destination on this date.');
  }
  if (trip.status === 'CANCELLED') {
    throw conflict('This trip has been cancelled — no seats can be sold.');
  }

  const board = trip.stops[boardSeq];
  const departureAt = new Date(board.departureAt);
  if (departureAt.getTime() - Date.now() < CUTOFF_MS) {
    throw badRequest('Booking closed — this train departs in under 2 hours.');
  }

  return { train, trip, boardSeq, alightSeq, board, alight: trip.stops[alightSeq] };
}

/**
 * Create a booking from a validated body: fare is computed HERE from trip
 * geometry (BR-007 — the body's `fare`/`status`/`refund` fields are never
 * read), a fresh `RTB-` PNR is generated, and the booking document plus
 * its N seat holds land in ONE transaction (DATABASE §8). The seat read
 * (`findFreeSeats`) is advisory and stays outside the transaction (§8); on
 * a unique-index race the bounded retry sweeps stale holds, re-selects
 * seats, and tries again (ARCHITECTURE §5) — sold out is a terminal 409.
 *
 * @param {object} body raw request body
 * @param {object|null} actor `optionalAuth` identity, or null for a guest
 * @returns the presented booking (the route answers 201)
 */
export async function createBooking(body = {}, actor = null) {
  const input = shapeCreateInput(body);
  const { train, trip, boardSeq, alightSeq, board, alight } = await resolveJourney(input);

  const distanceKm = alight.kmFromOrigin - board.kmFromOrigin;
  const farePerPassenger = fareFor(input.classCode, distanceKm);
  const totalFare = farePerPassenger * input.passengers.length;

  // Lazy hygiene first: a lapsed booking must never race a fresh one for
  // the same seat (DATABASE §6.2/§6.3).
  await sweepExpiredBookings();
  await sweepExpiredHolds();

  let lastError = null;
  for (let attempt = 1; attempt <= CREATE_ATTEMPTS; attempt += 1) {
    // First-free READ outside the transaction: its 409 (class sold out)
    // is terminal and must not be swallowed by the retry loop.
    const seats = await findFreeSeats({
      tripId: trip._id,
      boardSeq,
      alightSeq,
      classCode: input.classCode,
      count: input.passengers.length,
    });

    try {
      const booking = await withTransaction(async (session) => {
        // Fresh PNR + document per attempt: a duplicate key (or a transient
        // abort the driver re-runs) always starts from new identities —
        // never a half-written document.
        const bookingDoc = await insertDoc(
          collections.bookings,
          {
            pnr: generatePnr(),
            tripId: trip._id,
            routeId: trip.routeId,
            serviceDate: input.date,
            classCode: input.classCode,
            boardSeq,
            alightSeq,
            boardStationCode: input.from,
            alightStationCode: input.to,
            journeyFromName: board.stationName,
            journeyToName: alight.stationName,
            passengers: input.passengers.map((p, i) => ({
              ...p,
              seatId: seats[i].seatId,
              coachCode: seats[i].coachCode,
              seatNumber: seats[i].seatNumber,
            })),
            farePerPassenger,
            totalFare,
            currency: 'BDT',
            userId: actor?.userId ? toObjectId(actor.userId, 'User') : null,
            phone: input.phone,
            email: input.email,
            status: 'PENDING_PAYMENT',
            expiresAt: new Date(Date.now() + HOLD_TTL_MS),
            refundAmount: null,
            refundPercent: null,
            cancelledAt: null,
            cancelReason: null,
            paymentId: null,
          },
          { session },
        );

        const held = await holdSeats(
          {
            tripId: trip._id,
            bookingId: bookingDoc._id,
            boardSeq,
            alightSeq,
            seats: seats.map((s, i) => ({ seatId: s.seatId, passengerIndex: i })),
            ttlMs: HOLD_TTL_MS,
            actor,
          },
          { session },
        );

        // The reservation deadline is authoritative (DATABASE §6): mirror it.
        await collections.bookings.updateOne(
          { _id: bookingDoc._id },
          { $set: setPatch({ expiresAt: held.expiresAt }) },
          { session },
        );
        return { ...bookingDoc, expiresAt: held.expiresAt };
      });

      return presentDetails(booking, { trip, train, payment: null });
    } catch (err) {
      lastError = err;
      if (!isRetryableHoldError(err)) throw err;
      // Lazy reclamation (§6.1): free dead holds, then re-select and retry.
      await sweepExpiredHolds();
    }
  }
  throw lastError ?? conflict('Could not reserve those seats — please try again.');
}

/* ------------------------------------------------------------------ details */

/**
 * The e-ticket view: exists + ownership proven (401 no identity, 403 wrong
 * owner), a lapsed hold lazily closed out, then the full projection with
 * train, journey and payment facts.
 */
export async function getBookingDetails({ pnr, phone = null, actor = null } = {}) {
  const owner = resolveOwner(phone, actor, 'view this ticket');
  let booking = await loadByPnr(pnr);
  assertBookingOwnership(booking, owner);
  booking = await closeIfLapsed(booking);

  const trip = await collections.trips.findOne({ _id: booking.tripId });
  if (!trip) throw notFound('Trip not found.');
  const train = await collections.trains.findOne({ _id: trip.trainId });
  const payment = await loadPayment(booking);
  return presentDetails(booking, { trip, train, payment });
}

/* -------------------------------------------------------------- cancellation */

/**
 * Cancel with the tiered refund (BR-014, DATABASE §9): `BOOKED` >48h → 90%,
 * >12h → 50%, ≤12h → 0%; a pre-payment (`PENDING_PAYMENT`) cancel always
 * refunds 0% — nothing was ever charged. The status flip and the seat
 * release happen in ONE transaction behind a guarded update, so a double
 * cancel loses the race with a 400 instead of refunding twice (§8).
 * Returns `{ booking, refund: { amount, percent } }`.
 */
export async function cancelBooking({ pnr, phone = null, actor = null } = {}) {
  const owner = resolveOwner(phone, actor, 'cancel this booking');
  let booking = await loadByPnr(pnr);
  assertBookingOwnership(booking, owner);

  booking = await closeIfLapsed(booking);
  if (booking.status !== 'PENDING_PAYMENT' && booking.status !== 'BOOKED') {
    throw badRequest(`This booking is ${booking.status} and can no longer be cancelled.`);
  }

  const trip = await collections.trips.findOne({ _id: booking.tripId });
  if (!trip) throw notFound('Trip not found.');
  const board = trip.stops.find((s) => s.seq === booking.boardSeq) ?? trip.stops[booking.boardSeq];
  const departureAt = board ? new Date(board.departureAt) : null;
  if (!departureAt || departureAt.getTime() <= Date.now()) {
    throw badRequest('This train has already departed — the booking can no longer be cancelled.');
  }

  const wasPaid = booking.status === 'BOOKED';
  const hours = (departureAt.getTime() - Date.now()) / 3_600_000;
  const percent = !wasPaid ? 0 : hours > 48 ? 90 : hours > 12 ? 50 : 0;
  const amount = Math.round((booking.totalFare * percent) / 100);
  const nextStatus = amount > 0 ? 'REFUNDED' : 'CANCELLED';

  await withTransaction(async (session) => {
    // Guarded flip: whoever loses the double-cancel race modifies 0 rows.
    const res = await collections.bookings.updateOne(
      { _id: booking._id, status: booking.status },
      {
        $set: {
          status: nextStatus,
          refundAmount: amount,
          refundPercent: percent,
          cancelledAt: new Date(),
          cancelReason: wasPaid
            ? 'Cancelled after payment (refund applied)'
            : 'Cancelled before payment',
          expiresAt: null,
          updatedAt: new Date(),
        },
      },
      { session },
    );
    if (res.modifiedCount !== 1) {
      throw badRequest('This booking has already been cancelled.');
    }
    await releaseHolds(booking._id, { session, actor: owner });
  });

  const updated = await loadById(booking._id);
  const train = await collections.trains.findOne({ _id: trip.trainId });
  const payment = await loadPayment(updated);
  return {
    booking: presentDetails(updated, { trip, train, payment }),
    refund: { amount, percent },
  };
}

/* ------------------------------------------------------------------ history */

/**
 * History for one owner (FR-BKG-006): a signed-in actor sees their account
 * (by userId, plus guest bookings claimed by their phone); callers without
 * a token pass `?phone=` — the documented guest ownership proof (§4).
 * No identity at all → 401 so the client can bounce to login.
 * Newest first; capped at 100 rows (no pagination in the MVP UI).
 */
export async function listBookings({ actor = null, phone = null } = {}) {
  const clauses = [];
  if (actor?.userId != null) clauses.push({ userId: toObjectId(actor.userId, 'User') });
  if (actor?.phone) clauses.push({ phone: actor.phone });
  if (clauses.length === 0 && phone) clauses.push({ phone: String(phone).trim() });
  if (clauses.length === 0) {
    throw unauthorized('Sign in to see your bookings, or provide a phone number.');
  }
  const filter = clauses.length === 1 ? clauses[0] : { $or: clauses };

  const rows = await collections.bookings
    .find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .toArray();

  // trainName/trainNumber live on the train — two batched joins, not N.
  // Joined ids are hex strings in the documents; the driver needs real
  // ObjectIds to match them.
  const tripIds = [...new Set(rows.map((r) => String(r.tripId)))].map((id) => toObjectId(id, 'Trip id'));
  const trips = tripIds.length
    ? await collections.trips.find({ _id: { $in: tripIds } }).toArray()
    : [];
  const trainIds = [...new Set(trips.map((t) => String(t.trainId)))].map((id) => toObjectId(id, 'Train id'));
  const trains = trainIds.length
    ? await collections.trains.find({ _id: { $in: trainIds } }).toArray()
    : [];
  const trainById = new Map(trains.map((t) => [String(t._id), t]));
  const trainByTrip = new Map(
    trips.map((t) => [String(t._id), trainById.get(String(t.trainId)) ?? null]),
  );

  return rows.map((b) => {
    const train = trainByTrip.get(String(b.tripId)) ?? null;
    return {
      pnr: b.pnr,
      date: b.serviceDate,
      trainName: train?.name ?? null,
      trainNumber: train?.number ?? null,
      classCode: b.classCode,
      status: b.status,
      totalFare: b.totalFare,
      refundAmount: b.refundAmount ?? null,
    };
  });
}
