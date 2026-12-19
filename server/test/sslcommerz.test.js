/**
 * SSLCommerz provider tests — sandbox-first hosted checkout.
 *
 * Boots the real Express app with `PAYMENT_PROVIDER=sslcommerz`,
 * `PAYMENT_MODE=sandbox`, the shared `testbox` store defaults and
 * `SSLCOMMERZ_BASE_URL` pointed at a local fake SSLCommerz server, so the
 * actual HTTP calls (session init + validator API) are exercised end-to-end:
 *
 *   1  provider registry, public config endpoint, sandbox env defaults
 *   2  input validation (method + simulation) and ownership/auth gates
 *   3  hosted checkout init: form fields, redirectUrl, pending reuse, holds
 *   4  success callback: server-side validation → settlement → 303 redirect
 *   5  validation failures: invalid / mismatched / unavailable validator
 *   6  fail/cancel callbacks: FAILED payment, booking + seats stay held, retry
 *   7  IPN: settlement, idempotent replay, forged/unknown transactions
 *   8  gateway init failures are 200 domain outcomes (retryable, no redirect)
 *   9  expired hosted session replaced; old tran_id cannot settle
 *  10  no card data accepted or stored anywhere
 *  11  env fail-fast rules (live needs real credentials; SSLCOMMERZ_IS_SANDBOX
 *      alias; mock stays sandbox)
 *
 * Run: node test/sslcommerz.test.js
 */
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const SERVER_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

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

const PHONE = '01712345678';
const tokenFor = (actor, signAuthToken) =>
  signAuthToken({
    userId: actor.userId ?? null,
    role: actor.role,
    phone: actor.phone ?? null,
  });

/* ─────────────────────── fake SSLCommerz gateway ─────────────────────── */

let gatewayServer;
let gatewayBase;

const gateway = {
  initHandler: null, // (req, res, fields) => void ; null = default success
  initCalls: [],
  validateCalls: [],
  validations: new Map(),
  reset() {
    this.initHandler = null;
    this.initCalls = [];
    this.validateCalls = [];
    this.validations.clear();
  },
};

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function gatewayHandler(req, res) {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/gwprocess/v4/api.php') {
      const fields = Object.fromEntries(new URLSearchParams(await readBody(req)));
      gateway.initCalls.push(fields);
      if (gateway.initHandler) {
        gateway.initHandler(req, res, fields);
        return;
      }
      sendJson(res, 200, {
        status: 'SUCCESS',
        sessionkey: `SESSION-${fields.tran_id}`,
        tran_id: fields.tran_id,
        store_id: fields.store_id,
        GatewayPageURL: `${gatewayBase}/gwprocess/v4/gw.php?sessionkey=SESSION-${fields.tran_id}`,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/validator/api/validationserverAPI.php') {
      const params = Object.fromEntries(url.searchParams);
      gateway.validateCalls.push({ method: req.method, ...params });
      const entry = gateway.validations.get(params.val_id);
      if (!entry) {
        sendJson(res, 200, {
          status: 'INVALID_TRANSACTION',
          tran_id: 'unknown',
          amount: '0',
          currency: 'BDT',
        });
        return;
      }
      if (entry.kind === 'destroy') {
        req.socket.destroy();
        return;
      }
      if (entry.kind === 'http') {
        sendJson(res, entry.statusCode, { error: 'stub failure' });
        return;
      }
      sendJson(res, 200, entry.body);
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  } catch {
    if (!res.headersSent) sendJson(res, 500, { error: 'stub error' });
    else res.destroy();
  }
}

let valSeq = 0;

/** Register a valid-looking validator response for a val_id. */
function approveValidation({
  valId = `VAL-${++valSeq}`,
  tranId,
  amount,
  currency = 'BDT',
  bankTranId = `BANK-${valSeq}`,
  overrides = {},
} = {}) {
  gateway.validations.set(valId, {
    kind: 'json',
    body: {
      status: 'VALID',
      val_id: valId,
      tran_id: tranId,
      amount: Number(amount).toFixed(2),
      currency,
      bank_tran_id: bankTranId,
      store_id: 'testbox',
      card_no: '411111******1111',
      card_type: 'VISA-SAVER',
      ...overrides,
    },
  });
  return valId;
}

/* ─────────────────────────── app references (loaded after env) ───────── */

let collections;
let insertDoc;
let setPatch;
let newId;
let signAuthToken;
let env;
let payments;
let inventory;

let replSet;
let server;
let BASE;

let USER_TOKEN;
let OTHER_TOKEN;

/* ─────────────────────────── fixtures & helpers ───────────────────────── */

let train;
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

  train = await insertDoc(collections.trains, {
    number: '1002',
    name: 'Meghna Runner',
    type: 'Express',
  });
  const coach = await insertDoc(collections.coaches, {
    trainId: train._id,
    coachCode: 'A',
    classCode: 'SHOVAN',
    seatCount,
    sortOrder: 1,
  });
  for (let i = 1; i <= seatCount; i += 1) {
    await insertDoc(collections.seats, {
      coachId: coach._id,
      seatNumber: `A${i}`,
      position: i % 2 === 1 ? 'WINDOW' : 'AISLE',
      sortOrder: i,
    });
  }
}

async function makeTrip() {
  const base = Date.now() + 5 * 24 * 60 * 60 * 1000;
  return insertDoc(collections.trips, {
    routeId: newId(),
    trainId: train._id,
    serviceDate: '2026-12-20',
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

async function makePendingBooking(trip, { passengers = 1, phone = PHONE } = {}) {
  pnrSeq += 1;
  const booking = await insertDoc(collections.bookings, {
    pnr: `RTB-S${String(pnrSeq).padStart(5, '0')}`,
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
    email: 'rahim@example.com',
    status: 'PENDING_PAYMENT',
    expiresAt: new Date(Date.now() + 15 * 60_000),
  });

  const seats = await inventory.findFreeSeats({
    tripId: trip._id,
    boardSeq: 0,
    alightSeq: 3,
    classCode: 'SHOVAN',
    count: passengers,
  });
  await inventory.holdSeats({
    tripId: trip._id,
    bookingId: booking._id,
    boardSeq: 0,
    alightSeq: 3,
    seats: seats.map((s, i) => ({ seatId: s.seatId, passengerIndex: i })),
    actor: { phone, role: 'user' },
  });

  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await collections.bookings.updateOne({ _id: booking._id }, { $set: setPatch({ expiresAt }) });
  booking.expiresAt = expiresAt;
  return booking;
}

async function freshBooking(options = {}) {
  return makePendingBooking(await makeTrip(), options);
}

const reloadBooking = (id) => collections.bookings.findOne({ _id: id });
const reloadPaymentByBooking = (bookingId) => collections.payments.findOne({ bookingId });
const reloadPayment = (id) => collections.payments.findOne({ _id: id });

async function reservationCounts(bookingId) {
  const rows = await collections.seatReservations.find({ bookingId }).toArray();
  return {
    total: rows.length,
    confirmed: rows.filter((r) => r.status === 'CONFIRMED' && r.active === true).length,
    held: rows.filter((r) => r.status === 'HELD' && r.active === true).length,
    expired: rows.filter((r) => r.status === 'EXPIRED' && r.active === false).length,
  };
}

/* ─────────────────────────── HTTP harness ─────────────────────────── */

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

/** Form-urlencoded callback POST without following the 303 redirect. */
async function formPost(path, fields, { method = 'POST' } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : new URLSearchParams(fields).toString(),
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, location: res.headers.get('location'), body: json, text };
}

function redirectInfo(location) {
  try {
    const url = new URL(location);
    return {
      origin: url.origin,
      pathname: url.pathname,
      params: url.searchParams,
      status: url.searchParams.get('status'),
      pnr: url.searchParams.get('pnr'),
      phone: url.searchParams.get('phone'),
    };
  } catch {
    return { origin: '', pathname: '', params: new URLSearchParams(), status: null, pnr: null, phone: null };
  }
}

/** Start a hosted session and return the API response + gateway tran_id. */
async function initiate(booking, { extra = {}, token = USER_TOKEN } = {}) {
  const before = gateway.initCalls.length;
  const res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token,
    body: { method: 'sslcommerz', ...extra },
  });
  const call = gateway.initCalls.length > before ? gateway.initCalls.at(-1) : null;
  const payment = await reloadPaymentByBooking(booking._id);
  return { res, call, tranId: call?.tran_id ?? payment?.providerRef ?? null, payment };
}

/* ─────────────────────────────── tests ─────────────────────────────── */

async function testEnvProviderAndConfig() {
  SECTION('1. SSLCommerz provider registry, sandbox defaults, public config');
  const provider = payments.getPaymentProvider();

  check('registry resolves the sslcommerz provider', provider?.name === 'sslcommerz', provider?.name);
  check('provider mode is sandbox', provider?.mode === 'sandbox', provider?.mode);
  check('provider is not flagged as mock', provider?.isMock === false);
  check('provider uses the hosted redirect flow', provider?.flow === 'redirect', provider?.flow);
  check('provider accepts only the sslcommerz method', [...(provider?.methods ?? [])].join(',') === 'sslcommerz');
  check('provider does not support simulation directives', provider?.supportsSimulation === false);
  check(
    "sandbox defaults to SSLCommerz's official shared testbox store (testbox/qwerty)",
    env.sslcommerzStoreId === 'testbox' && env.sslcommerzStorePassword === 'qwerty',
    `${env.sslcommerzStoreId}/${env.sslcommerzStorePassword ? 'set' : 'empty'}`,
  );
  check('sandbox base URL honours the test override', env.sslcommerzBaseUrl === gatewayBase, env.sslcommerzBaseUrl);
  check('mock payment token export is unchanged', [...payments.PAYMENT_METHODS].join(',') === 'bkash_test,card_test');

  const config = await api('/payments/config');
  check('GET /payments/config → 200', config.status === 200, String(config.status));
  check(
    'config exposes provider/mode/flow/methods/supportsSimulation',
    config.body?.provider === 'sslcommerz' &&
      config.body?.mode === 'sandbox' &&
      config.body?.flow === 'redirect' &&
      JSON.stringify(config.body?.methods) === '["sslcommerz"]' &&
      config.body?.supportsSimulation === false,
    JSON.stringify(config.body),
  );
  check('config leaks no store credentials', !JSON.stringify(config.body ?? {}).includes('testbox'));

  // Env fail-fast rules in isolated child processes (config validation only).
  const boot = (overrides) =>
    spawnSync(process.execPath, ['-e', "import('./src/config/env.js').then(() => console.log('BOOT_OK'))"], {
      cwd: SERVER_ROOT,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, ...overrides },
    });

  const sandboxBoot = boot({});
  check(
    'sslcommerz sandbox config boots without contacting SSLCommerz',
    sandboxBoot.status === 0 && sandboxBoot.stdout.includes('BOOT_OK'),
    `${sandboxBoot.status} ${sandboxBoot.stderr?.slice(0, 120)}`,
  );

  const liveNoCreds = boot({
    PAYMENT_PROVIDER: 'sslcommerz',
    PAYMENT_MODE: 'live',
    SSLCOMMERZ_STORE_ID: '',
    SSLCOMMERZ_STORE_PASSWORD: '',
  });
  check(
    'live mode without store credentials fails fast',
    liveNoCreds.status === 1 && /SSLCOMMERZ_STORE_ID is required when PAYMENT_MODE=live/.test(liveNoCreds.stderr),
    `${liveNoCreds.status} ${liveNoCreds.stderr?.slice(0, 160)}`,
  );

  const mockLive = boot({ PAYMENT_PROVIDER: 'mock-sandbox', PAYMENT_MODE: 'live' });
  check(
    'mock-sandbox rejects live mode at boot',
    mockLive.status === 1 && /PAYMENT_MODE must be "sandbox"/.test(mockLive.stderr),
    `${mockLive.status} ${mockLive.stderr?.slice(0, 160)}`,
  );

  // SSLCOMMERZ_IS_SANDBOX is the SSLCommerz-style alias for PAYMENT_MODE,
  // honoured only when PAYMENT_MODE is unset (PAYMENT_MODE wins if both set).
  const flagOff = boot({
    PAYMENT_PROVIDER: 'sslcommerz',
    PAYMENT_MODE: '',
    SSLCOMMERZ_IS_SANDBOX: 'false',
    SSLCOMMERZ_STORE_ID: '',
    SSLCOMMERZ_STORE_PASSWORD: '',
  });
  check(
    'SSLCOMMERZ_IS_SANDBOX=false selects live mode (store creds then required)',
    flagOff.status === 1 && /SSLCOMMERZ_STORE_ID is required when PAYMENT_MODE=live/.test(flagOff.stderr),
    `${flagOff.status} ${flagOff.stderr?.slice(0, 160)}`,
  );

  const flagInvalid = boot({
    PAYMENT_PROVIDER: 'sslcommerz',
    PAYMENT_MODE: '',
    SSLCOMMERZ_IS_SANDBOX: 'sometimes',
  });
  check(
    'non-boolean SSLCOMMERZ_IS_SANDBOX fails fast',
    flagInvalid.status === 1 && /SSLCOMMERZ_IS_SANDBOX must be "true" or "false"/.test(flagInvalid.stderr),
    `${flagInvalid.status} ${flagInvalid.stderr?.slice(0, 160)}`,
  );

  const flagOn = boot({
    PAYMENT_PROVIDER: 'sslcommerz',
    PAYMENT_MODE: '',
    SSLCOMMERZ_IS_SANDBOX: 'true',
    SSLCOMMERZ_STORE_ID: '',
    SSLCOMMERZ_STORE_PASSWORD: '',
  });
  check(
    'SSLCOMMERZ_IS_SANDBOX=true boots sandbox with shared-store defaults',
    flagOn.status === 0 && flagOn.stdout.includes('BOOT_OK'),
    `${flagOn.status} ${flagOn.stderr?.slice(0, 160)}`,
  );

  const flagPrecedence = boot({
    PAYMENT_PROVIDER: 'sslcommerz',
    PAYMENT_MODE: 'sandbox',
    SSLCOMMERZ_IS_SANDBOX: 'false',
    SSLCOMMERZ_STORE_ID: '',
    SSLCOMMERZ_STORE_PASSWORD: '',
  });
  check(
    'PAYMENT_MODE wins over SSLCOMMERZ_IS_SANDBOX when both are set',
    flagPrecedence.status === 0 && flagPrecedence.stdout.includes('BOOT_OK'),
    `${flagPrecedence.status} ${flagPrecedence.stderr?.slice(0, 160)}`,
  );
}

async function testInputAndAuthValidation() {
  SECTION('2. Method/simulation validation and auth/ownership gates');
  await setup();
  const booking = await freshBooking({ passengers: 1 });

  const unauth = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    body: { method: 'sslcommerz' },
  });
  check('unauthenticated pay → 401', unauth.status === 401, String(unauth.status));

  const stranger = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: OTHER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check("someone else's booking → 403", stranger.status === 403, String(stranger.status));

  const wrongMethod = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'bkash_test' },
  });
  check(
    'mock test method rejected under sslcommerz → 400',
    wrongMethod.status === 400 && /sslcommerz/.test(wrongMethod.body?.error ?? ''),
    JSON.stringify(wrongMethod.body),
  );

  const badMethod = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'card' },
  });
  check('unlisted method → 400', badMethod.status === 400, String(badMethod.status));

  const sim = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz', simulation: 'failure' },
  });
  check(
    'simulation directive rejected under sslcommerz → 400',
    sim.status === 400 && /simulation is only supported by the mock-sandbox provider/.test(sim.body?.error ?? ''),
    JSON.stringify(sim.body),
  );

  check('rejected requests opened no payment session', gateway.initCalls.length === 0);
  check(
    'rejected requests created no payment document',
    (await collections.payments.countDocuments({ bookingId: booking._id })) === 0,
  );
}

async function testGuestPhoneOwnership() {
  SECTION('2b. Guest hosted payment with PNR + phone');
  await setup();
  gateway.reset();
  const booking = await freshBooking({ passengers: 1, phone: '01766666666' });

  const noProof = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    body: { method: 'sslcommerz' },
  });
  check('no token and no phone → 401', noProof.status === 401, String(noProof.status));

  const wrongPhone = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    body: { method: 'sslcommerz', phone: '01700000000' },
  });
  check("guest pay with wrong phone → 403", wrongPhone.status === 403, String(wrongPhone.status));
  check('wrong phone opened no gateway session', gateway.initCalls.length === 0);

  const started = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    body: { method: 'sslcommerz', phone: '01766666666' },
  });
  check(
    'guest pay with PNR + phone → 200 PENDING + redirectUrl',
    started.status === 200 &&
      started.body?.outcome === 'PENDING' &&
      typeof started.body?.redirectUrl === 'string',
    `${started.status}/${started.body?.outcome}`,
  );
  check(
    'guest hosted session stores providerRef + redirectUrl',
    (await reloadPaymentByBooking(booking._id))?.redirectUrl === started.body?.redirectUrl,
  );

  const poll = await api(`/bookings/${booking.pnr}/payment?phone=01766666666`);
  check(
    'guest polls hosted payment status with phone → 200 PENDING',
    poll.status === 200 && poll.body?.payment?.status === 'PENDING',
    `${poll.status}/${poll.body?.payment?.status}`,
  );
  const wrongPoll = await api(`/bookings/${booking.pnr}/payment?phone=01700000000`);
  check("guest poll with wrong phone → 403", wrongPoll.status === 403, String(wrongPoll.status));
}

async function testHostedCheckoutInit() {
  SECTION('3. Hosted checkout session init, redirectUrl, pending reuse');
  await setup();
  gateway.reset();
  const booking = await freshBooking({ passengers: 2 });

  const started = await initiate(booking, {
    extra: {
      cardNumber: '4111111111111111',
      cvv: '123',
      pin: '0000',
      nid: '19901234567890123',
    },
  });
  const { res, call, tranId, payment } = started;

  check(
    'POST pay → 200 PENDING domain outcome',
    res.status === 200 && res.body?.outcome === 'PENDING' && res.body?.booking?.status === 'PENDING_PAYMENT',
    JSON.stringify(res.body),
  );
  check(
    'response carries the SSLCommerz redirectUrl',
    typeof res.body?.redirectUrl === 'string' &&
      res.body.redirectUrl.startsWith(`${gatewayBase}/gwprocess/v4/gw.php`),
    res.body?.redirectUrl,
  );
  check(
    'payment record is PENDING via method sslcommerz',
    res.body?.payment?.status === 'PENDING' &&
      res.body?.payment?.method === 'sslcommerz' &&
      res.body?.payment?.attemptCount === 1,
    JSON.stringify(res.body?.payment),
  );
  check(
    'providerRef is the alphanumeric SSLCommerz tran_id',
    payment?.providerRef === tranId && /^RTB[A-Z0-9]{8,30}$/.test(tranId ?? ''),
    `${payment?.providerRef} / ${tranId}`,
  );
  check('redirectUrl persisted on the pending payment', payment?.redirectUrl === res.body?.redirectUrl);
  check('one init request hit /gwprocess/v4/api.php', gateway.initCalls.length === 1);
  check(
    'init sends the sandbox store credentials',
    call?.store_id === 'testbox' && call?.store_passwd === 'qwerty',
    `${call?.store_id}/${call?.store_passwd ? 'set' : 'empty'}`,
  );
  check(
    'init sends amount, currency and tran_id',
    call?.total_amount === '900.00' && call?.currency === 'BDT' && call?.tran_id === tranId,
    JSON.stringify({ amount: call?.total_amount, currency: call?.currency, tran: call?.tran_id }),
  );
  check(
    'callback URLs derive from BETTER_AUTH_URL',
    call?.success_url === 'http://localhost:4000/api/payments/sslcommerz/success' &&
      call?.fail_url === 'http://localhost:4000/api/payments/sslcommerz/fail' &&
      call?.cancel_url === 'http://localhost:4000/api/payments/sslcommerz/cancel' &&
      call?.ipn_url === 'http://localhost:4000/api/payments/sslcommerz/ipn',
    JSON.stringify({ s: call?.success_url, f: call?.fail_url, c: call?.cancel_url, i: call?.ipn_url }),
  );
  check(
    'init carries customer + product fields from the booking',
    call?.cus_name === 'Passenger 1' &&
      call?.cus_email === 'rahim@example.com' &&
      call?.cus_phone === PHONE &&
      call?.product_name?.includes(booking.pnr) &&
      call?.num_of_item === '2' &&
      call?.product_profile === 'general' &&
      call?.shipping_method === 'NO',
    JSON.stringify({
      name: call?.cus_name,
      email: call?.cus_email,
      phone: call?.cus_phone,
      item: call?.num_of_item,
    }),
  );
  check(
    'init body never includes card fields from the request',
    !('cardNumber' in (call ?? {})) &&
      !('cvv' in (call ?? {})) &&
      !('pin' in (call ?? {})) &&
      !('nid' in (call ?? {})) &&
      !JSON.stringify(call ?? {}).includes('4111111111111111'),
  );
  check(
    'stored payment contains no card/identity fields',
    !/cardNumber|cvv|pin|nid|4111111111111111/.test(JSON.stringify(payment)),
  );

  const initialCounts = await reservationCounts(booking._id);
  check(
    'seats remain HELD while payment is pending',
    initialCounts.held === 2 && initialCounts.confirmed === 0,
    JSON.stringify(initialCounts),
  );

  const replay = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check(
    'repeat pay while pending reuses the session without a second init',
    replay.status === 200 &&
      replay.body?.alreadyPending === true &&
      replay.body?.redirectUrl === res.body?.redirectUrl &&
      replay.body?.payment?.attemptCount === 1 &&
      gateway.initCalls.length === 1,
    JSON.stringify(replay.body),
  );

  const poll = await api(`/bookings/${booking.pnr}/payment`, { token: USER_TOKEN });
  check(
    'status polling while pending does not settle or lose redirectUrl',
    poll.status === 200 &&
      poll.body?.outcome === 'PENDING' &&
      poll.body?.payment?.status === 'PENDING' &&
      poll.body?.redirectUrl === res.body?.redirectUrl,
    JSON.stringify(poll.body),
  );
}

async function testSuccessCallbackAndIdempotency() {
  SECTION('4. Success callback: validate server-side, settle atomically, idempotent');
  await setup();
  gateway.reset();
  const booking = await freshBooking({ passengers: 2 });
  const started = await initiate(booking);

  const valId = approveValidation({
    tranId: started.tranId,
    amount: booking.totalFare,
    bankTranId: 'BANK-OK-1',
  });
  const callback = await formPost('/payments/sslcommerz/success', {
    tran_id: started.tranId,
    val_id: valId,
    status: 'VALID',
    amount: '900.00',
    card_no: '4111111111111111',
    card_type: 'VISA',
  });
  const redirect = redirectInfo(callback.location);

  check('success callback answers 303 redirect', callback.status === 303, String(callback.status));
  check(
    'redirects to /payment/success with paid + booking refs',
    redirect.origin === 'http://localhost:3000' &&
      redirect.pathname === '/payment/success' &&
      redirect.status === 'paid' &&
      redirect.pnr === booking.pnr &&
      redirect.phone === PHONE,
    callback.location,
  );
  check(
    'validator API called with GET, val_id and store credentials',
    gateway.validateCalls.length === 1 &&
      gateway.validateCalls[0].method === 'GET' &&
      gateway.validateCalls[0].val_id === valId &&
      gateway.validateCalls[0].store_id === 'testbox' &&
      gateway.validateCalls[0].store_passwd === 'qwerty' &&
      gateway.validateCalls[0].format === 'json' &&
      gateway.validateCalls[0].v === '1',
    JSON.stringify(gateway.validateCalls[0]),
  );

  const payment = await reloadPaymentByBooking(booking._id);
  const settledBooking = await reloadBooking(booking._id);
  const counts = await reservationCounts(booking._id);
  check(
    'payment PAID with bank transaction id',
    payment?.status === 'PAID' &&
      payment?.transactionId === 'BANK-OK-1' &&
      payment?.paidAt instanceof Date &&
      payment?.lastError === null,
    JSON.stringify({ s: payment?.status, t: payment?.transactionId, e: payment?.lastError }),
  );
  check('booking flips to BOOKED', settledBooking?.status === 'BOOKED', settledBooking?.status);
  check(
    'both reservations become CONFIRMED + active',
    counts.confirmed === 2 && counts.held === 0 && counts.expired === 0,
    JSON.stringify(counts),
  );
  check(
    'attempts trail records PENDING then PAID',
    payment?.attempts?.length === 2 &&
      payment.attempts[0].status === 'PENDING' &&
      payment.attempts[1].status === 'PAID' &&
      payment.attempts[1].transactionId === 'BANK-OK-1',
    JSON.stringify(payment?.attempts),
  );
  check('redirectUrl cleared after settlement', payment?.redirectUrl === null, String(payment?.redirectUrl));

  const storedJson = JSON.stringify(payment ?? {});
  const forbiddenKeys = ['cardNumber', 'pan', 'cvv', 'cvc', 'expiry', 'card', 'card_no', 'card_type', 'pin', 'nid'];
  check(
    'no card/callback payload fields stored on the payment',
    !forbiddenKeys.some((key) => storedJson.includes(`"${key}"`)) &&
      !storedJson.includes('411111') &&
      !storedJson.includes('VISA'),
    storedJson.slice(0, 200),
  );

  // Duplicate delivery: already settled → nothing validated/written again.
  const duplicate = await formPost('/payments/sslcommerz/success', {
    tran_id: started.tranId,
    val_id: valId,
  });
  const paymentAfterDup = await reloadPayment(payment._id);
  check(
    'duplicate success callback is idempotent',
    duplicate.status === 303 &&
      redirectInfo(duplicate.location).status === 'paid' &&
      gateway.validateCalls.length === 1 &&
      paymentAfterDup?.attempts?.length === 2,
    `${duplicate.status} validate=${gateway.validateCalls.length} attempts=${paymentAfterDup?.attempts?.length}`,
  );

  // A late fail after settlement must never rewrite PAID/BOOKED.
  const lateFail = await formPost('/payments/sslcommerz/fail', {
    tran_id: started.tranId,
    status: 'FAILED',
  });
  const paymentAfterLate = await reloadPayment(payment._id);
  const bookingAfterLate = await reloadBooking(booking._id);
  check(
    'late fail callback after settlement is ignored',
    lateFail.status === 303 &&
      redirectInfo(lateFail.location).status === 'paid' &&
      paymentAfterLate?.status === 'PAID' &&
      bookingAfterLate?.status === 'BOOKED',
    `${lateFail.status} ${paymentAfterLate?.status}/${bookingAfterLate?.status}`,
  );
}

async function testValidationFailures() {
  SECTION('5. Validator mismatches / outages never settle a booking');
  await setup();
  gateway.reset();

  // 5a. Validator rejects the transaction status.
  let booking = await freshBooking();
  let started = await initiate(booking);
  let valId = `VAL-INVALID-${++valSeq}`;
  gateway.validations.set(valId, {
    kind: 'json',
    body: {
      status: 'INVALID_TRANSACTION',
      tran_id: started.tranId,
      amount: Number(booking.totalFare).toFixed(2),
      currency: 'BDT',
    },
  });
  let callback = await formPost('/payments/sslcommerz/success', {
    tran_id: started.tranId,
    val_id: valId,
  });
  let redirect = redirectInfo(callback.location);
  let payment = await reloadPaymentByBooking(booking._id);
  let storedBooking = await reloadBooking(booking._id);
  check(
    'invalid validation → 303 failed with booking refs',
    callback.status === 303 &&
      redirect.status === 'failed' &&
      redirect.pnr === booking.pnr &&
      redirect.phone === PHONE,
    callback.location,
  );
  check(
    'invalid validation marks payment FAILED, booking stays PENDING_PAYMENT',
    payment?.status === 'FAILED' &&
      storedBooking?.status === 'PENDING_PAYMENT' &&
      payment?.paidAt === null &&
      /did not validate/i.test(payment?.lastError ?? '') &&
      (await reservationCounts(booking._id)).held === 1,
    JSON.stringify({ p: payment?.status, b: storedBooking?.status, e: payment?.lastError }),
  );
  check(
    'failed attempt is recorded in attempts trail',
    payment?.attempts?.length === 2 &&
      payment.attempts[0].status === 'PENDING' &&
      payment.attempts[1].status === 'FAILED',
    JSON.stringify(payment?.attempts),
  );

  // 5b. Valid status but mismatched amount.
  booking = await freshBooking();
  started = await initiate(booking);
  valId = approveValidation({ tranId: started.tranId, amount: 1 });
  callback = await formPost('/payments/sslcommerz/success', { tran_id: started.tranId, val_id: valId });
  redirect = redirectInfo(callback.location);
  payment = await reloadPaymentByBooking(booking._id);
  storedBooking = await reloadBooking(booking._id);
  check(
    'amount mismatch → failed, never settled',
    redirect.status === 'failed' &&
      payment?.status === 'FAILED' &&
      storedBooking?.status === 'PENDING_PAYMENT' &&
      /amount did not match/i.test(payment?.lastError ?? ''),
    JSON.stringify({ s: redirect.status, p: payment?.status, e: payment?.lastError }),
  );

  // 5c. Valid status but mismatched tran_id.
  booking = await freshBooking();
  started = await initiate(booking);
  valId = approveValidation({ tranId: 'RTBOTHER123', amount: booking.totalFare });
  callback = await formPost('/payments/sslcommerz/success', { tran_id: started.tranId, val_id: valId });
  redirect = redirectInfo(callback.location);
  payment = await reloadPaymentByBooking(booking._id);
  storedBooking = await reloadBooking(booking._id);
  check(
    'tran_id mismatch → failed, never settled',
    redirect.status === 'failed' &&
      payment?.status === 'FAILED' &&
      storedBooking?.status === 'PENDING_PAYMENT' &&
      /did not match this transaction/i.test(payment?.lastError ?? ''),
    JSON.stringify({ s: redirect.status, p: payment?.status, e: payment?.lastError }),
  );

  // 5d. Valid status but mismatched currency.
  booking = await freshBooking();
  started = await initiate(booking);
  valId = approveValidation({ tranId: started.tranId, amount: booking.totalFare, currency: 'USD' });
  callback = await formPost('/payments/sslcommerz/success', { tran_id: started.tranId, val_id: valId });
  redirect = redirectInfo(callback.location);
  payment = await reloadPaymentByBooking(booking._id);
  storedBooking = await reloadBooking(booking._id);
  check(
    'currency mismatch → failed, never settled',
    redirect.status === 'failed' &&
      payment?.status === 'FAILED' &&
      storedBooking?.status === 'PENDING_PAYMENT' &&
      /currency did not match/i.test(payment?.lastError ?? ''),
    JSON.stringify({ s: redirect.status, p: payment?.status, e: payment?.lastError }),
  );

  // 5e. Validator HTTP outage → PENDING (never settle, never fail on outage).
  booking = await freshBooking();
  started = await initiate(booking);
  valId = `VAL-DOWN-${++valSeq}`;
  gateway.validations.set(valId, { kind: 'http', statusCode: 503 });
  callback = await formPost('/payments/sslcommerz/success', { tran_id: started.tranId, val_id: valId });
  redirect = redirectInfo(callback.location);
  payment = await reloadPaymentByBooking(booking._id);
  storedBooking = await reloadBooking(booking._id);
  check(
    'validator outage → 303 pending, payment stays PENDING',
    redirect.status === 'pending' &&
      redirect.pnr === booking.pnr &&
      payment?.status === 'PENDING' &&
      storedBooking?.status === 'PENDING_PAYMENT' &&
      /temporarily unavailable/i.test(payment?.lastError ?? ''),
    JSON.stringify({ s: redirect.status, p: payment?.status, e: payment?.lastError }),
  );

  // 5f. Validator network error (socket destroyed) → PENDING as well.
  const downBooking = await freshBooking();
  const downStart = await initiate(downBooking);
  const netValId = `VAL-NET-${++valSeq}`;
  gateway.validations.set(netValId, { kind: 'destroy' });
  const netCallback = await formPost('/payments/sslcommerz/success', {
    tran_id: downStart.tranId,
    val_id: netValId,
  });
  const netPayment = await reloadPaymentByBooking(downBooking._id);
  check(
    'validator network failure → pending, not settled',
    redirectInfo(netCallback.location).status === 'pending' &&
      netPayment?.status === 'PENDING' &&
      (await reloadBooking(downBooking._id))?.status === 'PENDING_PAYMENT',
    `${netCallback.location} ${netPayment?.status}`,
  );

  // Replay once the validator recovers → settles.
  gateway.validations.set(valId, {
    kind: 'json',
    body: {
      status: 'VALIDATED',
      val_id: valId,
      tran_id: started.tranId,
      amount: Number(booking.totalFare).toFixed(2),
      currency: 'BDT',
      bank_tran_id: 'BANK-RECOVERED',
    },
  });
  callback = await formPost('/payments/sslcommerz/success', { tran_id: started.tranId, val_id: valId });
  redirect = redirectInfo(callback.location);
  payment = await reloadPaymentByBooking(booking._id);
  storedBooking = await reloadBooking(booking._id);
  check(
    'replayed callback after validator recovery settles the booking',
    redirect.status === 'paid' &&
      payment?.status === 'PAID' &&
      payment?.transactionId === 'BANK-RECOVERED' &&
      storedBooking?.status === 'BOOKED' &&
      (await reservationCounts(booking._id)).confirmed === 1,
    JSON.stringify({ s: redirect.status, p: payment?.status, t: payment?.transactionId }),
  );

  // 5g. Malformed callbacks never settle either.
  const malformedBooking = await freshBooking();
  const malformedStart = await initiate(malformedBooking);
  const noVal = await formPost('/payments/sslcommerz/success', { tran_id: malformedStart.tranId });
  const noValPayment = await reloadPaymentByBooking(malformedBooking._id);
  check(
    'success callback missing val_id → generic failed, payment stays PENDING',
    noVal.status === 303 &&
      redirectInfo(noVal.location).status === 'failed' &&
      !redirectInfo(noVal.location).pnr &&
      noValPayment?.status === 'PENDING' &&
      (await reloadBooking(malformedBooking._id))?.status === 'PENDING_PAYMENT',
    `${noVal.location} ${noValPayment?.status}`,
  );

  const unknownTran = await formPost('/payments/sslcommerz/success', {
    tran_id: 'RTB-UNKNOWN-1',
    val_id: 'ANY',
  });
  check(
    'unknown tran_id callback → generic failed redirect (no PNR leak)',
    unknownTran.status === 303 &&
      redirectInfo(unknownTran.location).status === 'failed' &&
      !redirectInfo(unknownTran.location).pnr,
    unknownTran.location,
  );

  // Forged val_id is rejected by the validator (never registered → INVALID).
  const forgedBooking = await freshBooking();
  const forgedStart = await initiate(forgedBooking);
  const forged = await formPost('/payments/sslcommerz/success', {
    tran_id: forgedStart.tranId,
    val_id: 'FORGED-VAL-ID',
  });
  const forgedPayment = await reloadPaymentByBooking(forgedBooking._id);
  check(
    'forged val_id → failed, booking remains unpaid',
    redirectInfo(forged.location).status === 'failed' &&
      forgedPayment?.status === 'FAILED' &&
      (await reloadBooking(forgedBooking._id))?.status === 'PENDING_PAYMENT',
    JSON.stringify({ s: redirectInfo(forged.location).status, p: forgedPayment?.status }),
  );
}

async function testFailCancelAndRetry() {
  SECTION('6. Fail / cancel callbacks: payment FAILED, holds preserved, retry works');
  await setup();
  gateway.reset();

  const booking = await freshBooking({ passengers: 1 });
  const started = await initiate(booking);

  const failCallback = await formPost('/payments/sslcommerz/fail', {
    tran_id: started.tranId,
    status: 'FAILED',
  });
  const failRedirect = redirectInfo(failCallback.location);
  const failedPayment = await reloadPaymentByBooking(booking._id);
  const failedBooking = await reloadBooking(booking._id);
  const failCounts = await reservationCounts(booking._id);

  check(
    'fail callback → 303 /payment/fail with booking refs',
    failCallback.status === 303 &&
      failRedirect.origin === 'http://localhost:3000' &&
      failRedirect.pathname === '/payment/fail' &&
      failRedirect.status === 'failed' &&
      failRedirect.pnr === booking.pnr &&
      failRedirect.phone === PHONE,
    failCallback.location,
  );
  check(
    'fail marks payment FAILED and booking stays PENDING_PAYMENT',
    failedPayment?.status === 'FAILED' &&
      failedBooking?.status === 'PENDING_PAYMENT' &&
      /failed at SSLCommerz/i.test(failedPayment?.lastError ?? ''),
    JSON.stringify({ p: failedPayment?.status, b: failedBooking?.status, e: failedPayment?.lastError }),
  );
  check(
    'fail keeps seats HELD (not released)',
    failCounts.held === 1 && failCounts.expired === 0 && failCounts.confirmed === 0,
    JSON.stringify(failCounts),
  );
  check('fail callback never calls the validator API', gateway.validateCalls.length === 0);

  const duplicateFail = await formPost('/payments/sslcommerz/fail', {
    tran_id: started.tranId,
    status: 'FAILED',
  });
  const paymentAfterDupFail = await reloadPaymentByBooking(booking._id);
  check(
    'duplicate fail callback is idempotent',
    duplicateFail.status === 303 &&
      redirectInfo(duplicateFail.location).status === 'failed' &&
      paymentAfterDupFail?.attempts?.length === 2,
    `${duplicateFail.status} attempts=${paymentAfterDupFail?.attempts?.length}`,
  );

  // Retry: a fresh tran_id/session; the old failed attempt cannot settle.
  const retry = await initiate(booking);
  check(
    'retry opens a fresh hosted session',
    retry.res.status === 200 &&
      retry.res.body?.outcome === 'PENDING' &&
      retry.tranId !== started.tranId &&
      typeof retry.res.body?.redirectUrl === 'string' &&
      retry.res.body.redirectUrl !== started.res.body?.redirectUrl &&
      retry.res.body?.payment?.attemptCount === 3,
    JSON.stringify(retry.res.body?.payment),
  );
  const retryValId = approveValidation({
    tranId: retry.tranId,
    amount: booking.totalFare,
    bankTranId: 'BANK-RETRY-1',
  });
  const retrySuccess = await formPost('/payments/sslcommerz/success', {
    tran_id: retry.tranId,
    val_id: retryValId,
  });
  check(
    'success after a failed attempt settles the booking',
    redirectInfo(retrySuccess.location).status === 'paid' &&
      (await reloadPaymentByBooking(booking._id))?.status === 'PAID' &&
      (await reloadBooking(booking._id))?.status === 'BOOKED',
    retrySuccess.location,
  );

  const staleSuccess = await formPost('/payments/sslcommerz/success', {
    tran_id: started.tranId,
    val_id: retryValId,
  });
  check(
    'abandoned tran_id from the failed attempt cannot settle later',
    staleSuccess.status === 303 &&
      redirectInfo(staleSuccess.location).status === 'failed' &&
      (await reloadPaymentByBooking(booking._id))?.status === 'PAID' &&
      (await reloadBooking(booking._id))?.status === 'BOOKED',
    staleSuccess.location,
  );

  // Cancel path.
  const cancelBooking = await freshBooking({ passengers: 1 });
  const cancelStart = await initiate(cancelBooking);
  const cancelCallback = await formPost('/payments/sslcommerz/cancel', {
    tran_id: cancelStart.tranId,
    status: 'CANCELLED',
  });
  const cancelRedirect = redirectInfo(cancelCallback.location);
  const cancelledPayment = await reloadPaymentByBooking(cancelBooking._id);
  const cancelCounts = await reservationCounts(cancelBooking._id);
  check(
    'cancel callback → 303 /payment/cancel with booking refs',
    cancelCallback.status === 303 &&
      cancelRedirect.pathname === '/payment/cancel' &&
      cancelRedirect.status === 'cancelled' &&
      cancelRedirect.pnr === cancelBooking.pnr,
    cancelCallback.location,
  );
  check(
    'cancel marks payment FAILED (cancelled), booking + seats stay pending/held',
    cancelledPayment?.status === 'FAILED' &&
      /cancelled at SSLCommerz/i.test(cancelledPayment?.lastError ?? '') &&
      (await reloadBooking(cancelBooking._id))?.status === 'PENDING_PAYMENT' &&
      cancelCounts.held === 1,
    JSON.stringify({ p: cancelledPayment?.status, e: cancelledPayment?.lastError }),
  );

  const unknownCancel = await formPost('/payments/sslcommerz/cancel', {
    tran_id: 'RTB-UNKNOWN-CANCEL',
  });
  check(
    'unknown cancel callback → generic cancelled redirect',
    unknownCancel.status === 303 &&
      redirectInfo(unknownCancel.location).status === 'cancelled' &&
      !redirectInfo(unknownCancel.location).pnr,
    unknownCancel.location,
  );
}

async function testIpn() {
  SECTION('7. IPN: server-to-server validation, idempotent replay, forged rejection');
  await setup();
  gateway.reset();

  const booking = await freshBooking({ passengers: 1 });
  const started = await initiate(booking);
  const valId = approveValidation({
    tranId: started.tranId,
    amount: booking.totalFare,
    bankTranId: 'BANK-IPN-1',
  });

  const ipn = await formPost('/payments/sslcommerz/ipn', {
    tran_id: started.tranId,
    val_id: valId,
    status: 'VALID',
  });
  check(
    'IPN → 200 JSON settled with booking ref',
    ipn.status === 200 &&
      ipn.body?.received === true &&
      ipn.body?.duplicate === false &&
      ipn.body?.outcome === 'PAID' &&
      ipn.body?.pnr === booking.pnr,
    JSON.stringify(ipn.body),
  );
  const payment = await reloadPaymentByBooking(booking._id);
  check(
    'IPN settles payment, booking and seats',
    payment?.status === 'PAID' &&
      payment?.transactionId === 'BANK-IPN-1' &&
      (await reloadBooking(booking._id))?.status === 'BOOKED' &&
      (await reservationCounts(booking._id)).confirmed === 1,
  );

  const ipnDup = await formPost('/payments/sslcommerz/ipn', {
    tran_id: started.tranId,
    val_id: valId,
    status: 'VALID',
  });
  check(
    'duplicate IPN → 200 duplicate, no extra validate/attempt',
    ipnDup.status === 200 &&
      ipnDup.body?.duplicate === true &&
      ipnDup.body?.outcome === 'PAID' &&
      gateway.validateCalls.length === 1 &&
      (await reloadPayment(payment._id))?.attempts?.length === 2,
    JSON.stringify(ipnDup.body),
  );

  const unknownIpn = await formPost('/payments/sslcommerz/ipn', {
    tran_id: 'RTB-IPN-UNKNOWN',
    val_id: 'X',
  });
  check(
    'IPN for unknown tran_id → 404 JSON error',
    unknownIpn.status === 404 && /Unknown payment transaction/.test(unknownIpn.body?.error ?? ''),
    `${unknownIpn.status} ${JSON.stringify(unknownIpn.body)}`,
  );

  const missingIpn = await formPost('/payments/sslcommerz/ipn', {});
  check('IPN missing tran_id → 400 JSON error', missingIpn.status === 400, String(missingIpn.status));

  // Independent IPN path: settles without any browser success callback.
  const booking2 = await freshBooking({ passengers: 1 });
  const start2 = await initiate(booking2);
  const forged = await formPost('/payments/sslcommerz/ipn', {
    tran_id: start2.tranId,
    val_id: 'FORGED-IPN-VAL',
    status: 'VALID',
  });
  const payment2 = await reloadPaymentByBooking(booking2._id);
  check(
    'forged IPN val_id → recorded FAILED, never settles',
    forged.status === 200 &&
      forged.body?.received === true &&
      forged.body?.outcome === 'FAILED' &&
      payment2?.status === 'FAILED' &&
      (await reloadBooking(booking2._id))?.status === 'PENDING_PAYMENT' &&
      (await reservationCounts(booking2._id)).held === 1,
    JSON.stringify(forged.body),
  );

  // IPN when the validator is down: acknowledge, stay PENDING, settle on replay.
  const booking3 = await freshBooking({ passengers: 1 });
  const start3 = await initiate(booking3);
  const downValId = `VAL-IPN-DOWN-${++valSeq}`;
  gateway.validations.set(downValId, { kind: 'http', statusCode: 500 });
  const downIpn = await formPost('/payments/sslcommerz/ipn', {
    tran_id: start3.tranId,
    val_id: downValId,
  });
  const payment3 = await reloadPaymentByBooking(booking3._id);
  check(
    'IPN during validator outage → 200 PENDING, no settlement',
    downIpn.status === 200 &&
      downIpn.body?.received === true &&
      downIpn.body?.outcome === 'PENDING' &&
      payment3?.status === 'PENDING' &&
      (await reloadBooking(booking3._id))?.status === 'PENDING_PAYMENT',
    JSON.stringify(downIpn.body),
  );

  gateway.validations.set(downValId, {
    kind: 'json',
    body: {
      status: 'VALIDATED',
      val_id: downValId,
      tran_id: start3.tranId,
      amount: Number(booking3.totalFare).toFixed(2),
      currency: 'BDT',
      bank_tran_id: 'BANK-IPN-RETRY',
    },
  });
  const recoveredIpn = await formPost('/payments/sslcommerz/ipn', {
    tran_id: start3.tranId,
    val_id: downValId,
  });
  check(
    'IPN replay after validator recovery settles',
    recoveredIpn.status === 200 &&
      recoveredIpn.body?.outcome === 'PAID' &&
      (await reloadPaymentByBooking(booking3._id))?.status === 'PAID' &&
      (await reloadBooking(booking3._id))?.status === 'BOOKED',
    JSON.stringify(recoveredIpn.body),
  );
}

async function testInitFailures() {
  SECTION('8. Session-init failures are 200 FAILED domain outcomes (retryable)');
  await setup();
  gateway.reset();
  const booking = await freshBooking({ passengers: 1 });

  gateway.initHandler = (_req, res) =>
    sendJson(res, 200, { status: 'FAILED', failedreason: 'Store is not active' });
  let res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check(
    'gateway init rejection → 200 FAILED, no redirectUrl',
    res.status === 200 &&
      res.body?.outcome === 'FAILED' &&
      res.body?.payment?.status === 'FAILED' &&
      !('redirectUrl' in (res.body ?? {})),
    JSON.stringify(res.body),
  );
  check(
    'gateway failure reason is recorded for the UI',
    /Store is not active/.test(res.body?.payment?.lastError ?? ''),
    res.body?.payment?.lastError,
  );
  check(
    'init failure keeps booking pending and seats held',
    (await reloadBooking(booking._id))?.status === 'PENDING_PAYMENT' &&
      (await reservationCounts(booking._id)).held === 1,
  );

  gateway.initHandler = (_req, res, fields) =>
    sendJson(res, 200, {
      status: 'SUCCESS',
      GatewayPageURL: 'https://evil.example/phish',
      tran_id: fields.tran_id,
    });
  res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check(
    'off-domain GatewayPageURL is rejected (no open redirect)',
    res.status === 200 &&
      res.body?.outcome === 'FAILED' &&
      res.body?.payment?.status === 'FAILED' &&
      !('redirectUrl' in (res.body ?? {})),
    JSON.stringify(res.body),
  );

  gateway.initHandler = (_req, res) => sendJson(res, 500, { error: 'boom' });
  res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check(
    'gateway HTTP 500 → 200 FAILED (domain outcome, not 5xx)',
    res.status === 200 &&
      res.body?.outcome === 'FAILED' &&
      /HTTP 500/.test(res.body?.payment?.lastError ?? ''),
    JSON.stringify(res.body?.payment ?? res.body),
  );

  gateway.initHandler = (req) => req.socket.destroy();
  res = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  check(
    'gateway unreachable → 200 FAILED with friendly message',
    res.status === 200 &&
      res.body?.outcome === 'FAILED' &&
      /Could not reach SSLCommerz/.test(res.body?.payment?.lastError ?? ''),
    JSON.stringify(res.body?.payment ?? res.body),
  );

  // Retry once the gateway is healthy again.
  gateway.initHandler = null;
  const before = gateway.initCalls.length;
  const retry = await api(`/bookings/${booking.pnr}/pay`, {
    method: 'POST',
    token: USER_TOKEN,
    body: { method: 'sslcommerz' },
  });
  const stored = await reloadPaymentByBooking(booking._id);
  check(
    'retry after init failure opens a new session',
    retry.status === 200 &&
      retry.body?.outcome === 'PENDING' &&
      typeof retry.body?.redirectUrl === 'string' &&
      gateway.initCalls.length === before + 1 &&
      stored?.status === 'PENDING' &&
      stored?.lastError === null,
    JSON.stringify({ status: retry.body?.outcome, pay: stored?.status, err: stored?.lastError }),
  );
}

async function testExpiredSessionAndWebhookGuard() {
  SECTION('9. Expired hosted session replaced; mock webhook disabled');
  await setup();
  gateway.reset();
  const booking = await freshBooking({ passengers: 1 });
  const first = await initiate(booking);

  await collections.payments.updateOne(
    { _id: first.payment._id },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  const second = await initiate(booking);
  const stored = await reloadPaymentByBooking(booking._id);
  check(
    'expired session is timed out and a fresh one opened',
    second.res.status === 200 &&
      second.res.body?.outcome === 'PENDING' &&
      second.tranId !== first.tranId &&
      stored?.status === 'PENDING' &&
      stored?.attempts?.some((a) => a.status === 'FAILED' && a.error === 'payment timeout') &&
      stored?.providerRef === second.tranId,
    JSON.stringify(stored?.attempts),
  );

  const staleCallback = await formPost('/payments/sslcommerz/success', {
    tran_id: first.tranId,
    val_id: 'ANY-VAL',
  });
  const afterStale = await reloadPaymentByBooking(booking._id);
  check(
    'callback for superseded tran_id cannot settle the booking',
    staleCallback.status === 303 &&
      redirectInfo(staleCallback.location).status === 'failed' &&
      !redirectInfo(staleCallback.location).pnr &&
      afterStale?.status === 'PENDING' &&
      (await reloadBooking(booking._id))?.status === 'PENDING_PAYMENT',
    staleCallback.location,
  );

  const webhook = await api('/payments/webhook', {
    method: 'POST',
    body: { data: { providerRef: second.tranId, status: 'PAID' } },
    headers: { 'x-webhook-signature': 'not-a-real-signature' },
  });
  check(
    'signed mock webhook endpoint is disabled under sslcommerz → 400',
    webhook.status === 400 && /callback endpoints/.test(webhook.body?.error ?? ''),
    `${webhook.status} ${JSON.stringify(webhook.body)}`,
  );
}

/* ─────────────────────────────── runner ─────────────────────────────── */

async function main() {
  try {
    gatewayServer = http.createServer(gatewayHandler);
    await new Promise((resolve) => gatewayServer.listen(0, '127.0.0.1', resolve));
    gatewayBase = `http://127.0.0.1:${gatewayServer.address().port}`;

    // Configure env BEFORE importing anything that loads config/env.js.
    // (No helpers/env.js import: that helper pins the mock provider.)
    process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/railway_tests_not_used';
    process.env.PAYMENT_PROVIDER = 'sslcommerz';
    process.env.PAYMENT_MODE = 'sandbox';
    process.env.SSLCOMMERZ_BASE_URL = gatewayBase;
    process.env.BETTER_AUTH_URL = 'http://localhost:4000';
    process.env.CORS_ORIGIN = 'http://localhost:3000,http://127.0.0.1:3000';
    // Pin to empty rather than delete: dotenv (incl. a developer's local
    // `.env.local` sandbox credentials) never overrides pre-set keys, so the
    // suite always exercises the testbox sandbox defaults.
    process.env.SSLCOMMERZ_STORE_ID = '';
    process.env.SSLCOMMERZ_STORE_PASSWORD = '';

    const db = await import('./helpers/db.js');
    const docs = await import('../src/utils/documents.js');
    const appModule = await import('../src/app.js');
    const authModule = await import('../src/middleware/auth.js');
    const envModule = await import('../src/config/env.js');
    const inventoryModule = await import('../src/modules/inventory/index.js');
    const paymentsModule = await import('../src/modules/payments/index.js');

    collections = db.collections;
    insertDoc = docs.insertDoc;
    setPatch = docs.setPatch;
    newId = docs.newId;
    signAuthToken = authModule.signAuthToken;
    env = envModule.env;
    inventory = inventoryModule;
    payments = paymentsModule;

    USER_TOKEN = tokenFor({ phone: PHONE, role: 'user' }, signAuthToken);
    OTHER_TOKEN = tokenFor({ phone: '01800000000', role: 'user' }, signAuthToken);

    console.log('Starting replica set (transactions require one)…');
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    console.log(`Replica set ready: ${replSet.getUri()}`);
    await db.connectTestDatabase(replSet.getUri());
    console.log('Indexes synced.');

    server = http.createServer(appModule.createApp()).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    BASE = `http://127.0.0.1:${server.address().port}/api`;
    console.log(`API listening on ${BASE}`);
    console.log(`Fake SSLCommerz listening on ${gatewayBase}`);

    await testEnvProviderAndConfig();
    await testInputAndAuthValidation();
    await testGuestPhoneOwnership();
    await testHostedCheckoutInit();
    await testSuccessCallbackAndIdempotency();
    await testValidationFailures();
    await testFailCancelAndRetry();
    await testIpn();
    await testInitFailures();
    await testExpiredSessionAndWebhookGuard();

    console.log('\n========================================');
    console.log(`  ${passed} passed, ${failed} failed`);
    console.log('========================================');
  } catch (err) {
    console.error('\nTest harness crashed:', err);
    process.exitCode = 1;
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve)).catch(() => {});
    if (gatewayServer) await new Promise((resolve) => gatewayServer.close(resolve)).catch(() => {});
    await dbDisconnect().catch(() => {});
    if (replSet) await replSet.stop().catch(() => {});
    process.exit(process.exitCode ?? (failed === 0 ? 0 : 1));
  }
}

async function dbDisconnect() {
  const db = await import('./helpers/db.js');
  return db.disconnectTestDatabase();
}

main();
