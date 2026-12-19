/**
 * Payment integration tests.
 *
 * Covers requirements 1–10 against the real services, the real routes and a
 * real MongoDB replica set (transactions are required by DATABASE §8):
 *
 *   1  initiate a payment for a pending booking
 *   2  provider runs in a sandbox, and is the bundled MOCK adapter
 *   3  results are verified server-side — the browser is never believed
 *   4  webhook signatures are validated over the raw body
 *   5  payment processing is idempotent (Idempotency-Key + provider ledger)
 *   6  duplicate confirmation is impossible (conditional settlement)
 *   7  booking flips only after a verified payment, in ONE transaction
 *   8  failed / pending / successful outcomes are all handled
 *   9  payment timeouts and expired seat holds are handled
 *  10  no card details are stored anywhere
 *
 * Run: node test/payments.test.js
 */
import './helpers/env.js';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import http from 'node:http';

import { connectTestDatabase, disconnectTestDatabase, collections, getDb } from './helpers/db.js';
import { insertDoc, insertDocs, setPatch, exists, newId } from '../src/utils/documents.js';

import { createApp } from '../src/app.js';
import { signAuthToken } from '../src/middleware/auth.js';
import { env } from '../src/config/env.js';
import {
  PAYMENT_METHODS,
  initiatePayment,
  getPaymentForBooking,
  handleWebhook,
  expireStalePayments,
  getPaymentProvider,
} from '../src/modules/payments/index.js';
import { holdSeats, confirmHolds, findFreeSeats } from '../src/modules/inventory/index.js';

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

/** Run `fn` and return the HTTP status it rejected with (or null on success). */
async function statusOf(fn) {
  try {
    await fn();
    return null;
  } catch (err) {
    return err.statusCode ?? 500;
  }
}

/** The guest who owns every booking in this suite. */
const PHONE = '01712345678';
const ACTOR = { phone: PHONE, role: 'user' };

const tokenFor = (actor) =>
  signAuthToken({ userId: actor.userId ?? null, role: actor.role, phone: actor.phone ?? null });

const USER_TOKEN = tokenFor(ACTOR);
// Admins are seeded users too, so their token carries a subject id.
const ADMIN_TOKEN = tokenFor({ userId: newId(), role: 'admin' });

/* ────────────────────────── HTTP harness ────────────────────────── */

let server;
let BASE;

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, body: json };
}

/** POST an exactly-raw body to the webhook (the signature covers these bytes). */
async function postWebhook(rawBody, signature) {
  const res = await fetch(`${BASE}/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(signature !== undefined ? { 'x-webhook-signature': signature } : {}),
    },
    body: rawBody,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, body: json };
}

/* ────────────────────────── fixtures ────────────────────────── */

let replSet;
let train;
let coach;
let seatDocs = [];
let pnrSeq = 0;

/** Four stops ⇒ three segments: 0 DHK–TNG, 1 TNG–AKH, 2 AKH–CTG. */
const STOPS = [
  { seq: 0, stationCode: 'DHK', stationName: 'Dhaka', arrivalAt: null, departureAt: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'TNG', stationName: 'Tongi', arrivalAt: 22, departureAt: 24, kmFromOrigin: 22 },
  { seq: 2, stationCode: 'AKH', stationName: 'Akhaura', arrivalAt: 255, departureAt: 260, kmFromOrigin: 190 },
  { seq: 3, stationCode: 'CTG', stationName: 'Chattogram', arrivalAt: 370, departureAt: 370, kmFromOrigin: 320 },
];

async function setup(seatCount = 20) {
  pnrSeq = 0;
  await Promise.all([
    collections.trains.deleteMany({}),
    collections.coaches.deleteMany({}),
    collections.seats.deleteMany({}),
    collections.trips.deleteMany({}),
    collections.bookings.deleteMany({}),
    collections.payments.deleteMany({}),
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

async function makeTrip({ serviceDate = '2026-12-20' } = {}) {
  const base = Date.now() + 5 * 24 * 60 * 60 * 1000;
  return insertDoc(collections.trips, {
    routeId: newId(),
    trainId: train._id,
    serviceDate,
    originDepartureAt: new Date(base),
    status: 'SCHEDULED',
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

/**
 * A booking in `PENDING_PAYMENT` with its seats HELD — the state every
 * payment test starts from. Built through the real hold path so the unique
 * partial index is genuinely exercised.
 */
async function makePendingBooking(
  trip,
  { passengers = 2, expiresAt = null, phone = PHONE, status = 'PENDING_PAYMENT', ...overrides } = {},
) {
  pnrSeq += 1;
  const booking = await insertDoc(collections.bookings, {
    pnr: `RTB-P${String(pnrSeq).padStart(5, '0')}`,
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
    passengers: Array.from({ length: passengers }, (_, i) => ({
      name: `Passenger ${i + 1}`,
      age: 30,
      gender: i % 2 === 0 ? 'M' : 'F',
    })),
    farePerPassenger: 450,
    totalFare: 450 * passengers,
    phone,
    // The schema used to default this; the inventory engine and the payment
    // gate both filter on it, so it is written explicitly.
    status: 'PENDING_PAYMENT',
    ...overrides,
  });

  const seats = await findFreeSeats({
    tripId: trip._id,
    boardSeq: 0,
    alightSeq: 3,
    classCode: 'SHOVAN',
    count: passengers,
  });
  await holdSeats({
    tripId: trip._id,
    bookingId: booking._id,
    boardSeq: 0,
    alightSeq: 3,
    seats: seats.map((s, i) => ({ seatId: s.seatId, passengerIndex: i })),
    actor: { phone, role: 'user' },
  });

  // `expiresAt` and a terminal status can only be applied AFTER the hold:
  // the inventory engine refuses to hold seats for an already-expired or
  // non-PENDING_PAYMENT booking.
  const patch = {};
  patch.expiresAt = expiresAt ?? new Date(Date.now() + 15 * 60_000);
  if (status !== 'PENDING_PAYMENT') patch.status = status;
  await collections.bookings.updateOne({ _id: booking._id }, { $set: setPatch(patch) });
  Object.assign(booking, patch);
  return booking;
}

const reservationsOf = (bookingId) => collections.seatReservations.find({ bookingId }).toArray();
const reloadBooking = (id) => collections.bookings.findOne({ _id: id });
const reloadPayment = (id) => collections.payments.findOne({ _id: id });

/** Count of reservations in a given state. */
async function reservationCounts(bookingId) {
  const rows = await reservationsOf(bookingId);
  return {
    total: rows.length,
    confirmed: rows.filter((r) => r.status === 'CONFIRMED' && r.active === true).length,
    held: rows.filter((r) => r.status === 'HELD' && r.active === true).length,
    expired: rows.filter((r) => r.status === 'EXPIRED' && r.active === false).length,
  };
}

/* ────────────────────────── tests ────────────────────────── */

async function testProviderIsSandboxMock() {
  SECTION('2. Provider is an isolated, clearly-labelled sandbox MOCK');
  const provider = getPaymentProvider();

  check('registry resolves the configured provider', Boolean(provider));
  check('provider is named mock-sandbox', provider.name === 'mock-sandbox', provider.name);
  check('provider mode is sandbox', provider.mode === 'sandbox', provider.mode);
  check('provider is flagged as a mock', provider.isMock === true);
  check('PAYMENT_PROVIDER env is mock-sandbox', env.paymentProvider === 'mock-sandbox', env.paymentProvider);
  check('PAYMENT_MODE env is sandbox (live mode is rejected)', env.paymentMode === 'sandbox', env.paymentMode);
  check('only test methods are accepted', [...PAYMENT_METHODS].join(',') === 'bkash_test,card_test');
  check(
    'webhook secret has a dev fallback (no real credentials anywhere)',
    typeof env.paymentWebhookSecret === 'string' && env.paymentWebhookSecret.length > 0,
  );
}

async function testNoCardDataStored() {
  SECTION('10. No card details are accepted or stored');
  // The Mongoose schema layer no longer exists, so the model is asserted
  // where it now lives: in the document the REAL service persists. The
  // request deliberately carries card-shaped fields — none of them may be
  // accepted, and none may reach the database.
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 1 });
  await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: {
      method: 'bkash_test',
      cardNumber: '4111111111111111',
      cvv: '123',
      expiry: '12/30',
      pin: '0000',
      nid: '19901234567890123',
    },
  });
  const stored = await collections.payments.findOne({ bookingId: booking._id });
  const paths = Object.keys(stored ?? {});

  check('payment model exists', paths.length > 0);
  for (const forbidden of ['cardNumber', 'pan', 'cvv', 'cvc', 'expiry', 'card', 'pin', 'nid']) {
    check(`schema has no "${forbidden}" field`, !paths.includes(forbidden), paths.join(','));
  }
  check('method is an enum of test tokens only', Array.isArray(PAYMENT_METHODS));
  check(
    'method enum is exactly bkash_test, card_test',
    PAYMENT_METHODS.join(',') === 'bkash_test,card_test',
    PAYMENT_METHODS.join(','),
  );

  const indexes = await collections.payments.indexes();
  check(
    'bookingId is unique — one payment per booking (DATABASE §3.9)',
    Boolean(indexes.find((ix) => ix.key?.bookingId === 1 && ix.unique)),
  );
}

async function testAuthGate() {
  SECTION('Auth: payment routes demand a verified identity');
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 1 });

  const noToken = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    body: { method: 'bkash_test' },
  });
  check('no token → 401', noToken.status === 401, String(noToken.status));
  check('401 uses the { error } contract', typeof noToken.body?.error === 'string');

  const badToken = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: 'not-a-jwt',
    body: { method: 'bkash_test' },
  });
  check('garbage token → 401', badToken.status === 401, String(badToken.status));

  const wrongUser = tokenFor({ userId: newId(), role: 'user' });
  const forbidden = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: wrongUser,
    body: { method: 'bkash_test' },
  });
  check("someone else's booking → 403", forbidden.status === 403, String(forbidden.status));

  check('booking untouched by rejected attempts', (await reloadBooking(booking._id)).status === 'PENDING_PAYMENT');
  const counts = await reservationCounts(booking._id);
  check('seats still held after rejected attempts', counts.held === 1, JSON.stringify(counts));
}

async function testGuestPhoneOwnership() {
  SECTION('Guest payment: PNR + matching phone (same ownership rule as lookup/cancel)');
  await setup();
  const trip = await makeTrip();

  const guest = await makePendingBooking(trip, { passengers: 1, phone: '01799999999' });
  const wrong = await api(`/bookings/${guest.pnr}/pay`, {
    method: 'POST',
    body: { method: 'bkash_test', phone: '01700000000' },
  });
  check("guest pay with someone else's phone → 403", wrong.status === 403, String(wrong.status));
  check('wrong-phone attempt leaves booking payable', (await reloadBooking(guest._id)).status === 'PENDING_PAYMENT');

  const wrongPoll = await api(`/bookings/${guest.pnr}/payment?phone=01700000000`);
  check("payment status with someone else's phone → 403", wrongPoll.status === 403, String(wrongPoll.status));

  const paid = await api(`/bookings/${guest.pnr}/pay`, {
    method: 'POST',
    body: { method: 'bkash_test', phone: ' 01799999999 ' },
  });
  check(
    'guest pays with PNR + phone → 200 PAID',
    paid.status === 200 && paid.body?.outcome === 'PAID',
    `${paid.status}/${paid.body?.outcome}`,
  );
  check('guest payment settles booking → BOOKED', paid.body?.booking?.status === 'BOOKED', paid.body?.booking?.status);
  check('guest payment confirms seats', (await reservationCounts(guest._id)).confirmed === 1);
  const guestStored = await collections.payments.findOne({ bookingId: guest._id });
  check('guest payment stores a null userId', guestStored?.userId === null, String(guestStored?.userId));
  const poll = await api(`/bookings/${guest.pnr}/payment?phone=01799999999`);
  check(
    'guest polls payment status with phone → 200 PAID',
    poll.status === 200 && poll.body?.payment?.status === 'PAID',
    `${poll.status}/${poll.body?.payment?.status}`,
  );

  const pending = await makePendingBooking(trip, { passengers: 1, phone: '01788888888' });
  const opened = await api(`/bookings/${pending.pnr}/pay`, {
    method: 'POST',
    body: { method: 'bkash_test', phone: '01788888888', simulation: 'pending' },
  });
  check(
    'guest opens a pending attempt',
    opened.status === 200 && opened.body?.outcome === 'PENDING',
    `${opened.status}/${opened.body?.outcome}`,
  );
  const pendingPoll = await api(`/bookings/${pending.pnr}/payment?phone=01788888888`);
  check(
    'guest polls pending attempt with phone',
    pendingPoll.status === 200 && pendingPoll.body?.payment?.status === 'PENDING',
    `${pendingPoll.status}/${pendingPoll.body?.payment?.status}`,
  );
}

async function testHappyPath() {
  SECTION('1 + 7. Verified payment settles payment, booking and seats together');
  await setup();
  const trip = await makeTrip();
  const payerId = newId();
  const booking = await makePendingBooking(trip, { passengers: 3, userId: payerId });

  const res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: tokenFor({ userId: payerId, role: 'user', phone: PHONE }),
    body: { method: 'bkash_test' },
  });

  check('pay returns 200 (a domain outcome, not an error)', res.status === 200, String(res.status));
  check('outcome is PAID', res.body?.outcome === 'PAID', res.body?.outcome);
  check('payment status is PAID', res.body?.payment?.status === 'PAID');
  check('transaction id is TEST- prefixed', /^TEST-\d+$/.test(res.body?.payment?.transactionId ?? ''), res.body?.payment?.transactionId);
  check('report not already-settled on a first payment', res.body?.alreadySettled === false);

  const freshBooking = await reloadBooking(booking._id);
  check('booking status is BOOKED', freshBooking.status === 'BOOKED', freshBooking.status);
  check('booking links the payment', String(freshBooking.paymentId) === String(res.body.payment.id));
  check('booking hold deadline cleared', freshBooking.expiresAt === null);

  const freshPayment = await reloadPayment((await collections.payments.findOne({ bookingId: booking._id }))._id);
  check('payment amount mirrors the booking total', freshPayment.amount === 1350, String(freshPayment.amount));
  check('payment currency is BDT', freshPayment.currency === 'BDT');
  check('paidAt recorded', freshPayment.paidAt instanceof Date);
  check(
    'payment stores the payer userId',
    String(freshPayment.userId) === String(payerId),
    String(freshPayment.userId),
  );
  check('one PAID attempt logged', freshPayment.attempts.filter((a) => a.status === 'PAID').length === 1);

  const counts = await reservationCounts(booking._id);
  check('all 3 seats CONFIRMED and active', counts.confirmed === 3 && counts.total === 3, JSON.stringify(counts));
  check('no seat left HELD', counts.held === 0);
}

async function testDuplicateConfirmation() {
  SECTION('5 + 6. Idempotent processing, duplicate confirmation impossible');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 2 });
  const pnr = booking.pnr;

  // Sequential replay of the same Idempotency-Key.
  const first = await api(`/bookings/${pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    headers: { 'Idempotency-Key': 'key-alpha' },
    body: { method: 'bkash_test' },
  });
  const second = await api(`/bookings/${pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    headers: { 'Idempotency-Key': 'key-alpha' },
    body: { method: 'bkash_test' },
  });

  check('first payment 200 PAID', first.status === 200 && first.body?.outcome === 'PAID', `${first.status}/${first.body?.outcome}`);
  check('replay of the same key → 200, already settled', second.status === 200 && second.body?.alreadySettled === true, `${second.status}/${JSON.stringify(second.body)}`);
  check('replay reports the same outcome', second.body?.outcome === 'PAID');

  let payment = await collections.payments.findOne({ bookingId: booking._id });
  check('still exactly one payment document', (await collections.payments.countDocuments({ bookingId: booking._id })) === 1);
  check('replay added no PAID attempt', payment.attempts.filter((a) => a.status === 'PAID').length === 1, JSON.stringify(payment.attempts));

  const countsA = await reservationCounts(booking._id);
  check('seats confirmed exactly once', countsA.confirmed === 2, JSON.stringify(countsA));

  // A key already owned by another booking must be rejected outright.
  const other = await makePendingBooking(trip, { passengers: 1 });
  const clash = await api(`/bookings/${other.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    headers: { 'Idempotency-Key': 'key-alpha' },
    body: { method: 'bkash_test' },
  });
  check('reusing a key on another booking → 409', clash.status === 409, String(clash.status));
  check('409 uses the { error } contract', typeof clash.body?.error === 'string');
  check('the other booking was not settled', (await reloadBooking(other._id)).status === 'PENDING_PAYMENT');

  // Concurrent double-settle: the real race. Either caller may legitimately
  // lose the race with a 409 (the booking was already flipped) — what must
  // never happen is a 5xx, a double settlement, or a double seat confirm.
  await setup();
  const trip2 = await makeTrip();
  const racing = await makePendingBooking(trip2, { passengers: 4 });
  const settleSafely = async (args) => {
    try {
      return await initiatePayment(args);
    } catch (err) {
      return { outcome: 'ERROR', status: err.statusCode ?? 500, error: err.message };
    }
  };
  const [a, b] = await Promise.all([
    settleSafely({ pnr: racing.pnr, actor: ACTOR, method: 'bkash_test' }),
    settleSafely({ pnr: racing.pnr, actor: ACTOR, method: 'bkash_test' }),
  ]);

  check('neither concurrent call crashed with a 5xx',
    [a, b].every((r) => r.outcome !== 'ERROR' || r.status < 500),
    JSON.stringify([a.outcome, b.outcome, a.status, b.status]));
  check('at least one concurrent call paid',
    [a, b].some((r) => r.outcome === 'PAID'),
    JSON.stringify([a.outcome, b.outcome]));
  check('the loser, if any, was told 409 rather than left hanging',
    [a, b].filter((r) => r.outcome === 'ERROR').every((r) => r.status === 409),
    JSON.stringify([a.status, b.status]));

  const racedBooking = await reloadBooking(racing._id);
  check('booking ended BOOKED', racedBooking.status === 'BOOKED', racedBooking.status);
  const racedPayment = await collections.payments.findOne({ bookingId: racing._id });
  check('payment ended PAID', racedPayment.status === 'PAID', racedPayment.status);
  check('exactly one PAID attempt despite the race',
    racedPayment.attempts.filter((x) => x.status === 'PAID').length === 1,
    JSON.stringify(racedPayment.attempts));
  const racedCounts = await reservationCounts(racing._id);
  check('all 4 seats CONFIRMED, none double-confirmed',
    racedCounts.confirmed === 4 && racedCounts.total === 4, JSON.stringify(racedCounts));
}

async function testFailureAndRetry() {
  SECTION('8a. Simulated failure is a 200 domain outcome; retry allowed');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 2 });

  // The client also claims success — the server must ignore it (req. 3 & 10).
  const declined = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test', simulation: 'failure', status: 'PAID', success: true },
  });

  check('decline returns HTTP 200, not an error status', declined.status === 200, String(declined.status));
  check('outcome is FAILED despite the client claiming PAID', declined.body?.outcome === 'FAILED', declined.body?.outcome);
  check('client-supplied status field was ignored', declined.body?.payment?.status === 'FAILED');
  check('failure reason surfaced', typeof declined.body?.payment?.lastError === 'string');

  const afterFail = await reloadBooking(booking._id);
  check('booking STAYS PENDING_PAYMENT after a decline', afterFail.status === 'PENDING_PAYMENT', afterFail.status);
  const counts = await reservationCounts(booking._id);
  check('seats remain HELD so a retry can succeed', counts.held === 2, JSON.stringify(counts));

  // Retry with a different method → succeeds.
  const retried = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test' },
  });
  check('retry succeeds', retried.status === 200 && retried.body?.outcome === 'PAID', `${retried.status}/${retried.body?.outcome}`);
  check('booking now BOOKED', (await reloadBooking(booking._id)).status === 'BOOKED');

  const payment = await collections.payments.findOne({ bookingId: booking._id });
  check('audit trail keeps both attempts', payment.attempts.length === 2, JSON.stringify(payment.attempts));
  check('first attempt FAILED, second PAID',
    payment.attempts[0].status === 'FAILED' && payment.attempts[1].status === 'PAID',
    JSON.stringify(payment.attempts.map((x) => x.status)));
}

async function testPendingAndWebhook() {
  SECTION('4 + 8b. Pending payment, webhook signature validation, server-side verify');
  await setup();
  const provider = getPaymentProvider();
  provider._reset();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 1 });

  const pending = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test', simulation: 'pending' },
  });
  check('pending returns 200 with outcome PENDING', pending.status === 200 && pending.body?.outcome === 'PENDING', `${pending.status}/${pending.body?.outcome}`);
  check('pending payment carries a deadline', Boolean(pending.body?.payment?.expiresAt));
  check('booking still PENDING_PAYMENT while pending', (await reloadBooking(booking._id)).status === 'PENDING_PAYMENT');
  const heldCounts = await reservationCounts(booking._id);
  check('seats still HELD while pending', heldCounts.held === 1, JSON.stringify(heldCounts));

  const doc = await collections.payments.findOne({ bookingId: booking._id });
  const providerRef = doc.providerRef;
  check('server stored the provider reference', typeof providerRef === 'string' && providerRef.startsWith('SANDBOX-'), providerRef);

  // ── signature validation ──
  const unsigned = await postWebhook(JSON.stringify({ data: { providerRef, status: 'PAID' } }));
  check('missing signature → 401', unsigned.status === 401, String(unsigned.status));

  const forged = await postWebhook(
    JSON.stringify({ data: { providerRef, status: 'PAID' } }),
    'deadbeef',
  );
  check('bogus signature → 401', forged.status === 401, String(forged.status));

  const lying = { data: { providerRef, status: 'PAID', transactionId: 'TEST-000001' } };
  const lyingRaw = Buffer.from(JSON.stringify(lying), 'utf8');
  const wrongKey = await postWebhook(lyingRaw, provider.sign(Buffer.from(JSON.stringify({ data: { providerRef, status: 'FAILED' } }), 'utf8')));
  check('signature over different bytes → 401', wrongKey.status === 401, String(wrongKey.status));

  // ── unsigned content is not trusted even when the signature is valid ──
  const claimPaid = Buffer.from(JSON.stringify({ data: { providerRef, status: 'PAID', transactionId: 'TEST-999999' } }), 'utf8');
  const stillPending = await postWebhook(claimPaid, provider.sign(claimPaid));
  check('webhook is accepted (valid signature)', stillPending.status === 200, String(stillPending.status));
  check('provider still says PENDING → outcome PENDING, not the payload claim', stillPending.body?.outcome === 'PENDING', stillPending.body?.outcome);
  check('booking NOT booked from an unverified claim', (await reloadBooking(booking._id)).status === 'PENDING_PAYMENT');

  // ── the provider really settles it, then signs the callback ──
  await provider.resolve({ providerRef, status: 'PAID' });
  const { body: settledBody, signature } = provider.buildWebhook({ providerRef, status: 'PAID' });
  const settled = await postWebhook(settledBody, signature);
  check('signed, verified webhook → 200', settled.status === 200, String(settled.status));
  check('outcome PAID', settled.body?.outcome === 'PAID', settled.body?.outcome);
  check('booking BOOKED after verified webhook', (await reloadBooking(booking._id)).status === 'BOOKED');
  const counts = await reservationCounts(booking._id);
  check('seat CONFIRMED after verified webhook', counts.confirmed === 1, JSON.stringify(counts));

  // ── re-delivery is idempotent ──
  const redelivered = await postWebhook(settledBody, signature);
  check('re-delivered webhook → 200 duplicate', redelivered.status === 200 && redelivered.body?.duplicate === true, JSON.stringify(redelivered.body));
  const afterRedelivery = await collections.payments.findOne({ bookingId: booking._id });
  check('re-delivery added no attempt', afterRedelivery.attempts.filter((a) => a.status === 'PAID').length === 1, JSON.stringify(afterRedelivery.attempts));

  // ── a signed payload that contradicts the provider is not believed ──
  const trip2 = await makeTrip();
  const declinedBooking = await makePendingBooking(trip2, { passengers: 1 });
  const declined = await api(`/bookings/${declinedBooking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test', simulation: 'failure' },
  });
  check('setup: decline recorded', declined.body?.outcome === 'FAILED');
  const declinedDoc = await collections.payments.findOne({ bookingId: declinedBooking._id });
  const { body: liarsBody, signature: liarsSig } = provider.buildWebhook({
    providerRef: declinedDoc.providerRef,
    status: 'PAID',
  });
  const contradicted = await postWebhook(liarsBody, liarsSig);
  check('signed "PAID" webhook contradicted by the provider → still FAILED',
    contradicted.status === 200 && contradicted.body?.outcome === 'FAILED',
    JSON.stringify(contradicted.body));
  check('booking stays PENDING_PAYMENT', (await reloadBooking(declinedBooking._id)).status === 'PENDING_PAYMENT');

  // ── unknown provider reference ──
  const unknownRef = Buffer.from(JSON.stringify({ data: { providerRef: 'SANDBOX-NOPE', status: 'PAID' } }), 'utf8');
  const unknown = await postWebhook(unknownRef, provider.sign(unknownRef));
  check('unknown providerRef → 404', unknown.status === 404, String(unknown.status));

  // ── a payment that settles via polling instead of a webhook ──
  const polled = await getPaymentForBooking({ pnr: booking.pnr, actor: ACTOR });
  check('polling reports the settled payment', polled.outcome === 'PAID');
}

async function testPaymentTimeout() {
  SECTION('9a. Payment timeout: a stale PENDING attempt fails and stays retryable');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 1 });

  const pending = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test', simulation: 'pending' },
  });
  check('attempt is PENDING', pending.body?.outcome === 'PENDING');

  const before = await expireStalePayments({ now: new Date() });
  check('nothing expires before the deadline', before.expired === 0, String(before.expired));

  const later = new Date(Date.now() + env.paymentPendingTtlMs + 1000);
  const swept = await expireStalePayments({ now: later });
  check('stale attempt expires', swept.expired === 1, String(swept.expired));

  const payment = await collections.payments.findOne({ bookingId: booking._id });
  check('payment is FAILED with reason "payment timeout"', payment.status === 'FAILED' && payment.lastError === 'payment timeout', `${payment.status}/${payment.lastError}`);
  check('booking still PENDING_PAYMENT — hold is independent', (await reloadBooking(booking._id)).status === 'PENDING_PAYMENT');
  const counts = await reservationCounts(booking._id);
  check('seats still HELD, so a retry can succeed', counts.held === 1, JSON.stringify(counts));

  const retried = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test' },
  });
  check('retry after timeout succeeds', retried.status === 200 && retried.body?.outcome === 'PAID', `${retried.status}/${retried.body?.outcome}`);
  const audit = await collections.payments.findOne({ bookingId: booking._id });
  check('audit shows PENDING → FAILED(timeout) → PAID',
    audit.attempts.map((a) => a.status).join(',') === 'PENDING,FAILED,PAID',
    JSON.stringify(audit.attempts.map((a) => a.status)));
}

async function testExpiredSeatHold() {
  SECTION('9b. An expired seat hold cannot be paid for');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 2, expiresAt: new Date(Date.now() - 60_000) });

  const res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test' },
  });

  check('paying a lapsed hold → 409', res.status === 409, String(res.status));
  check('message explains the expired hold', /hold expired/i.test(res.body?.error ?? ''), res.body?.error);

  const expired = await reloadBooking(booking._id);
  check('booking flipped to EXPIRED', expired.status === 'EXPIRED', expired.status);
  const counts = await reservationCounts(booking._id);
  check('seats released (EXPIRED, inactive)', counts.expired === 2 && counts.held === 0, JSON.stringify(counts));
  check('no payment document was written', (await collections.payments.countDocuments({ bookingId: booking._id })) === 0);

  const again = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test' },
  });
  check('paying an EXPIRED booking again → 409', again.status === 409, String(again.status));
}

async function testValidationAndEdgeCases() {
  SECTION('Validation, state machine and error contract');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 1 });

  const badMethod = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, body: { method: 'visa_1234' },
  });
  check('unknown method → 400', badMethod.status === 400, String(badMethod.status));

  const noMethod = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, body: {},
  });
  check('missing method → 400', noMethod.status === 400, String(noMethod.status));

  const badSim = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, body: { method: 'bkash_test', simulation: 'always-win' },
  });
  check('unknown simulation → 400', badSim.status === 400, String(badSim.status));

  const badPnr = await api('/bookings/%21%21%21/pay', {
    method: 'POST', token: USER_TOKEN, body: { method: 'bkash_test' },
  });
  check('malformed PNR → 400', badPnr.status === 400, String(badPnr.status));

  const unknownPnr = await api('/bookings/RTB-ZZZ999/pay', {
    method: 'POST', token: USER_TOKEN, body: { method: 'bkash_test' },
  });
  check('unknown PNR → 404', unknownPnr.status === 404, String(unknownPnr.status));

  const noPaymentYet = await api(`/bookings/${booking.pnr}/payment`, { token: USER_TOKEN });
  check('status before any attempt → 404', noPaymentYet.status === 404, String(noPaymentYet.status));

  // Admin may act on someone else's booking (ownership gate allows admins).
  const adminPay = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST', token: ADMIN_TOKEN, body: { method: 'bkash_test' },
  });
  check('admin can settle another guest booking', adminPay.status === 200 && adminPay.body?.outcome === 'PAID', `${adminPay.status}/${adminPay.body?.outcome}`);

  // Already paid → 409 with a fresh Idempotency-Key.
  const paidAgain = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, headers: { 'Idempotency-Key': 'fresh-key' }, body: { method: 'bkash_test' },
  });
  check('second payment with a new key → 409', paidAgain.status === 409, String(paidAgain.status));

  // CANCELLED booking cannot be paid.
  const cancelledTrip = await makeTrip();
  const cancelled = await makePendingBooking(cancelledTrip, { passengers: 1, status: 'CANCELLED' });
  const cancelPay = await api(`/bookings/${cancelled.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, body: { method: 'bkash_test' },
  });
  check('cancelled booking → 409', cancelPay.status === 409, String(cancelPay.status));

  // Departure within the 2-hour cutoff cannot be paid.
  const soonTrip = await makeTrip();
  const stops = await collections.trips.findOne({ _id: soonTrip._id });
  await collections.trips.updateOne(
    { _id: soonTrip._id },
    { $set: setPatch({ 'stops.0.departureAt': new Date(Date.now() + 30 * 60_000) }) },
  );
  check('fixture trip loaded', Array.isArray(stops.stops));
  const cutoffBooking = await makePendingBooking(soonTrip, { passengers: 1 });
  const cutoff = await api(`/bookings/${cutoffBooking.pnr}/pay`, {
    method: 'POST', token: USER_TOKEN, body: { method: 'bkash_test' },
  });
  check('inside the 2-hour cutoff → 409', cutoff.status === 409, String(cutoff.status));

  const status = await api(`/bookings/${booking.pnr}/payment`, { token: USER_TOKEN });
  check('status endpoint reads back a settled payment', status.status === 200 && status.body?.payment?.status === 'PAID', JSON.stringify(status.body));
}

async function testConfirmHoldsStillIdempotent() {
  SECTION('Cross-check: inventory confirmation stays idempotent under composition');
  await setup();
  const trip = await makeTrip();
  const booking = await makePendingBooking(trip, { passengers: 2 });

  const first = await confirmHolds(booking._id, { actor: ACTOR });
  const second = await confirmHolds(booking._id, { actor: ACTOR });
  check('first confirm flips 2', first.confirmed === 2, JSON.stringify(first));
  check('second confirm flips 0', second.confirmed === 0, JSON.stringify(second));

  const noActor = await statusOf(() => confirmHolds(booking._id, {}));
  check('confirm without an actor → 401', noActor === 401, String(noActor));

  const wrongActor = await statusOf(() =>
    confirmHolds(booking._id, { actor: { phone: '01800000000', role: 'user' } }),
  );
  check("confirm on someone else's booking → 403", wrongActor === 403, String(wrongActor));
}

/* ────────────────────────── runner ────────────────────────── */

async function main() {
  try {
    console.log('Starting replica set (transactions require one)…');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    console.log(`Replica set ready: ${replSet.getUri()}`);

    // Opens the app's own connection (the same one `collections.*` reads
    // through) and applies every index — no separate sync step needed.
    await connectTestDatabase(replSet.getUri());
    console.log('Indexes synced.');

    server = http.createServer(createApp()).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    BASE = `http://127.0.0.1:${server.address().port}/api`;
    console.log(`API listening on ${BASE}`);

    await setup();
    await testProviderIsSandboxMock();
    await testNoCardDataStored();
    await testAuthGate();
    await testGuestPhoneOwnership();
    await testHappyPath();
    await testDuplicateConfirmation();
    await testFailureAndRetry();
    await testPendingAndWebhook();
    await testPaymentTimeout();
    await testExpiredSeatHold();
    await testValidationAndEdgeCases();
    await testConfirmHoldsStillIdempotent();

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
