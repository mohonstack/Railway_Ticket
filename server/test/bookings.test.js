/**
 * Booking integration tests (AGENTS.md): creation with server-side fare,
 * invalid reservations (validation matrix + conflicts + a double-submit
 * race), details/history ownership, and cancellation with the tiered
 * refund (BR-014).
 *
 * Runs in-process against an in-memory replica set (DATABASE §8 needs
 * transactions): the app is mounted on an ephemeral port. Fixtures mirror
 * the search suite's geometry — DHK 0 / TNG 22 / AKH 190 / CTG 320 km,
 * SHOVAN at 1.7 BDT/km → 545 BDT full route (BR-007 rounds to 5), so a
 * 2-passenger ticket costs 1090: 90% → 981, 50% → 545.
 *
 * Run: node test/bookings.test.js
 */
import './helpers/env.js';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import http from 'node:http';

import { connectTestDatabase, disconnectTestDatabase, collections } from './helpers/db.js';
import { insertDoc, insertDocs, setPatch, newId } from '../src/utils/documents.js';

import { createApp } from '../src/app.js';
import { signAuthToken } from '../src/middleware/auth.js';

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

let BASE;

/** One HTTP call against the in-process app. */
async function api(method, path, { body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // no body
  }
  return { status: res.status, data };
}

/* ────────────────────────── time helpers ────────────────────────── */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const dhakaDate = (ms) => new Date(ms + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
const dayIndex = (ms) => Math.floor((ms + DHAKA_OFFSET_MS) / DAY_MS);

const T0 = Date.now();
const DEP = {
  main: T0 + 50 * HOUR_MS,
  race: T0 + 50 * HOUR_MS,
  sold: T0 + 50 * HOUR_MS,
  stale: T0 + 50 * HOUR_MS,
  tier50: T0 + 50 * HOUR_MS,
  tier20: T0 + 20 * HOUR_MS,
  tier5: T0 + 5 * HOUR_MS,
  lastCall: T0 + 1 * HOUR_MS,
  departed: T0 - 1 * HOUR_MS,
  cancelled: T0 + 50 * HOUR_MS,
};

/* ────────────────────────── fixtures ────────────────────────── */

const PHONE = '01712345678';
const OTHER_PHONE = '01999999999';

const STOPS = [
  { code: 'DHK', name: 'Dhaka', km: 0 },
  { code: 'TNG', name: 'Tangail', km: 22 },
  { code: 'AKH', name: 'Akhaura', km: 190 },
  { code: 'CTG', name: 'Chattogram', km: 320 },
];

/** Stops for a trip departing `departureMs` from Dhaka (45 min per leg). */
function stopsFor(departureMs) {
  return STOPS.map((s, i) => ({
    seq: i,
    stationCode: s.code,
    stationName: s.name,
    arrivalAt: i === 0 ? null : new Date(departureMs + i * 45 * 60_000),
    departureAt: new Date(departureMs + i * 45 * 60_000),
    kmFromOrigin: s.km,
  }));
}

async function makeTrain(number, name, coachCode, seatNumbers) {
  const train = await insertDoc(collections.trains, { number, name, type: 'Express', active: true });
  const coach = await insertDoc(collections.coaches, {
    trainId: train._id,
    coachCode,
    classCode: 'SHOVAN',
    seatCount: seatNumbers.length,
    sortOrder: 0,
  });
  await insertDocs(
    collections.seats,
    seatNumbers.map((n, i) => ({
      coachId: coach._id,
      seatNumber: n,
      position: i % 2 === 0 ? 'WINDOW' : 'AISLE',
      sortOrder: i,
    })),
  );
  return train;
}

async function makeTrip(train, departureMs, status = 'SCHEDULED') {
  return insertDoc(collections.trips, {
    routeId: newId(),
    trainId: train._id,
    serviceDate: dhakaDate(departureMs),
    originDepartureAt: new Date(departureMs),
    status,
    stops: stopsFor(departureMs),
  });
}

const pax = (overrides = {}) => ({ name: 'Rahim Uddin', age: 30, gender: 'M', ...overrides });
const PAX_2 = [
  { name: 'Karim Ahmed', age: 35, gender: 'M' },
  { name: 'Fatema Karim', age: 32, gender: 'F' },
];
const PAX_3 = [...PAX_2, { name: 'Saidur Rahman', age: 8, gender: 'M' }];
const PAX_5 = [...PAX_3, { name: 'Ali Hossain', age: 44, gender: 'M' }, { name: 'Rina Akter', age: 27, gender: 'F' }];

/** POST /bookings body with this suite's defaults. */
const mkBody = (overrides = {}) => ({
  trainNumber: '701',
  date: dhakaDate(DEP.main),
  classCode: 'SHOVAN',
  from: 'DHK',
  to: 'CTG',
  phone: PHONE,
  passengers: [pax()],
  ...overrides,
});

let trainMain;
let trainRace;
let trainSold;
let trainT50;
let trainT20;
let trainT5;
let trainLast;
let trainGone;
let trainCx;
let trainStale;
let tripMain;
let tripRace;
let tripSold;
let tripT50;
let tripT20;
let tripT5;
let tripLast;
let tripGone;
let tripCx;
let tripStale;

/** PNRs created by this suite, shared between sections. */
const made = {};

async function setup() {
  trainMain = await makeTrain('701', 'Sample Express', 'A', ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']);
  trainRace = await makeTrain('702', 'Solo Sprint', 'B', ['B1']);
  trainSold = await makeTrain('703', 'Twin Star', 'C', ['C1', 'C2']);
  trainT50 = await makeTrain('704', 'Tier Express', 'D', ['D1', 'D2', 'D3', 'D4']);
  trainT20 = await makeTrain('705', 'Tier Rapid', 'E', ['E1', 'E2', 'E3', 'E4']);
  trainT5 = await makeTrain('706', 'Tier Local', 'F', ['F1', 'F2', 'F3', 'F4']);
  trainLast = await makeTrain('707', 'Last Call', 'G', ['G1', 'G2']);
  trainGone = await makeTrain('708', 'Night Owl', 'H', ['H1', 'H2']);
  trainCx = await makeTrain('709', 'Cancelled Runner', 'I', ['I1', 'I2']);
  trainStale = await makeTrain('710', 'Stale Grove', 'J', ['J1', 'J2', 'J3', 'J4', 'J5', 'J6']);

  tripMain = await makeTrip(trainMain, DEP.main);
  tripRace = await makeTrip(trainRace, DEP.race);
  tripSold = await makeTrip(trainSold, DEP.sold);
  tripT50 = await makeTrip(trainT50, DEP.tier50);
  tripT20 = await makeTrip(trainT20, DEP.tier20);
  tripT5 = await makeTrip(trainT5, DEP.tier5);
  tripLast = await makeTrip(trainLast, DEP.lastCall);
  tripGone = await makeTrip(trainGone, DEP.departed);
  tripCx = await makeTrip(trainCx, DEP.cancelled, 'CANCELLED');
  tripStale = await makeTrip(trainStale, DEP.stale);
}

/**
 * Insert a booking directly (test setup only — the service is the only
 * production writer). Picks a seat on the trip that no active reservation
 * claims, so the unique index never fights the fixture.
 */
let seedCount = 0;
async function seedBooking(trip, train, { status = 'BOOKED', expiresAt = null, hold = 'CONFIRMED' } = {}) {
  const coach = await collections.coaches.findOne({ trainId: train._id });
  const seats = await collections.seats.find({ coachId: coach._id }, { sort: { sortOrder: 1 } }).toArray();
  const used = await collections.seatReservations.find(
    { tripId: trip._id, active: true },
    { projection: { seatId: 1 } },
  ).toArray();
  const usedIds = new Set(used.map((r) => String(r.seatId)));
  const seat = seats.find((s) => !usedIds.has(String(s._id)));
  if (!seat) throw new Error('seedBooking: no free seat left on this trip');

  seedCount += 1;
  const booking = await insertDoc(collections.bookings, {
    pnr: `RTB-SEED${seedCount}`,
    tripId: trip._id,
    routeId: trip.routeId,
    serviceDate: trip.serviceDate,
    classCode: 'SHOVAN',
    boardSeq: 0,
    alightSeq: 3,
    boardStationCode: 'DHK',
    alightStationCode: 'CTG',
    journeyFromName: 'Dhaka',
    journeyToName: 'Chattogram',
    passengers: [{ name: 'Seeded Passenger', age: 40, gender: 'F' }],
    farePerPassenger: 545,
    totalFare: 545,
    status,
    phone: PHONE,
    expiresAt,
  });

  if (hold) {
    await insertDoc(collections.seatReservations, {
      tripId: trip._id,
      seatId: seat._id,
      coachId: coach._id,
      coachCode: coach.coachCode,
      seatNumber: seat.seatNumber,
      bookingId: booking._id,
      passengerIndex: 0,
      segments: [0, 1, 2],
      boardSeq: 0,
      alightSeq: 3,
      boardStationCode: 'DHK',
      alightStationCode: 'CTG',
      status: hold,
      active: true,
      expiresAt: hold === 'HELD' ? new Date(Date.now() - 60_000) : null,
    });
  }
  return booking;
}

/**
 * Create through the API, then stand in for the payments flow
 * (markPaid + confirmSeats) by flipping booking and reservations straight
 * in the database — keeps these tests decoupled from the payments module.
 */
async function makeBookedPnr(trainNumber, date) {
  const res = await api('POST', '/bookings', { body: mkBody({ trainNumber, date, passengers: PAX_2 }) });
  if (res.status !== 201) throw new Error(`makeBookedPnr failed: ${res.status} ${JSON.stringify(res.data)}`);
  const pnr = res.data.booking.pnr;
  await collections.bookings.updateOne({ pnr }, { $set: setPatch({ status: 'BOOKED', expiresAt: null }) });
  const doc = await collections.bookings.findOne({ pnr });
  await collections.seatReservations.updateMany(
    { bookingId: doc._id },
    { $set: setPatch({ status: 'CONFIRMED', expiresAt: null }) },
  );
  return pnr;
}

/* ────────────────────────── sections ────────────────────────── */

async function testCreateAndServerSideFare() {
  SECTION('creation + server-side fare');
  const date = dhakaDate(DEP.main);

  // Money/status fields in the body must be ignored (the browser is never
  // believed): fare comes from trip geometry, status starts PENDING_PAYMENT.
  const res = await api('POST', '/bookings', {
    body: mkBody({
      date,
      fare: 1,
      totalFare: 99_999,
      status: 'BOOKED',
      refundAmount: 500,
    }),
  });
  check('POST /bookings → 201', res.status === 201, JSON.stringify(res.data));
  const b1 = res.data?.booking ?? {};
  made.main1 = b1.pnr;
  check('PNR is RTB- + 6 chars from [A-Z2-9]', /^RTB-[A-Z2-9]{6}$/.test(b1.pnr ?? ''), b1.pnr);
  check('new booking starts PENDING_PAYMENT', b1.status === 'PENDING_PAYMENT', b1.status);
  check('fare per passenger = 545 (server-computed)', b1.farePerPassenger === 545, String(b1.farePerPassenger));
  check('body totalFare ignored → 545', b1.totalFare === 545, String(b1.totalFare));
  check('body status ignored → not BOOKED', b1.status !== 'BOOKED', b1.status);
  check('body refundAmount ignored → null', b1.refundAmount == null, String(b1.refundAmount));
  check(
    'hold expires ~15 minutes out',
    b1.expiresAt && Math.abs(Date.parse(b1.expiresAt) - (Date.now() + 15 * 60_000)) < 120_000,
    b1.expiresAt,
  );
  check('journey distance = 320 km', b1.journey?.distanceKm === 320, JSON.stringify(b1.journey));
  check('journey duration = 135 min (3 legs × 45)', b1.journey?.durationMinutes === 135, String(b1.journey?.durationMinutes));
  check('journey names come from the trip', b1.journey?.fromName === 'Dhaka' && b1.journey?.toName === 'Chattogram', JSON.stringify(b1.journey));
  check(
    'cancelDeadline = departure − 12h',
    Date.parse(b1.cancelDeadline) === DEP.main - 12 * HOUR_MS,
    b1.cancelDeadline,
  );
  check(
    'arrivalNextDay matches the Dhaka day math',
    b1.journey?.arrivalNextDay === (dayIndex(DEP.main + 135 * 60_000) > dayIndex(DEP.main)),
    String(b1.journey?.arrivalNextDay),
  );
  check('payment starts PENDING', b1.payment?.status === 'PENDING', JSON.stringify(b1.payment));
  check('class display name is Shovan', b1.className === 'Shovan', b1.className);
  check('passenger seat label carries the coach', /^A\d$/.test(b1.passengers?.[0]?.seat ?? ''), b1.passengers?.[0]?.seat);

  const res2 = await api('POST', '/bookings', { body: mkBody({ date, passengers: PAX_2 }) });
  check('2-passenger booking → 201', res2.status === 201, JSON.stringify(res2.data));
  const b2 = res2.data?.booking ?? {};
  made.main2 = b2.pnr;
  check('2 × 545 = 1090', b2.totalFare === 1090, String(b2.totalFare));
  check('every booking gets a fresh PNR', b2.pnr && b2.pnr !== b1.pnr, `${b1.pnr} vs ${b2.pnr}`);

  const doc2 = await collections.bookings.findOne({ pnr: b2.pnr });
  check('DB stores the guest phone, no userId', doc2?.phone === PHONE && doc2?.userId == null, JSON.stringify({ phone: doc2?.phone, userId: doc2?.userId }));
  check('DB fare matches the response', doc2?.totalFare === 1090 && doc2?.farePerPassenger === 545, String(doc2?.totalFare));
  const rows2 = await collections.seatReservations.find({ bookingId: doc2._id }).toArray();
  check('2 HELD reservations landed together', rows2.length === 2 && rows2.every((r) => r.status === 'HELD' && r.active), JSON.stringify(rows2.map((r) => r.status)));
  check(
    'passengerIndex 0..1, full-journey segments',
    new Set(rows2.map((r) => r.passengerIndex)).size === 2 && rows2.every((r) => r.segments.join(',') === '0,1,2'),
    JSON.stringify(rows2.map((r) => [r.passengerIndex, r.segments])),
  );
  check(
    'passengers got distinct assigned seats',
    doc2.passengers.every((p) => p.coachCode === 'A' && p.seatNumber) &&
      doc2.passengers[0].seatNumber !== doc2.passengers[1].seatNumber,
    JSON.stringify(doc2.passengers.map((p) => p.seatNumber)),
  );

  const userId = newId();
  const res3 = await api('POST', '/bookings', {
    body: mkBody({ date }),
    token: signAuthToken({ userId: String(userId), role: 'user' }),
  });
  check('signed-in create → 201', res3.status === 201, JSON.stringify(res3.data));
  made.tokenPnr = res3.data?.booking?.pnr;
  made.tokenUserId = String(userId);
  const doc3 = await collections.bookings.findOne({ pnr: made.tokenPnr });
  check('token subject is attached as userId', String(doc3?.userId) === made.tokenUserId, String(doc3?.userId));

  const noPhone = await api('POST', '/bookings', {
    body: mkBody({ date, phone: '' }),
    token: signAuthToken({ userId: String(userId), role: 'user' }),
  });
  check('phone stays required for signed-in users (BR-018)', noPhone.status === 400, String(noPhone.status));
}

async function testDetailsHistoryOwnership() {
  SECTION('details + history + ownership');
  const pnr = made.main1;

  const ok = await api('GET', `/bookings/${pnr}?phone=${PHONE}`);
  check('details with the booking phone → 200', ok.status === 200, JSON.stringify(ok.data));
  const d = ok.data?.booking ?? {};
  check(
    'details carry train, fare and status',
    d.trainName === 'Sample Express' && d.trainNumber === '701' && d.totalFare === 545 && d.status === 'PENDING_PAYMENT',
    JSON.stringify({ trainName: d.trainName, trainNumber: d.trainNumber, totalFare: d.totalFare, status: d.status }),
  );
  check('details carry the passenger seat label', /^A\d$/.test(d.passengers?.[0]?.seat ?? ''), d.passengers?.[0]?.seat);
  check('details carry the payment block', d.payment?.status === 'PENDING' && d.payment?.method == null, JSON.stringify(d.payment));

  const wrong = await api('GET', `/bookings/${pnr}?phone=${OTHER_PHONE}`);
  check("someone else's phone → 403 with no booking", wrong.status === 403 && !wrong.data?.booking, JSON.stringify(wrong.data));

  const none = await api('GET', `/bookings/${pnr}`);
  check('no phone and no token → 400 (client prompts)', none.status === 400, String(none.status));

  const unknown = await api('GET', `/bookings/RTB-ZZZZZZ?phone=${PHONE}`);
  check('well-formed unknown PNR → 404', unknown.status === 404, String(unknown.status));

  const malformed = await api('GET', `/bookings/ab?phone=${PHONE}`);
  check('malformed PNR → 400', malformed.status === 400, String(malformed.status));

  const token = await api('GET', `/bookings/${made.tokenPnr}`, {
    token: signAuthToken({ userId: made.tokenUserId, role: 'user' }),
  });
  check('signed-in owner reads details without a phone', token.status === 200, String(token.status));

  const mine = await api('GET', `/me/bookings?phone=${PHONE}`);
  check('phone-scoped history → 200 array', mine.status === 200 && Array.isArray(mine.data?.bookings), JSON.stringify(mine.data)?.slice(0, 120));
  const pnrs = (mine.data?.bookings ?? []).map((x) => x.pnr);
  check("history contains this suite's bookings", pnrs.includes(made.main1) && pnrs.includes(made.main2), pnrs.join(','));
  check('history is newest first', pnrs[0] === made.tokenPnr, pnrs.slice(0, 3).join(','));
  const card = mine.data?.bookings?.[0] ?? {};
  check(
    'history card has the account-page fields',
    card.trainName === 'Sample Express' && card.trainNumber === '701' && card.classCode === 'SHOVAN' &&
      typeof card.totalFare === 'number' && card.refundAmount == null && card.date === dhakaDate(DEP.main),
    JSON.stringify(card),
  );

  const others = await api('GET', `/me/bookings?phone=${OTHER_PHONE}`);
  check("another phone sees none of these bookings", others.status === 200 && (others.data?.bookings ?? []).length === 0, JSON.stringify(others.data));

  const anon = await api('GET', '/me/bookings');
  check('history with no identity → 401 (login redirect)', anon.status === 401, String(anon.status));

  const tokenHist = await api('GET', '/me/bookings', {
    token: signAuthToken({ userId: made.tokenUserId, role: 'user' }),
  });
  check(
    'token history contains the token-created booking',
    (tokenHist.data?.bookings ?? []).some((x) => x.pnr === made.tokenPnr),
    JSON.stringify(tokenHist.data),
  );
}

async function testValidationMatrix() {
  SECTION('validation matrix (no writes)');
  const date = dhakaDate(DEP.main);

  const cases = [
    ['missing trainNumber → 400', mkBody({ trainNumber: '' }), 400],
    ['malformed date → 400', mkBody({ date: '07-12-2026' }), 400],
    ['impossible date → 400', mkBody({ date: '2027-02-30' }), 400],
    ['past date → 400', mkBody({ date: dhakaDate(T0 - 2 * DAY_MS) }), 400],
    ['beyond 30 days → 400', mkBody({ date: dhakaDate(T0 + 31 * DAY_MS) }), 400],
    ['from === to → 400', mkBody({ to: 'DHK' }), 400],
    ['unknown classCode → 400', mkBody({ classCode: 'FIRST' }), 400],
    ['bad phone → 400', mkBody({ phone: '12345' }), 400],
    ['missing phone → 400', mkBody({ phone: '' }), 400],
    ['bad email → 400', mkBody({ email: 'not-an-email' }), 400],
    ['no passengers → 400', mkBody({ passengers: [] }), 400],
    ['five passengers → 400', mkBody({ passengers: PAX_5 }), 400],
    ['age 0 → 400', mkBody({ passengers: [pax({ age: 0 })] }), 400],
    ['fractional age → 400', mkBody({ passengers: [pax({ age: 25.5 })] }), 400],
    ['unknown gender → 400', mkBody({ passengers: [pax({ gender: 'X' })] }), 400],
    ['unknown train → 404', mkBody({ trainNumber: '999' }), 404],
    ['station off this route → 404', mkBody({ from: 'ZZZ' }), 404],
    ['wrong direction → 404', mkBody({ from: 'CTG', to: 'DHK' }), 404],
    ['no trip on that date → 404', mkBody({ date: dhakaDate(DEP.main + DAY_MS) }), 404],
    ['cancelled trip → 409', mkBody({ trainNumber: '709', date: dhakaDate(DEP.cancelled) }), 409],
    ['inside the 2-hour cutoff → 400', mkBody({ trainNumber: '707', date: dhakaDate(DEP.lastCall) }), 400],
  ];

  const bookingsBefore = await collections.bookings.countDocuments();
  const reservationsBefore = await collections.seatReservations.countDocuments();
  for (const [name, body, expected] of cases) {
    const res = await api('POST', '/bookings', { body });
    check(`${name} → ${expected}`, res.status === expected, `got ${res.status}: ${JSON.stringify(res.data)}`);
  }
  check(
    'no booking was written by any invalid request',
    (await collections.bookings.countDocuments()) === bookingsBefore,
    `before ${bookingsBefore}, after ${await collections.bookings.countDocuments()}`,
  );
  check(
    'no reservation was written by any invalid request',
    (await collections.seatReservations.countDocuments()) === reservationsBefore,
    `before ${reservationsBefore}, after ${await collections.seatReservations.countDocuments()}`,
  );
}

async function testConflicts() {
  SECTION('seat conflicts, stale holds and the double-submit race');
  const soldDate = dhakaDate(DEP.sold);

  const tooMany = await api('POST', '/bookings', { body: mkBody({ trainNumber: '703', date: soldDate, passengers: PAX_3 }) });
  check('3 seats asked on a 2-seat coach → 409', tooMany.status === 409, JSON.stringify(tooMany.data));

  const s1 = await api('POST', '/bookings', { body: mkBody({ trainNumber: '703', date: soldDate }) });
  const s2 = await api('POST', '/bookings', { body: mkBody({ trainNumber: '703', date: soldDate }) });
  check('both remaining seats sell → 201, 201', s1.status === 201 && s2.status === 201, `${s1.status}, ${s2.status}`);

  const soldOut = await api('POST', '/bookings', { body: mkBody({ trainNumber: '703', date: soldDate }) });
  check('third request on a full coach → 409', soldOut.status === 409, String(soldOut.status));
  check('sold-out message is the documented one', JSON.stringify(soldOut.data).includes('just taken'), JSON.stringify(soldOut.data));

  // Stale HELD rows (sweep not yet run) must never block a fresh booking:
  // the sweep at create-time reclaims them (DATABASE §6.1/§6.3).
  const staleBookingId = newId();
  const staleCoach = await collections.coaches.findOne({ trainId: trainStale._id });
  const staleSeats = await collections.seats.find({ coachId: staleCoach._id }, { sort: { sortOrder: 1 } }).toArray();
  await insertDocs(
    collections.seatReservations,
    staleSeats.map((s, i) => ({
      tripId: tripStale._id,
      seatId: s._id,
      coachId: staleCoach._id,
      coachCode: staleCoach.coachCode,
      seatNumber: s.seatNumber,
      bookingId: staleBookingId,
      passengerIndex: i,
      segments: [0, 1, 2],
      boardSeq: 0,
      alightSeq: 3,
      boardStationCode: 'DHK',
      alightStationCode: 'CTG',
      status: 'HELD',
      active: true,
      expiresAt: new Date(Date.now() - 60_000),
    })),
  );

  const reclaimed = await api('POST', '/bookings', { body: mkBody({ date: dhakaDate(DEP.stale) }) });
  check('stale holds do not block a fresh booking → 201', reclaimed.status === 201, JSON.stringify(reclaimed.data));
  const staleRows = await collections.seatReservations.find({ bookingId: staleBookingId }).toArray();
  check(
    'all 6 stale rows were reclaimed to EXPIRED',
    staleRows.length === 6 && staleRows.every((r) => r.status === 'EXPIRED' && !r.active),
    JSON.stringify(staleRows.map((r) => r.status)),
  );

  // Two buyers race for the last seat: exactly one 201, one 409 — never
  // two bookings (the partial unique index is the serialization point).
  const raceDate = dhakaDate(DEP.race);
  const [r1, r2] = await Promise.all([
    api('POST', '/bookings', { body: mkBody({ trainNumber: '702', date: raceDate }) }),
    api('POST', '/bookings', { body: mkBody({ trainNumber: '702', date: raceDate }) }),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  check('double-submit on the last seat → exactly one 201', statuses[0] === 201 && statuses[1] === 409, statuses.join(','));
  check('race left exactly one booking', (await collections.bookings.countDocuments({ tripId: tripRace._id })) === 1, String(await collections.bookings.countDocuments({ tripId: tripRace._id })));
  check('race left exactly one active reservation', (await collections.seatReservations.countDocuments({ tripId: tripRace._id, active: true })) === 1, String(await collections.seatReservations.countDocuments({ tripId: tripRace._id, active: true })));
}

async function testCancellation() {
  SECTION('cancellation: tiers, guards and lazy expiry');

  // ── 90% tier (>48h before departure) ──
  const p90 = await makeBookedPnr('704', dhakaDate(DEP.tier50));
  const wrongOwner = await api('POST', `/bookings/${p90}/cancel`, { body: { phone: OTHER_PHONE } });
  check("cancel with someone else's phone → 403", wrongOwner.status === 403, JSON.stringify(wrongOwner.data));
  const noIdent = await api('POST', `/bookings/${p90}/cancel`, { body: {} });
  check('cancel with no phone or token → 400', noIdent.status === 400, String(noIdent.status));

  const c90 = await api('POST', `/bookings/${p90}/cancel`, { body: { phone: PHONE } });
  check('cancel >48h before departure → 200', c90.status === 200, JSON.stringify(c90.data));
  check('90% of 1090 → 981', c90.data?.refund?.amount === 981 && c90.data?.refund?.percent === 90, JSON.stringify(c90.data?.refund));
  check('booking flips to REFUNDED', c90.data?.booking?.status === 'REFUNDED', c90.data?.booking?.status);
  const doc90 = await collections.bookings.findOne({ pnr: p90 });
  check(
    'refund audited on the document',
    doc90.refundAmount === 981 && doc90.refundPercent === 90 && doc90.cancelledAt instanceof Date,
    JSON.stringify({ amount: doc90.refundAmount, percent: doc90.refundPercent }),
  );
  check('reason records a paid booking', doc90.cancelReason === 'Cancelled after payment (refund applied)', doc90.cancelReason);
  const rows90 = await collections.seatReservations.find({ bookingId: doc90._id }).toArray();
  check(
    'confirmed seats released after cancellation',
    rows90.length === 2 && rows90.every((r) => !r.active && r.status === 'RELEASED'),
    JSON.stringify(rows90.map((r) => [r.status, r.active])),
  );
  const d90 = await api('GET', `/bookings/${p90}?phone=${PHONE}`);
  check('details show the refund and PAID payment', d90.data?.booking?.refundAmount === 981 && d90.data?.booking?.payment?.status === 'PAID', JSON.stringify(d90.data?.booking?.payment));

  // ── 50% tier (>12h) ──
  const p50 = await makeBookedPnr('705', dhakaDate(DEP.tier20));
  const c50 = await api('POST', `/bookings/${p50}/cancel`, { body: { phone: PHONE } });
  check('cancel >12h before departure → 50% = 545', c50.status === 200 && c50.data?.refund?.amount === 545 && c50.data?.refund?.percent === 50, JSON.stringify(c50.data?.refund));
  check('50% tier → REFUNDED', c50.data?.booking?.status === 'REFUNDED', c50.data?.booking?.status);

  // ── 0% tier (≤12h) ──
  const p0 = await makeBookedPnr('706', dhakaDate(DEP.tier5));
  const c0 = await api('POST', `/bookings/${p0}/cancel`, { body: { phone: PHONE } });
  check('cancel ≤12h → 0% → CANCELLED', c0.status === 200 && c0.data?.refund?.amount === 0 && c0.data?.refund?.percent === 0 && c0.data?.booking?.status === 'CANCELLED', JSON.stringify(c0.data));

  // ── pre-payment cancel always refunds 0% (DATABASE §9) ──
  const pend = await api('POST', '/bookings', { body: mkBody({ date: dhakaDate(DEP.main) }) });
  check('pending booking created for the pre-payment tier', pend.status === 201, JSON.stringify(pend.data));
  const pendPnr = pend.data?.booking?.pnr;
  const cPre = await api('POST', `/bookings/${pendPnr}/cancel`, { body: { phone: PHONE } });
  check('pre-payment cancel → 0% CANCELLED', cPre.status === 200 && cPre.data?.refund?.amount === 0 && cPre.data?.refund?.percent === 0 && cPre.data?.booking?.status === 'CANCELLED', JSON.stringify(cPre.data));
  const preDoc = await collections.bookings.findOne({ pnr: pendPnr });
  check('reason records an unpaid booking', preDoc.cancelReason === 'Cancelled before payment', preDoc.cancelReason);
  const preRows = await collections.seatReservations.find({ bookingId: preDoc._id }).toArray();
  check('held seats released too', preRows.length === 1 && preRows.every((r) => !r.active && r.status === 'RELEASED'), JSON.stringify(preRows.map((r) => r.status)));

  const again = await api('POST', `/bookings/${pendPnr}/cancel`, { body: { phone: PHONE } });
  check('second cancel → 400 (already cancelled)', again.status === 400 && /CANCELLED|already been cancelled/.test(JSON.stringify(again.data)), JSON.stringify(again.data));

  // ── after departure nothing can be cancelled ──
  const gone = await seedBooking(tripGone, trainGone, { status: 'BOOKED', hold: 'CONFIRMED' });
  const cGone = await api('POST', `/bookings/${gone.pnr}/cancel`, { body: { phone: PHONE } });
  check('cancel after departure → 400', cGone.status === 400, JSON.stringify(cGone.data));
  const goneDoc = await collections.bookings.findOne({ _id: gone._id });
  check('departed booking left BOOKED', goneDoc.status === 'BOOKED', goneDoc.status);
  const goneRows = await collections.seatReservations.find({ bookingId: gone._id }).toArray();
  check('departed booking seats untouched', goneRows.every((r) => r.active && r.status === 'CONFIRMED'), JSON.stringify(goneRows.map((r) => r.status)));

  // ── a lapsed hold is lazily closed out on cancel … ──
  const lazy = await api('POST', '/bookings', { body: mkBody({ date: dhakaDate(DEP.main) }) });
  const lazyPnr = lazy.data?.booking?.pnr;
  await collections.bookings.updateOne({ pnr: lazyPnr }, { $set: setPatch({ expiresAt: new Date(Date.now() - 60_000) }) });
  const cLazy = await api('POST', `/bookings/${lazyPnr}/cancel`, { body: { phone: PHONE } });
  check('lapsed hold → cancel 400 (EXPIRED)', cLazy.status === 400 && JSON.stringify(cLazy.data).includes('EXPIRED'), JSON.stringify(cLazy.data));
  const lazyDoc = await collections.bookings.findOne({ pnr: lazyPnr });
  check('lazy expiry flipped the booking to EXPIRED', lazyDoc.status === 'EXPIRED', lazyDoc.status);
  const lazyRows = await collections.seatReservations.find({ bookingId: lazyDoc._id }).toArray();
  check('…and freed its seats', lazyRows.every((r) => !r.active && r.status === 'EXPIRED'), JSON.stringify(lazyRows.map((r) => r.status)));

  // ── … and on details reads ──
  const lazy2 = await api('POST', '/bookings', { body: mkBody({ date: dhakaDate(DEP.main) }) });
  const lazy2Pnr = lazy2.data?.booking?.pnr;
  await collections.bookings.updateOne({ pnr: lazy2Pnr }, { $set: setPatch({ expiresAt: new Date(Date.now() - 60_000) }) });
  const dLazy = await api('GET', `/bookings/${lazy2Pnr}?phone=${PHONE}`);
  check('details close out a lapsed hold → 200 EXPIRED', dLazy.status === 200 && dLazy.data?.booking?.status === 'EXPIRED', JSON.stringify(dLazy.data?.booking?.status));
}

async function testSweepOnCreate() {
  SECTION('lapsed-booking sweep runs at create');

  // A dead PENDING booking (hold deadline passed) sits on the main trip;
  // the next create must sweep it — booking → EXPIRED, seats freed —
  // before selecting seats (DATABASE §6.2).
  const lapsed = await seedBooking(tripMain, trainMain, {
    status: 'PENDING_PAYMENT',
    expiresAt: new Date(Date.now() - 60_000),
    hold: 'HELD',
  });

  const fresh = await api('POST', '/bookings', { body: mkBody({ date: dhakaDate(DEP.main) }) });
  check('create still succeeds alongside lapsed bookings → 201', fresh.status === 201, JSON.stringify(fresh.data));
  const lapsedDoc = await collections.bookings.findOne({ _id: lapsed._id });
  check('sweep expired the lapsed booking', lapsedDoc.status === 'EXPIRED', lapsedDoc.status);
  const lapsedRows = await collections.seatReservations.find({ bookingId: lapsed._id }).toArray();
  check('sweep freed its held seats', lapsedRows.length === 1 && lapsedRows.every((r) => !r.active && r.status === 'EXPIRED'), JSON.stringify(lapsedRows.map((r) => r.status)));
}

/**
 * The admin Bookings tab's two actions (UI-UX §5.6): view any booking's
 * full details with no phone, and cancel with the server-side refund
 * tiers — both proven by an admin JWT alone (ARCHITECTURE §4: ownership
 * is proven by PNR + phone *or an admin token*). The negative checks
 * keep the ordinary ownership gate intact for everyone else.
 */
async function testAdminBookingActions() {
  SECTION('admin booking actions (detail + cancel, no phone)');
  const adminToken = signAuthToken({ userId: newId(), role: 'admin' });
  const strangerToken = signAuthToken({ userId: newId(), role: 'user' });

  // ── detail: admin reads a guest booking with NO phone ──
  const det = await api('GET', `/bookings/${made.main1}`, { token: adminToken });
  check('admin views any booking without a phone → 200', det.status === 200, JSON.stringify(det.data));
  const d = det.data?.booking ?? {};
  check(
    'admin detail carries status, payment and journey',
    d.pnr === made.main1 && d.status === 'PENDING_PAYMENT' &&
      d.payment?.status === 'PENDING' && d.journey?.fromCode === 'DHK',
    JSON.stringify({ pnr: d.pnr, status: d.status, payment: d.payment, journey: d.journey }),
  );
  check('admin detail lists the passengers', Array.isArray(d.passengers) && d.passengers.length >= 1, JSON.stringify(d.passengers));

  const denied = await api('GET', `/bookings/${made.main1}`, { token: strangerToken });
  check("another user's token → 403 (gate intact)", denied.status === 403, String(denied.status));

  // ── cancel: admin cancels a PAID booking with NO phone → 90% tier ──
  const pnr = await makeBookedPnr('704', dhakaDate(DEP.tier50));
  const cancel = await api('POST', `/bookings/${pnr}/cancel`, { token: adminToken, body: {} });
  check('admin cancels without a phone → 200', cancel.status === 200, JSON.stringify(cancel.data));
  check(
    'admin cancel applies the >48h tier (90% of 1090 → 981)',
    cancel.data?.refund?.amount === 981 && cancel.data?.refund?.percent === 90,
    JSON.stringify(cancel.data?.refund),
  );
  check('booking flips to REFUNDED', cancel.data?.booking?.status === 'REFUNDED', cancel.data?.booking?.status);
  const doc = await collections.bookings.findOne({ pnr });
  check('refund audited on the document', doc.refundAmount === 981 && doc.refundPercent === 90, JSON.stringify({ amount: doc.refundAmount, percent: doc.refundPercent }));
  const rows = await collections.seatReservations.find({ bookingId: doc._id }).toArray();
  check('confirmed seats released', rows.length === 2 && rows.every((r) => !r.active && r.status === 'RELEASED'), JSON.stringify(rows.map((r) => [r.status, r.active])));

  const after = await api('GET', `/bookings/${pnr}`, { token: adminToken });
  check(
    'admin re-read shows refund + PAID payment',
    after.status === 200 && after.data?.booking?.refundAmount === 981 && after.data?.booking?.payment?.status === 'PAID',
    JSON.stringify(after.data?.booking),
  );

  const again = await api('POST', `/bookings/${pnr}/cancel`, { token: adminToken, body: {} });
  check('second admin cancel → 400 (already REFUNDED)', again.status === 400, JSON.stringify(again.data));

  // ── admin cancels an unpaid booking → pre-payment 0% tier ──
  // (train 705: its only earlier booking was cancelled, so seats are free)
  const pend = await api('POST', '/bookings', { body: mkBody({ trainNumber: '705', date: dhakaDate(DEP.tier20) }) });
  check('pending booking created for the admin pre-payment case', pend.status === 201, JSON.stringify(pend.data));
  const pendPnr = pend.data?.booking?.pnr;
  const cPre = await api('POST', `/bookings/${pendPnr}/cancel`, { token: adminToken, body: {} });
  check(
    'admin pre-payment cancel → 0% CANCELLED',
    cPre.status === 200 && cPre.data?.refund?.amount === 0 && cPre.data?.refund?.percent === 0 && cPre.data?.booking?.status === 'CANCELLED',
    JSON.stringify(cPre.data),
  );

  // ── admin cancel of an unknown PNR → 404 ──
  const missing = await api('POST', '/bookings/RTB-ZZZZZZ/cancel', { token: adminToken, body: {} });
  check('admin cancel unknown PNR → 404', missing.status === 404, String(missing.status));
}

/* ────────────────────────── runner ────────────────────────── */

async function main() {
  let replSet;
  let server;
  try {
    console.log('Starting replica set (transactions require one)…');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    console.log(`Replica set ready: ${replSet.getUri()}`);

    // Opens the app's own connection (the same one `collections.*` reads
    // through) and applies every index — no separate sync needed.
    await connectTestDatabase(replSet.getUri());

    server = http.createServer(createApp()).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    BASE = `http://127.0.0.1:${server.address().port}/api`;
    console.log(`API listening on ${BASE}`);

    await setup();
    await testCreateAndServerSideFare();
    await testDetailsHistoryOwnership();
    await testValidationMatrix();
    await testConflicts();
    await testCancellation();
    await testSweepOnCreate();
    await testAdminBookingActions();

    console.log('\n========================================');
    console.log(`  ${passed} passed, ${failed} failed`);
    console.log('========================================');
  } catch (err) {
    console.error('\nTest harness crashed:', err);
    process.exitCode = 1;
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve)).catch(() => {});
    await disconnectTestDatabase().catch(() => {});
    if (replSet) await replSet.stop().catch(() => {});
    process.exit(process.exitCode ?? (failed === 0 ? 0 : 1));
  }
}

main();
