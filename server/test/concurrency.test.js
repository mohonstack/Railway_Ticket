/**
 * Concurrency tests for the seat reservation engine.
 *
 * Proves the core guarantee: **overlapping seat reservations cannot both
 * succeed**, while non-overlapping journeys may legitimately share a seat.
 *
 * Requires a replica set (transactions) — `mongodb-memory-server` provides one.
 * Run: node test/concurrency.test.js
 */
import './helpers/env.js';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import { connectTestDatabase, disconnectTestDatabase, collections, getDb } from './helpers/db.js';
import { insertDoc, insertDocs, setPatch, exists, newId } from '../src/utils/documents.js';
import {
  HOLD_TTL_MS,
  getAvailability,
  findFreeSeats,
  holdSeats,
  confirmHolds,
  releaseHolds,
  expireHoldsForBooking,
  sweepExpiredHolds,
  assertBookingOwnership,
} from '../src/modules/inventory/index.js';

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const SECTION = (t) => console.log(`\n=== ${t} ===`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every booking here is placed with this phone — the guest ownership proof. */
const ACTOR = { phone: '01712345678', role: 'user' };
const ADMIN = { role: 'admin' };

/** Run `fn` and return the HTTP status it rejected with (or null on success). */
async function statusOf(fn) {
  try {
    await fn();
    return null;
  } catch (err) {
    return err.statusCode ?? 500;
  }
}

/* ────────────────────────── fixture ────────────────────────── */

let replSet;
let train;
let coach;
let seatDocs = [];
let pnrSeq = 0;

/**
 * Four stops ⇒ three segments:
 *   0 = DHK–TNG, 1 = TNG–AKH, 2 = AKH–CTG.
 * So a Dhaka→Chattogram journey occupies [0,1,2].
 */
const STOPS = [
  { seq: 0, stationCode: 'DHK', stationName: 'Dhaka', arrivalAt: null, departureAt: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'TNG', stationName: 'Tongi', arrivalAt: 22, departureAt: 24, kmFromOrigin: 22 },
  { seq: 2, stationCode: 'AKH', stationName: 'Akhaura', arrivalAt: 255, departureAt: 260, kmFromOrigin: 190 },
  { seq: 3, stationCode: 'CTG', stationName: 'Chattogram', arrivalAt: 370, departureAt: 370, kmFromOrigin: 320 },
];

/** Wipe everything, then seed a fresh train/coach/seats. */
async function setup(seatCount = 10) {
  await Promise.all([
    collections.trains.deleteMany({}),
    collections.coaches.deleteMany({}),
    collections.seats.deleteMany({}),
    collections.trips.deleteMany({}),
    collections.bookings.deleteMany({}),
    collections.seatReservations.deleteMany({}),
  ]);

  train = await insertDoc(collections.trains, { number: '1002', name: 'Meghna Runner', type: 'Express' });
  coach = await insertDoc(collections.coaches, {
    trainId: train._id,
    coachCode: 'A',
    classCode: 'SHOVAN',
    seatCount,
    sortOrder: 1,
  });

  seatDocs = [];
  for (let i = 1; i <= seatCount; i += 1) {
    seatDocs.push(
      await insertDoc(collections.seats, {
        coachId: coach._id,
        seatNumber: `A${i}`,
        position: i % 2 === 1 ? 'WINDOW' : 'AISLE',
        sortOrder: i,
      }),
    );
  }
}

async function makeTrip({ serviceDate = '2026-12-10', status = 'SCHEDULED' } = {}) {
  const base = Date.now() + 3 * 24 * 60 * 60 * 1000;
  return insertDoc(collections.trips, {
    routeId: newId(),
    trainId: train._id,
    serviceDate,
    originDepartureAt: new Date(base),
    status,
    stops: STOPS.map((s) => ({
      seq: s.seq,
      stationCode: s.stationCode,
      stationName: s.stationName,
      arrivalAt: s.arrivalAt === null ? null : new Date(base + s.arrivalAt * 60_000),
      departureAt: new Date(base + s.departureAt * 60_000),
      kmFromOrigin: s.kmFromOrigin,
    })),
  });
}

async function makeBooking(trip, { classCode = 'SHOVAN', boardSeq = 0, alightSeq = 3, passengers = 1, ...overrides } = {}) {
  pnrSeq += 1;
  return insertDoc(collections.bookings, {
    pnr: `RTB-${String(pnrSeq).padStart(6, '0')}`,
    tripId: trip._id,
    routeId: trip.routeId,
    serviceDate: trip.serviceDate,
    classCode,
    boardSeq,
    alightSeq,
    boardStationCode: trip.stops[boardSeq].stationCode,
    alightStationCode: trip.stops[alightSeq].stationCode,
    journeyFromName: trip.stops[boardSeq].stationName,
    journeyToName: trip.stops[alightSeq].stationName,
    passengers: Array.from({ length: passengers }, (_, i) => ({
      name: `Passenger ${i + 1}`,
      age: 30,
      gender: 'M',
    })),
    farePerPassenger: 450,
    totalFare: 450 * passengers,
    phone: '01712345678',
    // Mongoose used to default this — holdSeats only accepts PENDING_PAYMENT.
    status: 'PENDING_PAYMENT',
    ...overrides,
  });
}

/** Per-class availability counts for one segment range. */
async function counts(trip, boardSeq, alightSeq, classCode = 'SHOVAN') {
  const res = await getAvailability({ tripId: trip._id, boardSeq, alightSeq, classCode });
  return (
    res.classes.find((c) => c.classCode === classCode) ?? {
      classCode,
      totalSeats: 0,
      availableSeats: 0,
      occupiedSeats: 0,
      freeSeats: [],
    }
  );
}

/** Advisory read of the first `count` free seats (what a caller would pick). */
const pickSeats = (trip, boardSeq, alightSeq, count = 1) =>
  findFreeSeats({ tripId: trip._id, boardSeq, alightSeq, classCode: 'SHOVAN', count });

/** Claim explicit seat ids for a booking on one segment range. */
const holdOn = (trip, booking, boardSeq, alightSeq, seatIds, { ttlMs, actor } = {}) =>
  holdSeats({
    tripId: trip._id,
    bookingId: booking._id,
    boardSeq,
    alightSeq,
    seats: seatIds.map((seatId, i) => ({ seatId, passengerIndex: i })),
    ...(ttlMs !== undefined ? { ttlMs } : {}),
    ...(actor !== undefined ? { actor } : {}),
  });

/** Pick free seats, then claim them — the normal call path. */
async function hold(trip, booking, boardSeq, alightSeq, { count = 1, ttlMs, actor } = {}) {
  const free = await pickSeats(trip, boardSeq, alightSeq, count);
  return holdOn(trip, booking, boardSeq, alightSeq, free.map((s) => s.seatId), { ttlMs, actor });
}

/** Active reservations whose segment sets intersect — must always be empty. */
async function findOverlap(tripId) {
  const rows = await collections.seatReservations.find({ tripId, active: true }).toArray();
  const overlaps = [];
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      if (String(rows[i].seatId) !== String(rows[j].seatId)) continue;
      const a = new Set(rows[i].segments);
      const shared = rows[j].segments.filter((s) => a.has(s));
      if (shared.length > 0) {
        overlaps.push({ a: rows[i].segments, b: rows[j].segments, shared, seat: rows[i].seatNumber });
      }
    }
  }
  return overlaps;
}

/* ────────────────────────── tests ────────────────────────── */

async function testIndexExists() {
  SECTION('0. The overlap-lock index exists exactly as specified');
  await setup(10);

  const indexes = await collections.seatReservations.indexes();
  const lock = indexes.find(
    (ix) => ix.key?.tripId === 1 && ix.key?.seatId === 1 && ix.key?.segments === 1,
  );

  check('index on {tripId, seatId, segments} exists', Boolean(lock), JSON.stringify(indexes.map((i) => i.name)));
  check('index is unique', lock?.unique === true, JSON.stringify(lock));
  check('index is partial on active: true', lock?.partialFilterExpression?.active === true, JSON.stringify(lock?.partialFilterExpression));
  check('index is multikey over the segments array', lock?.key.segments === 1);

  const bookingIx = indexes.find((ix) => ix.key?.bookingId === 1 && ix.key?.passengerIndex === 1);
  check('unique index on {bookingId, passengerIndex} exists', bookingIx?.unique === true);
}

async function testDirectIndexEnforcement() {
  SECTION('1. The DATABASE rejects overlap by itself (no application code involved)');
  await setup(10);

  const trip = await makeTrip();

  const rowFor = (booking, tripId, seatDoc, segments) => ({
    tripId,
    seatId: seatDoc._id,
    coachId: coach._id,
    coachCode: 'A',
    seatNumber: seatDoc.seatNumber,
    bookingId: booking._id,
    passengerIndex: 0,
    segments,
    boardSeq: 0,
    alightSeq: 3,
    boardStationCode: 'DHK',
    alightStationCode: 'CTG',
    status: 'HELD',
    active: true,
    expiresAt: new Date(Date.now() + HOLD_TTL_MS),
  });

  const b1 = await makeBooking(trip);
  await insertDoc(collections.seatReservations, rowFor(b1, trip._id, seatDocs[0], [0, 1, 2]));

  const dupCode = async (segments) => {
    const b = await makeBooking(trip);
    try {
      await insertDoc(collections.seatReservations, rowFor(b, trip._id, seatDocs[0], segments));
      return null;
    } catch (err) {
      return err.code;
    }
  };

  check('raw insert of overlapping [1,2] after [0,1,2] → E11000', (await dupCode([1, 2])) === 11000);
  check('raw insert of partially overlapping [0] → E11000', (await dupCode([0])) === 11000);
  check('raw insert of identical segments → E11000', (await dupCode([0, 1, 2])) === 11000);

  // Same seat, DISJOINT segments → allowed (a seat is reusable across hops).
  // Uses a separate seat: seatDocs[0] still carries b1's [0,1,2] claim.
  const b2 = await makeBooking(trip);
  const b3 = await makeBooking(trip);
  let disjointOk = true;
  try {
    await insertDoc(collections.seatReservations, rowFor(b2, trip._id, seatDocs[1], [0]));
    await insertDoc(collections.seatReservations, rowFor(b3, trip._id, seatDocs[1], [1, 2]));
  } catch {
    disjointOk = false;
  }
  check('raw insert of disjoint [0] then [1,2] on same seat → allowed', disjointOk);

  // Same seat, DIFFERENT trip → independent inventory (requirement 1).
  const trip2 = await makeTrip({ serviceDate: '2026-12-11' });
  const b4 = await makeBooking(trip2);
  let crossTripOk = true;
  try {
    await insertDoc(collections.seatReservations, rowFor(b4, trip2._id, seatDocs[0], [0, 1, 2]));
  } catch {
    crossTripOk = false;
  }
  check('same seat, different trip → allowed (inventory is trip-scoped)', crossTripOk);

  // Deactivating a row drops it out of the partial index.
  await collections.seatReservations.updateOne({ bookingId: b1._id }, { $set: { active: false } });
  const b5 = await makeBooking(trip);
  let reinsertOk = true;
  try {
    await insertDoc(collections.seatReservations, rowFor(b5, trip._id, seatDocs[0], [0, 1, 2]));
  } catch {
    reinsertOk = false;
  }
  check('after active:false the same segments can be claimed again', reinsertOk);
}

async function testConcurrentOverlap() {
  SECTION('2. ★ CONCURRENCY: 12 racing bookings, ONE seat, overlapping journey');
  await setup(1);

  const trip = await makeTrip();
  const attempts = 12;
  const bookings = await Promise.all(Array.from({ length: attempts }, () => makeBooking(trip)));

  // Everyone pre-reads the same single free seat, then races to claim it.
  const target = await pickSeats(trip, 0, 3, 1);

  const results = await Promise.allSettled(
    bookings.map((b) => holdOn(trip, b, 0, 3, target.map((s) => s.seatId))),
  );

  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected');

  check(`exactly 1 of ${attempts} concurrent holds succeeded`, won.length === 1, `won=${won.length}`);
  check('every loser was rejected', lost.length === attempts - 1, `lost=${lost.length}`);
  check(
    'losers got 409 conflict, never a 500',
    lost.every((r) => r.reason?.statusCode === 409),
    lost.map((r) => `${r.reason?.statusCode}:${r.reason?.message}`).join(' | '),
  );

  const stored = await collections.seatReservations.countDocuments({ tripId: trip._id, active: true });
  check('exactly 1 active reservation row exists', stored === 1, `rows=${stored}`);

  const overlaps = await findOverlap(trip._id);
  check('no overlapping segment pairs among active rows', overlaps.length === 0, JSON.stringify(overlaps));

  const { availableSeats } = await counts(trip, 0, 3);
  check('availability dropped 1 → 0', availableSeats === 0, `available=${availableSeats}`);
}

async function testConcurrentOverlapMultiPassenger() {
  SECTION('3. ★ CONCURRENCY: two 2-passenger groups race for 3 seats (all-or-nothing)');
  await setup(3);

  const trip = await makeTrip();
  const [b1, b2] = await Promise.all([
    makeBooking(trip, { passengers: 2 }),
    makeBooking(trip, { passengers: 2 }),
  ]);

  // Both groups pre-read the same two free seats, then race to claim them.
  const target = await pickSeats(trip, 0, 3, 2);
  const seatIds = target.map((s) => s.seatId);

  const results = await Promise.allSettled([
    holdOn(trip, b1, 0, 3, seatIds),
    holdOn(trip, b2, 0, 3, seatIds),
  ]);

  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected');

  check('exactly one group of 2 won', won.length === 1, `won=${won.length}`);
  check(
    'the other group was rejected with 409',
    lost.length === 1 && lost[0].reason?.statusCode === 409,
    lost[0]?.reason?.message,
  );

  const winner = results[0].status === 'fulfilled' ? b1 : b2;
  const loser = results[0].status === 'fulfilled' ? b2 : b1;

  const winnerRows = await collections.seatReservations.countDocuments({ bookingId: winner._id, active: true });
  check('winner holds exactly 2 seats', winnerRows === 2, `rows=${winnerRows}`);

  const loserRows = await collections.seatReservations.countDocuments({ bookingId: loser._id });
  check('loser left ZERO seats behind (transaction rolled back)', loserRows === 0, `rows=${loserRows}`);

  const { availableSeats } = await counts(trip, 0, 3);
  check('availability shows 1 seat left', availableSeats === 1, `available=${availableSeats}`);

  const overlaps = await findOverlap(trip._id);
  check("no overlap among the winner's seats", overlaps.length === 0, JSON.stringify(overlaps));
}

async function testDisjointSegmentsShareSeat() {
  SECTION('4. Segment awareness: non-overlapping journeys SHARE one seat');
  await setup(1); // a single seat makes the sharing unmistakable

  const trip = await makeTrip();
  const seatId = seatDocs[0]._id;

  const b1 = await makeBooking(trip, { boardSeq: 0, alightSeq: 1 });
  const b2 = await makeBooking(trip, { boardSeq: 1, alightSeq: 3 });

  await holdOn(trip, b1, 0, 1, [seatId]);
  await holdOn(trip, b2, 1, 3, [seatId]);

  const rows = await collections.seatReservations.find({ tripId: trip._id, active: true }).toArray();
  check('both holds succeeded on the SAME single seat', rows.length === 2 && rows.every((r) => String(r.seatId) === String(seatId)), `rows=${rows.length}`);
  check(
    'they occupy disjoint segments',
    JSON.stringify(rows.map((r) => r.segments).sort()) === JSON.stringify([[0], [1, 2]]),
    JSON.stringify(rows.map((r) => r.segments)),
  );

  const overlaps = await findOverlap(trip._id);
  check('overlap detector agrees there is none', overlaps.length === 0, JSON.stringify(overlaps));

  // The full journey needs segment 0 AND 1,2 → the union of both holds blocks it.
  const b3 = await makeBooking(trip);
  const fullJourneyCode = await statusOf(() => holdOn(trip, b3, 0, 3, [seatId]));
  check(
    'full Dhaka→Chattogram journey is blocked by the union of the two hops',
    fullJourneyCode === 409,
    `got ${fullJourneyCode}`,
  );

  const { availableSeats } = await counts(trip, 0, 3);
  check('full-route availability reports 0 free', availableSeats === 0, `available=${availableSeats}`);

  const hop = await counts(trip, 0, 1);
  check('segment [0] alone reports 0 free (seat taken for that hop)', hop.availableSeats === 0, `available=${hop.availableSeats}`);

  const hop2 = await counts(trip, 2, 3);
  check('segment [2] alone reports 0 free (seat taken for that hop)', hop2.availableSeats === 0, `available=${hop2.availableSeats}`);
}

async function testConcurrentFullRoute() {
  SECTION('5. ★ CONCURRENCY: 8 seats × 5 journeys, 40 racing bookings');
  await setup(8);

  const trip = await makeTrip();
  const combos = [
    [0, 3], // [0,1,2]
    [0, 1], // [0]
    [1, 3], // [1,2]
    [0, 2], // [0,1]
    [2, 3], // [2]
  ];
  // Seat s receives one booking per combo → genuinely mixed contention.
  const jobs = Array.from({ length: 40 }, (_, i) => ({
    boardSeq: combos[i % combos.length][0],
    alightSeq: combos[i % combos.length][1],
    seatId: seatDocs[Math.floor(i / 5) % 8]._id,
  }));
  const bookings = await Promise.all(jobs.map(() => makeBooking(trip)));

  const results = await Promise.allSettled(
    jobs.map((j, i) => holdOn(trip, bookings[i], j.boardSeq, j.alightSeq, [j.seatId])),
  );

  const won = results.filter((r) => r.status === 'fulfilled');
  const lost = results.filter((r) => r.status === 'rejected');
  const overlaps = await findOverlap(trip._id);
  const active = await collections.seatReservations.countDocuments({ tripId: trip._id, active: true });

  check('NO overlapping reservation was created', overlaps.length === 0, JSON.stringify(overlaps));
  check('active rows equals number of winners', active === won.length, `active=${active}, won=${won.length}`);
  check('some bookings won the race', won.length >= 1, `won=${won.length}`);
  check('contention was real (some bookings lost)', lost.length >= 1, `lost=${lost.length}`);
  check('every loser received 409, never a 500', lost.every((r) => r.reason?.statusCode === 409), lost.map((r) => `${r.reason?.statusCode}`).join(','));

  const { totalSeats, occupiedSeats, availableSeats } = await counts(trip, 0, 3);
  check('available + occupied equals total for the full route', availableSeats + occupiedSeats === totalSeats && totalSeats === 8, JSON.stringify({ totalSeats, occupiedSeats, availableSeats }));

  for (const [b, a] of combos) {
    const c = await counts(trip, b, a);
    check(
      `segment [${b}…${a - 1}] counts are coherent`,
      c.totalSeats === 8 && c.availableSeats + c.occupiedSeats === c.totalSeats && c.freeSeats.length === c.availableSeats,
      JSON.stringify({ total: c.totalSeats, available: c.availableSeats, occupied: c.occupiedSeats, free: c.freeSeats.length }),
    );
  }
}

async function testHoldExpiry() {
  SECTION('6. Temporary holds expire and their seats return to the pool');
  await setup(10);

  const trip = await makeTrip();
  const b1 = await makeBooking(trip);

  await hold(trip, b1, 0, 3, { ttlMs: 50 });
  await sleep(150); // let the hold lapse

  let c = await counts(trip, 0, 3);
  check('lapsed hold already excluded from availability (accurate reads)', c.availableSeats === 10, `available=${c.availableSeats}`);

  const stillIndexed = await collections.seatReservations.countDocuments({ tripId: trip._id, active: true });
  check('lapsed hold is still in the unique index (active: true)', stillIndexed === 1, `rows=${stillIndexed}`);

  const { expired } = await sweepExpiredHolds();
  check('sweep freed exactly 1 seat', expired === 1, `expired=${expired}`);

  const row = await collections.seatReservations.findOne({ bookingId: b1._id });
  check('row flipped to EXPIRED', row.status === 'EXPIRED', `status=${row.status}`);
  check('row active flag is false (dropped out of the unique index)', row.active === false);

  const b2 = await makeBooking(trip);
  const rebooked = await statusOf(() => hold(trip, b2, 0, 3));
  check('the freed seat can be rebooked', rebooked === null, `got ${rebooked}`);

  const again = await sweepExpiredHolds();
  check('sweep is idempotent (second run frees nothing)', again.expired === 0, `expired=${again.expired}`);
}

async function testLazyReclaimUnderContention() {
  SECTION('7. Lazy reclaim: a stale hold never permanently blocks its seat');
  await setup(10);

  const trip = await makeTrip();
  const b1 = await makeBooking(trip);
  const b2 = await makeBooking(trip);
  const seat = seatDocs[0];

  // A hold that died while the app was down — no sweep has run yet.
  await insertDoc(collections.seatReservations, {
    tripId: trip._id,
    seatId: seat._id,
    coachId: coach._id,
    coachCode: 'A',
    seatNumber: seat.seatNumber,
    bookingId: b1._id,
    passengerIndex: 0,
    segments: [0, 1, 2],
    boardSeq: 0,
    alightSeq: 3,
    boardStationCode: 'DHK',
    alightStationCode: 'CTG',
    status: 'HELD',
    active: true,
    expiresAt: new Date(Date.now() - 60_000),
  });

  const before = await collections.seatReservations.countDocuments({ tripId: trip._id, active: true });
  check('stale hold is still indexed (active: true)', before === 1, `rows=${before}`);

  // The availability read already treats it as free, so the service picks that
  // seat, the insert collides with the dead index entry → reclaim → retry.
  const code = await statusOf(() => hold(trip, b2, 0, 3));
  check('new booking still succeeded despite the stale index entry', code === null, `got ${code}`);

  const stale = await collections.seatReservations.findOne({ bookingId: b1._id });
  check('stale hold was reclaimed to EXPIRED during the retry', stale.status === 'EXPIRED' && stale.active === false, `status=${stale.status}, active=${stale.active}`);

  const fresh = await collections.seatReservations.findOne({ bookingId: b2._id });
  check('the new hold is active on that seat', fresh.active === true && String(fresh.seatId) === String(seat._id));

  const overlaps = await findOverlap(trip._id);
  check('no overlap after reclaim', overlaps.length === 0, JSON.stringify(overlaps));
}

async function testOwnership() {
  SECTION('8. Reservation ownership is validated before release');
  await setup(10);

  const trip = await makeTrip();
  const userId = newId();
  const booking = await makeBooking(trip, { userId });
  await hold(trip, booking, 0, 3);

  const owner = { userId: String(userId), phone: '01712345678', role: 'user' };
  const wrongUser = { userId: String(newId()), role: 'user' };
  const wrongPhone = { phone: '01899999999', role: 'user' };

  check('the booking owner passes the gate', (await statusOf(() => assertBookingOwnership(booking, owner))) === null);
  check('an owner identified by phone alone passes', (await statusOf(() => assertBookingOwnership(booking, { phone: '01712345678' }))) === null);
  check('an admin passes the gate', (await statusOf(() => assertBookingOwnership(booking, ADMIN))) === null);
  check('a different user is rejected with 403', (await statusOf(() => assertBookingOwnership(booking, wrongUser))) === 403);
  check('a mismatched phone is rejected with 403', (await statusOf(() => assertBookingOwnership(booking, wrongPhone))) === 403);
  check('an actor with NO identity is rejected with 401', (await statusOf(() => assertBookingOwnership(booking, { role: 'user' }))) === 401);
  check('an omitted actor is rejected with 401', (await statusOf(() => assertBookingOwnership(booking, undefined))) === 401);
  check('a null actor is rejected with 401', (await statusOf(() => assertBookingOwnership(booking, null))) === 401);

  // An omitted actor must not silently bypass the check on a real mutation.
  check('releaseHolds with no actor is refused with 401', (await statusOf(() => releaseHolds(booking._id))) === 401);
  check('releaseHolds refuses a non-owner with 403', (await statusOf(() => releaseHolds(booking._id, { actor: wrongUser }))) === 403);
  check('releaseHolds refuses a wrong phone with 403', (await statusOf(() => releaseHolds(booking._id, { actor: wrongPhone }))) === 403);

  const stillHeld = await collections.seatReservations.countDocuments({ bookingId: booking._id, active: true });
  check('seat is still held after the refused releases', stillHeld === 1, `rows=${stillHeld}`);

  const { released } = await releaseHolds(booking._id, { actor: owner });
  check("releaseHolds frees the owner's seat", released === 1, `released=${released}`);

  const { availableSeats } = await counts(trip, 0, 3);
  check('availability returns to 10 after release', availableSeats === 10, `available=${availableSeats}`);
}

async function testValidation() {
  SECTION('9. Input validation guards the engine');
  await setup(10);

  const trip = await makeTrip();
  const booking = await makeBooking(trip);

  const base = {
    tripId: trip._id,
    bookingId: booking._id,
    boardSeq: 0,
    alightSeq: 3,
    seats: [{ seatId: seatDocs[0]._id, passengerIndex: 0 }],
    actor: ACTOR,
  };

  const cases = [
    ['no seats rejected', { seats: [] }, 400],
    ['5 seats rejected (>4 passengers)', { seats: Array.from({ length: 5 }, (_, i) => ({ seatId: seatDocs[i]._id, passengerIndex: i })) }, 400],
    ['seat without passengerIndex rejected', { seats: [{ seatId: seatDocs[0]._id }] }, 400],
    ['negative passengerIndex rejected', { seats: [{ seatId: seatDocs[0]._id, passengerIndex: -1 }] }, 400],
    ['duplicate passengerIndex rejected', { seats: [{ seatId: seatDocs[0]._id, passengerIndex: 0 }, { seatId: seatDocs[1]._id, passengerIndex: 0 }] }, 400],
    ['ttlMs 0 rejected', { ttlMs: 0 }, 400],
    ['negative ttlMs rejected', { ttlMs: -1000 }, 400],
    ['boardSeq === alightSeq rejected', { boardSeq: 3, alightSeq: 3 }, 400],
    ['boardSeq > alightSeq rejected', { boardSeq: 2, alightSeq: 1 }, 400],
    ['negative boardSeq rejected', { boardSeq: -1, alightSeq: 3 }, 400],
    ['alightSeq past the last stop rejected', { boardSeq: 0, alightSeq: 4 }, 400],
    ['non-integer boardSeq rejected', { boardSeq: 0.5, alightSeq: 3 }, 400],
    ['malformed tripId rejected', { tripId: 'not-an-id' }, 400],
    ['unknown tripId rejected', { tripId: String(newId()) }, 404],
    ['malformed bookingId rejected', { bookingId: 'nope' }, 400],
    ['unknown bookingId rejected', { bookingId: String(newId()) }, 404],
    ['malformed seatId rejected', { seats: [{ seatId: 'zzz', passengerIndex: 0 }] }, 400],
    ['unknown seatId rejected', { seats: [{ seatId: newId(), passengerIndex: 0 }] }, 400],
  ];

  for (const [name, override, expected] of cases) {
    const code = await statusOf(() => holdSeats({ ...base, ...override }));
    check(`${name} → ${expected}`, code === expected, `got ${code}`);
  }

  const stray = await collections.seatReservations.countDocuments({});
  check('failed validations wrote no reservation rows', stray === 0, `rows=${stray}`);

  // A seat on a different train is not this trip's inventory.
  const otherTrain = await insertDoc(collections.trains, { number: '7001', name: 'Other Train', type: 'Express' });
  const otherCoach = await insertDoc(collections.coaches, { trainId: otherTrain._id, coachCode: 'Z', classCode: 'SHOVAN', seatCount: 1, sortOrder: 1 });
  const foreignSeat = await insertDoc(collections.seats, { coachId: otherCoach._id, seatNumber: 'Z1', sortOrder: 1 });
  check('seat on another train rejected', (await statusOf(() => holdSeats({ ...base, seats: [{ seatId: foreignSeat._id, passengerIndex: 0 }] }))) === 400);

  // Booking-state guards.
  const otherTrip = await makeTrip({ serviceDate: '2026-12-11' });
  const foreignBooking = await makeBooking(otherTrip);
  check('booking belonging to another trip rejected', (await statusOf(() => holdSeats({ ...base, bookingId: foreignBooking._id }))) === 400);

  const paidBooking = await makeBooking(trip);
  await collections.bookings.updateOne({ _id: paidBooking._id }, { $set: { status: 'BOOKED' } });
  check('already-paid booking cannot hold more seats', (await statusOf(() => holdSeats({ ...base, bookingId: paidBooking._id }))) === 400);

  const expiredBooking = await makeBooking(trip);
  await collections.bookings.updateOne({ _id: expiredBooking._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  check('booking past its payment deadline cannot hold seats', (await statusOf(() => holdSeats({ ...base, bookingId: expiredBooking._id }))) === 400);

  check('releaseHolds with a mismatched actor is refused', (await statusOf(() => releaseHolds(booking._id, { actor: { phone: '01899999999' } }))) === 403);

  // Cancelled trips sell nothing (requirement 1).
  const cancelled = await makeTrip({ serviceDate: '2026-12-12', status: 'CANCELLED' });
  const cb = await makeBooking(cancelled);
  check('cancelled trip rejects holds with 409', (await statusOf(() => holdSeats({ ...base, tripId: cancelled._id, bookingId: cb._id }))) === 409);

  const cancelledAvail = await getAvailability({ tripId: cancelled._id, boardSeq: 0, alightSeq: 3, classCode: 'SHOVAN' });
  check('availability on a cancelled trip reports no classes', cancelledAvail.classes.length === 0, JSON.stringify(cancelledAvail.classes));

  // Availability guards.
  check('availability on an unknown trip 404s', (await statusOf(() => getAvailability({ tripId: String(newId()), boardSeq: 0, alightSeq: 3, classCode: 'SHOVAN' }))) === 404);
  check('availability on a malformed trip 400s', (await statusOf(() => getAvailability({ tripId: 'nope', boardSeq: 0, alightSeq: 3, classCode: 'SHOVAN' }))) === 400);
  check('availability with impossible geometry 400s', (await statusOf(() => getAvailability({ tripId: trip._id, boardSeq: 3, alightSeq: 1, classCode: 'SHOVAN' }))) === 400);
  check('availability with alightSeq past the last stop 400s', (await statusOf(() => getAvailability({ tripId: trip._id, boardSeq: 0, alightSeq: 99, classCode: 'SHOVAN' }))) === 400);
  check('availability with an unknown classCode 400s', (await statusOf(() => getAvailability({ tripId: trip._id, boardSeq: 0, alightSeq: 3, classCode: 'FIRST_CLASS' }))) === 400);

  const noCoach = await getAvailability({ tripId: trip._id, boardSeq: 0, alightSeq: 3, classCode: 'AC_SITTING' });
  check('a class with no coaches reports no classes', noCoach.classes.length === 0, JSON.stringify(noCoach.classes));

  // findFreeSeats guards.
  check('findFreeSeats without classCode 400s', (await statusOf(() => findFreeSeats({ tripId: trip._id, boardSeq: 0, alightSeq: 3, count: 1 }))) === 400);
  check('findFreeSeats when not enough seats 409s', (await statusOf(() => findFreeSeats({ tripId: trip._id, boardSeq: 0, alightSeq: 3, classCode: 'SHOVAN', count: 99 }))) === 409);
}

async function testConfirmAndExpire() {
  SECTION('10. Confirm keeps the seat guarded; expire/release free it');
  await setup(10);

  const trip = await makeTrip();
  const userId = newId();
  const confirmed = await makeBooking(trip, { userId });
  const actor = { userId: String(userId) };

  await hold(trip, confirmed, 0, 3);

  const { confirmed: flipped } = await confirmHolds(confirmed._id, { actor });
  check('confirmHolds flipped the held row', flipped === 1, `confirmed=${flipped}`);

  const row = await collections.seatReservations.findOne({ bookingId: confirmed._id });
  check('row is CONFIRMED', row.status === 'CONFIRMED', `status=${row.status}`);
  check('confirmed row keeps active:true (still guarded by the unique index)', row.active === true);
  check('confirmed row has no expiry', row.expiresAt === null);

  let c = await counts(trip, 0, 3);
  check('confirmed seat still counts as occupied', c.availableSeats === 9, `available=${c.availableSeats}`);

  const again = await confirmHolds(confirmed._id, { actor });
  check('confirmHolds is idempotent', again.confirmed === 0, `confirmed=${again.confirmed}`);

  check('confirmHolds with no actor is refused with 401', (await statusOf(() => confirmHolds(confirmed._id))) === 401);
  check('confirmHolds refuses a non-owner with 403', (await statusOf(() => confirmHolds(confirmed._id, { actor: { userId: String(newId()) } }))) === 403);

  // A pending booking's seats return to the pool via expireHoldsForBooking.
  const pending = await makeBooking(trip);
  await hold(trip, pending, 0, 3);

  const { expired } = await expireHoldsForBooking(pending._id, { actor: ACTOR });
  check('expireHoldsForBooking frees a held seat', expired === 1, `expired=${expired}`);

  c = await counts(trip, 0, 3);
  check('the held seat is free again, the confirmed one still taken', c.availableSeats === 9 && c.occupiedSeats === 1, JSON.stringify(c));

  check('expireHoldsForBooking with no actor is refused with 401', (await statusOf(() => expireHoldsForBooking(pending._id))) === 401);

  // Cancellation frees the confirmed seat too.
  const { released } = await releaseHolds(confirmed._id, { actor });
  check('releaseHolds frees a CONFIRMED seat (cancellation path)', released === 1, `released=${released}`);

  c = await counts(trip, 0, 3);
  check('all seats are free again', c.availableSeats === 10, `available=${c.availableSeats}`);
}

async function testAccuracy() {
  SECTION('11. Available-seat counts are accurate after mixed operations');
  await setup(6);

  const trip = await makeTrip();
  const bFull = await makeBooking(trip);
  const bHop = await makeBooking(trip);

  await hold(trip, bFull, 0, 3); // takes A1 for [0,1,2]
  await hold(trip, bHop, 1, 3); // A1 blocked → takes A2 for [1,2]

  let c = await counts(trip, 0, 3);
  check('full route: 6 total, 4 free', c.totalSeats === 6 && c.availableSeats === 4 && c.occupiedSeats === 2, JSON.stringify(c));

  c = await counts(trip, 0, 1);
  check('segment [0]: only the full-route hold blocks it → 5 free', c.availableSeats === 5, `available=${c.availableSeats}`);

  c = await counts(trip, 1, 2);
  check('segment [1]: both holds block it → 4 free', c.availableSeats === 4, `available=${c.availableSeats}`);

  c = await counts(trip, 2, 3);
  check('segment [2]: both holds block it → 4 free', c.availableSeats === 4, `available=${c.availableSeats}`);

  // freeSeats must list exactly the seats reported available.
  check('freeSeats length matches availableSeats', c.freeSeats.length === c.availableSeats, `free=${c.freeSeats.length}, available=${c.availableSeats}`);

  await releaseHolds(bHop._id, { actor: ADMIN });

  c = await counts(trip, 2, 3);
  check('after release, segment [2] frees A2 → 5 free', c.availableSeats === 5, `available=${c.availableSeats}`);

  c = await counts(trip, 0, 3);
  check('full route now shows 5 free', c.availableSeats === 5, `available=${c.availableSeats}`);

  c = await counts(trip, 0, 1);
  check('segment [0] unchanged at 5 free', c.availableSeats === 5, `available=${c.availableSeats}`);

  // Confirming must not open a window where the seat reads as free.
  await confirmHolds(bFull._id, { actor: ADMIN });
  c = await counts(trip, 0, 3);
  check('a confirmed booking still occupies its seat', c.availableSeats === 5 && c.occupiedSeats === 1, JSON.stringify(c));

  const freeList = await pickSeats(trip, 0, 3, 5);
  check('findFreeSeats returns exactly the 5 reported-free seats', freeList.length === 5, `got ${freeList.length}`);
}

/* ────────────────────────── runner ────────────────────────── */

async function main() {
  try {
    console.log('Starting replica set (transactions require one)…');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    console.log(`Replica set ready: ${replSet.getUri()}`);

    await connectTestDatabase(replSet.getUri());
    await setup(10);
    console.log('Indexes synced.');

    await testIndexExists();
    await testDirectIndexEnforcement();
    await testConcurrentOverlap();
    await testConcurrentOverlapMultiPassenger();
    await testDisjointSegmentsShareSeat();
    await testConcurrentFullRoute();
    await testHoldExpiry();
    await testLazyReclaimUnderContention();
    await testOwnership();
    await testValidation();
    await testConfirmAndExpire();
    await testAccuracy();

    console.log('\n========================================');
    console.log(`  ${passed} passed, ${failed} failed`);
    console.log('========================================');
  } catch (err) {
    console.error('\nTest harness crashed:', err);
    process.exitCode = 1;
  } finally {
    await disconnectTestDatabase().catch(() => {});
    if (replSet) await replSet.stop().catch(() => {});
    process.exit(process.exitCode ?? (failed === 0 ? 0 : 1));
  }
}

main();
