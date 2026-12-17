/**
 * Admin & auth API test — boots the real server against an in-memory
 * MongoDB and exercises the admin dashboard's backend:
 *
 *   0. Seed script creates (and idempotently re-runs) the admin account
 *   1. Auth: register / login / me, validation, error contract
 *   2. Admin authorization matrix: 401 without identity, 403 for non-admin
 *      on EVERY admin route (UI guards are cosmetic — ARCHITECTURE §7)
 *   3. Dashboard statistics (counts, passengers, revenue net of refunds,
 *      range-scoped period metrics, deltas, snapshot, attention lists)
 *   4. Booking overview (join, ordering, status filter, validation)
 *   5. User management (no password leak, role/active changes, self-lockout)
 *   6. Station management (create/edit/delete, admin list incl. inactive,
 *      soft-disable via active, immutability, in-use 409)
 *   7. Train management (create/edit/delete, generated coach+seat layout,
 *      layout immutable once trips exist)
 *   8. Route management (create/edit/delete, resolved station names,
 *      layout immutable once trips exist)
 *   9. Schedule management (trips: instantiate route×train×date with
 *      operating-day/conflict checks, delay, cancel + seat release,
 *      delete guards, authz on every trip route)
 *
 * Run: node test/admin.test.js   (or: npm test from server/)
 */
import './helpers/env.js';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { ObjectId } from 'mongodb';

import { connectTestDatabase, disconnectTestDatabase, collections } from './helpers/db.js';
import { insertDoc, insertDocs, setPatch, exists } from '../src/utils/documents.js';
import { dhakaDate } from '../src/utils/dhaka.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Derived from the PID so a previous run killed mid-flight (its `finally`
// never ran) can never answer this run's requests from a stale database.
const PORT = 4312 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;

const ADMIN_EMAIL = 'admin@railsathi.local';
const ADMIN_PASSWORD = 'admin12345';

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok || res.status === 503) return true;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  return false;
}

/** HTTP helper: { status, body } with optional Bearer token. */
async function call(method, path, { body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  return { status: res.status, body: parsed };
}

function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });
}

// --- fixtures ---------------------------------------------------------------

async function seedFixtures() {
  // Schema defaults that Mongoose used to apply are written out explicitly
  // (`active`, `status`, `delayMinutes`) — the driver has no schema layer.
  const train = await insertDoc(collections.trains, {
    number: '701',
    name: 'Sample Express',
    type: 'Express',
    active: true,
  });
  await insertDocs(collections.stations, [
    { code: 'DHA', name: 'Dhaka', city: 'Dhaka', active: true },
    { code: 'CTG', name: 'Chattogram', city: 'Chattogram', active: true },
  ]);
  const route = await insertDoc(collections.routes, {
    code: 'DHA-CTG',
    name: 'Dhaka to Chattogram',
    originDepartureTime: '06:30',
    operatingDays: [0, 1, 2, 3, 4, 5, 6],
    active: true,
    stops: [
      { seq: 0, stationCode: 'DHA', stationName: 'Dhaka', arrivalOffsetMin: null, departureOffsetMin: 0, kmFromOrigin: 0 },
      { seq: 1, stationCode: 'CTG', stationName: 'Chattogram', arrivalOffsetMin: 300, departureOffsetMin: 300, kmFromOrigin: 320 },
    ],
  });
  const serviceDate = '2099-01-05'; // far-future Monday → "upcoming" for stats
  const trip = await insertDoc(collections.trips, {
    routeId: route._id,
    trainId: train._id,
    serviceDate,
    originDepartureAt: new Date(`${serviceDate}T00:30:00.000Z`),
    status: 'SCHEDULED',
    delayMinutes: 0,
    stops: [
      { seq: 0, stationCode: 'DHA', stationName: 'Dhaka', arrivalAt: null, departureAt: new Date(`${serviceDate}T00:30:00.000Z`), kmFromOrigin: 0 },
      { seq: 1, stationCode: 'CTG', stationName: 'Chattogram', arrivalAt: new Date(`${serviceDate}T05:30:00.000Z`), departureAt: new Date(`${serviceDate}T05:30:00.000Z`), kmFromOrigin: 320 },
    ],
  });

  const base = {
    tripId: trip._id,
    routeId: route._id,
    serviceDate,
    classCode: 'SHOVAN',
    boardSeq: 0,
    alightSeq: 1,
    boardStationCode: 'DHA',
    alightStationCode: 'CTG',
    journeyFromName: 'Dhaka',
    journeyToName: 'Chattogram',
    farePerPassenger: 750,
    phone: '01711111111',
  };

  // Created sequentially so `createdAt` differs — "newest first" is assertable.
  const mk = async (doc) => {
    await insertDoc(collections.bookings, doc);
    await sleep(5);
  };

  await mk({
    ...base,
    pnr: 'PNRBK001',
    passengers: [
      { name: 'Rahim Uddin', age: 34, gender: 'M' },
      { name: 'Karim Uddin', age: 30, gender: 'M' },
    ],
    farePerPassenger: 750,
    totalFare: 1500,
    status: 'BOOKED',
  });
  await mk({
    ...base,
    pnr: 'PNRPEND1',
    passengers: [{ name: 'Ayesha Khan', age: 28, gender: 'F' }],
    totalFare: 750,
    status: 'PENDING_PAYMENT',
    phone: '01722222222',
  });
  await mk({
    ...base,
    pnr: 'PNRREF01',
    passengers: [{ name: 'Old Booking', age: 40, gender: 'F' }],
    totalFare: 900,
    refundAmount: 450,
    status: 'REFUNDED',
    phone: '01733333333',
  });

  return { trip, route, train };
}

// --- sections ---------------------------------------------------------------

async function main() {
  // A replica set: trip cancellation composes trip + seat-release writes
  // in one transaction (utils/transaction.js).
  const mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const MONGODB_URI = mongod.getUri();
  // The test process seeds fixtures through the app's own connection — the
  // same handle `collections.*` reads through, with every index applied.
  await connectTestDatabase(MONGODB_URI);

  let childOut = '';
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, MONGODB_URI, PORT: String(PORT) },
  });
  server.stdout.on('data', (d) => (childOut += d));
  server.stderr.on('data', (d) => (childOut += d));

  try {
    console.log('\n=== 0. Seed script creates the admin account ===');
    const seed1 = await runNode(['scripts/seed-admin.js'], { MONGODB_URI });
    check('seed script exits 0', seed1.code === 0, seed1.out.slice(-300));
    check('seed reports account created', /Admin account created/.test(seed1.out), seed1.out.slice(-300));
    const seed2 = await runNode(['scripts/seed-admin.js'], { MONGODB_URI });
    check('second run is idempotent', seed2.code === 0 && /already exists/.test(seed2.out), seed2.out.slice(-300));

    const up = await waitForServer();
    // A child that died (e.g. port already taken) would leave some *other*
    // server answering health checks — refuse to continue against it.
    const alive = server.exitCode === null;
    check('server boots', up && alive, childOut.slice(-500));
    if (!up || !alive) throw new Error(`server did not start (alive=${alive})\n${childOut.slice(-1000)}`);

    console.log('\n=== 1. Auth: register / login / me ===');
    const reg = await call('POST', '/api/auth/register', {
      body: { name: 'Normal User', email: 'user@example.com', password: 'secret12' },
    });
    check('register → 201', reg.status === 201, JSON.stringify(reg.body));
    check('register returns a token', typeof reg.body?.token === 'string');
    check('register returns role user', reg.body?.user?.role === 'user');
    check('register response has no passwordHash', reg.body?.user && !('passwordHash' in reg.body.user));
    const userToken = reg.body?.token;

    const evil = await call('POST', '/api/auth/register', {
      body: { name: 'Evil', email: 'evil@example.com', password: 'secret12', role: 'admin' },
    });
    check('body cannot choose its own role', evil.body?.user?.role === 'user');

    const dup = await call('POST', '/api/auth/register', {
      body: { name: 'Dup', email: 'user@example.com', password: 'secret12' },
    });
    check('duplicate email → 409', dup.status === 409, JSON.stringify(dup.body));

    const badEmail = await call('POST', '/api/auth/register', {
      body: { name: 'X', email: 'not-an-email', password: 'secret12' },
    });
    check('invalid email → 400', badEmail.status === 400);
    const shortPw = await call('POST', '/api/auth/register', {
      body: { name: 'X', email: 'x@example.com', password: 'abc' },
    });
    check('short password → 400', shortPw.status === 400);

    const login = await call('POST', '/api/auth/login', {
      body: { email: 'user@example.com', password: 'secret12' },
    });
    check('login → 200 with token', login.status === 200 && typeof login.body?.token === 'string');
    check(
      'login issues Better Auth session token',
      typeof login.body?.betterAuthToken === 'string' && login.body.betterAuthToken.length > 0,
    );
    const baSession = await call('GET', '/api/better-auth/get-session', {
      token: login.body?.betterAuthToken,
    });
    check(
      'GET /api/better-auth/get-session resolves Better Auth user',
      baSession.status === 200 && baSession.body?.user?.email === 'user@example.com',
      JSON.stringify(baSession.body),
    );

    const wrongPw = await call('POST', '/api/auth/login', {
      body: { email: 'user@example.com', password: 'wrongpass' },
    });
    const unknown = await call('POST', '/api/auth/login', {
      body: { email: 'nobody@example.com', password: 'wrongpass' },
    });
    check('wrong password → 401', wrongPw.status === 401);
    check('unknown email → 401', unknown.status === 401);
    check(
      'no account enumeration (same message)',
      wrongPw.body?.error === unknown.body?.error,
      `${wrongPw.body?.error} vs ${unknown.body?.error}`,
    );

    const noFields = await call('POST', '/api/auth/login', { body: { email: 'a@b.c' } });
    check('login without password → 400', noFields.status === 400);

    const me = await call('GET', '/api/auth/me', { token: userToken });
    check('GET /auth/me → own profile', me.status === 200 && me.body?.user?.email === 'user@example.com');
    const meNoToken = await call('GET', '/api/auth/me');
    check('GET /auth/me without token → 401', meNoToken.status === 401);
    const meBadToken = await call('GET', '/api/auth/me', { token: 'garbage' });
    check('GET /auth/me with bad token → 401', meBadToken.status === 401);

    // Admin identity for the rest of the suite (promoted directly — the
    // seed script already proved it can mint one).
    await collections.users.updateOne(
      { email: ADMIN_EMAIL },
      { $set: setPatch({ role: 'admin' }) },
    );
    const adminLogin = await call('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    check('admin login → 200', adminLogin.status === 200, JSON.stringify(adminLogin.body));
    const adminToken = adminLogin.body?.token;
    check('admin token has role admin', adminLogin.body?.user?.role === 'admin');

    console.log('\n=== 2. Admin authorization matrix (401 / 403 / 200) ===');
    const guarded = [
      ['GET', '/api/admin/stats'],
      ['GET', '/api/admin/bookings'],
      ['GET', '/api/admin/users'],
      ['PATCH', '/api/admin/users/000000000000000000000000', { role: 'user' }],
    ];
    for (const [method, path, body] of guarded) {
      const noAuth = await call(method, path, { body });
      check(`${method} ${path} without token → 401`, noAuth.status === 401, String(noAuth.status));
      const asUser = await call(method, path, { body, token: userToken });
      check(`${method} ${path} as user → 403`, asUser.status === 403, String(asUser.status));
    }
    const statsAsAdmin = await call('GET', '/api/admin/stats', { token: adminToken });
    check('GET /admin/stats as admin → 200', statsAsAdmin.status === 200, JSON.stringify(statsAsAdmin.body));
    const badScheme = await fetch(`${BASE}/api/admin/stats`, { headers: { Authorization: 'Token abc' } });
    check('malformed Authorization scheme → 401', badScheme.status === 401);

    console.log('\n=== 3. Dashboard statistics ===');
    const statsFixtures = await seedFixtures();
    const stats = await call('GET', '/api/admin/stats', { token: adminToken });
    const s = stats.body ?? {};
    check('stations count', s.stations === 2, String(s.stations));
    check('trains count', s.trains === 1, String(s.trains));
    check('routes count', s.routes === 1, String(s.routes));
    check('upcoming trips count', s.trips === 1, String(s.trips));
    check('bookings count', s.bookings === 3, String(s.bookings));
    check('passengers = BOOKED only (2)', s.passengers === 2, String(s.passengers));
    check('revenue = booked fare − refunds (1500 − 450)', s.revenue === 1050, String(s.revenue));
    check('users count ≥ 2', s.users >= 2, String(s.users));

    // --- §5.1 range-scoped dashboard metrics ---
    const statBadRange = await call('GET', '/api/admin/stats?range=year', { token: adminToken });
    check('unknown stats range → 400', statBadRange.status === 400, JSON.stringify(statBadRange.body));
    check('stats defaults to the 30d range', s.range === '30d', String(s.range));

    const statToday = await call('GET', '/api/admin/stats?range=today', { token: adminToken });
    const statPeriod = statToday.body?.period ?? {};
    const statSnapshot = statToday.body?.snapshot ?? {};
    const statAttention = statToday.body?.attention ?? {};
    check(
      'range=today → 200 with range echoed',
      statToday.status === 200 && statToday.body?.range === 'today',
      JSON.stringify(statToday.body?.range),
    );
    check(
      'range=today → bookings 3, previous 0, delta 3',
      statPeriod.bookings?.value === 3 && statPeriod.bookings?.previous === 0 && statPeriod.bookings?.delta === 3,
      JSON.stringify(statPeriod.bookings),
    );
    check('range=today → revenue 1050 net of refunds', statPeriod.revenue?.value === 1050, JSON.stringify(statPeriod.revenue));
    check('range=today → pending payments 1', statPeriod.pendingPayments?.value === 1, JSON.stringify(statPeriod.pendingPayments));
    check('range=today → cancelled/refunded 1', statPeriod.cancelledRefunded?.value === 1, JSON.stringify(statPeriod.cancelledRefunded));
    check(
      'range=today → byStatus covers all five statuses',
      statPeriod.byStatus?.BOOKED === 1 &&
        statPeriod.byStatus?.PENDING_PAYMENT === 1 &&
        statPeriod.byStatus?.REFUNDED === 1 &&
        statPeriod.byStatus?.CANCELLED === 0 &&
        statPeriod.byStatus?.EXPIRED === 0,
      JSON.stringify(statPeriod.byStatus),
    );
    check(
      'snapshot: active trains 1, upcoming trips today 0',
      statSnapshot.activeTrains === 1 && statSnapshot.upcomingTripsToday === 0,
      JSON.stringify(statSnapshot),
    );
    check(
      'attention lists empty when nothing needs a look',
      Array.isArray(statAttention.cancelledTripsToday) &&
        statAttention.cancelledTripsToday.length === 0 &&
        statAttention.expiringPayments?.length === 0 &&
        statAttention.unscheduledTrains?.length === 0,
      JSON.stringify(statAttention),
    );

    // Previous-window baseline + attention fixtures (cleaned up below so
    // section 4 still sees the original 3 bookings).
    const statTodayDate = dhakaDate(Date.now());
    const statPrevBooking = await insertDoc(collections.bookings, {
      pnr: 'PNRPREV1',
      status: 'BOOKED',
      totalFare: 500,
      passengers: [{ name: 'Prev Window', age: 30, gender: 'M' }],
      createdAt: new Date(Date.now() - 86_400_000),
      updatedAt: new Date(Date.now() - 86_400_000),
    });
    const statExpiringBooking = await insertDoc(collections.bookings, {
      pnr: 'PNREXP01',
      status: 'PENDING_PAYMENT',
      totalFare: 300,
      expiresAt: new Date(Date.now() + 2 * 60 * 1000),
    });
    const statFarBooking = await insertDoc(collections.bookings, {
      pnr: 'PNRFAR01',
      status: 'PENDING_PAYMENT',
      totalFare: 300,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });
    const statTrainScheduled = await insertDoc(collections.trains, {
      number: '999',
      name: 'Today Express',
      type: 'Express',
      active: true,
    });
    const statTrainIdle = await insertDoc(collections.trains, {
      number: '998',
      name: 'Idle Express',
      type: 'Express',
      active: true,
    });
    const statTrainInactive = await insertDoc(collections.trains, {
      number: '997',
      name: 'Retired Express',
      type: 'Express',
      active: false,
    });
    const statCancelledTrip = await insertDoc(collections.trips, {
      routeId: statsFixtures.route._id,
      trainId: statsFixtures.train._id,
      serviceDate: statTodayDate,
      originDepartureAt: new Date(),
      status: 'CANCELLED',
      delayMinutes: 0,
      stops: [],
    });
    const statScheduledTrip = await insertDoc(collections.trips, {
      routeId: statsFixtures.route._id,
      trainId: statTrainScheduled._id,
      serviceDate: statTodayDate,
      originDepartureAt: new Date(),
      status: 'SCHEDULED',
      delayMinutes: 0,
      stops: [],
    });

    const statWithFixtures = await call('GET', '/api/admin/stats?range=today', { token: adminToken });
    const statBody = statWithFixtures.body ?? {};
    check(
      'previous window feeds the bookings delta',
      statBody.period?.bookings?.value === 5 &&
        statBody.period?.bookings?.previous === 1 &&
        statBody.period?.bookings?.delta === 4,
      JSON.stringify(statBody.period?.bookings),
    );
    check(
      'previous window feeds the revenue delta',
      statBody.period?.revenue?.value === 1050 &&
        statBody.period?.revenue?.previous === 500 &&
        statBody.period?.revenue?.delta === 550,
      JSON.stringify(statBody.period?.revenue),
    );
    check(
      'pending payments count follows the range (3 today vs 0 previous)',
      statBody.period?.pendingPayments?.value === 3 &&
        statBody.period?.pendingPayments?.previous === 0 &&
        statBody.period?.pendingPayments?.delta === 3,
      JSON.stringify(statBody.period?.pendingPayments),
    );
    check(
      'attention: cancelled trip today lists the train',
      statBody.attention?.cancelledTripsToday?.length === 1 &&
        statBody.attention.cancelledTripsToday[0]?.trainNumber === '701' &&
        statBody.attention.cancelledTripsToday[0]?.routeName === 'Dhaka to Chattogram',
      JSON.stringify(statBody.attention?.cancelledTripsToday),
    );
    check(
      'attention: only holds expiring within 5 min',
      statBody.attention?.expiringPayments?.length === 1 &&
        statBody.attention.expiringPayments[0]?.pnr === 'PNREXP01',
      JSON.stringify(statBody.attention?.expiringPayments),
    );
    check(
      'attention: active trains without schedules only',
      statBody.attention?.unscheduledTrains?.length === 1 &&
        statBody.attention.unscheduledTrains[0]?.number === '998',
      JSON.stringify(statBody.attention?.unscheduledTrains),
    );
    check(
      'snapshot: upcoming trips today 1, active trains 3',
      statBody.snapshot?.upcomingTripsToday === 1 && statBody.snapshot?.activeTrains === 3,
      JSON.stringify(statBody.snapshot),
    );

    // Remove the baseline/attention fixtures — section 4 expects 3 bookings.
    await Promise.all([
      collections.bookings.deleteMany({ pnr: { $in: ['PNRPREV1', 'PNREXP01', 'PNRFAR01'] } }),
      collections.trips.deleteMany({ _id: { $in: [statCancelledTrip._id, statScheduledTrip._id] } }),
      collections.trains.deleteMany({
        _id: { $in: [statTrainScheduled._id, statTrainIdle._id, statTrainInactive._id] },
      }),
    ]);

    console.log('\n=== 4. Booking overview ===');
    const all = await call('GET', '/api/admin/bookings', { token: adminToken });
    check('bookings → 200 list of 3', all.status === 200 && all.body?.bookings?.length === 3, JSON.stringify(all.body).slice(0, 200));
    const first = all.body?.bookings?.[0];
    // Fixtures are created BK → PEND → REF, so `PNRREF01` carries the
    // newest `createdAt` and must sort first.
    check('newest first', first?.pnr === 'PNRREF01', first?.pnr);
    const booked = all.body?.bookings?.find((b) => b.pnr === 'PNRBK001');
    check('joined train name', booked?.trainName === 'Sample Express', String(booked?.trainName));
    check('joined train number', booked?.trainNumber === '701', String(booked?.trainNumber));
    check('journey codes joined', booked?.journey?.fromCode === 'DHA' && booked?.journey?.toCode === 'CTG');
    check('service date exposed', booked?.date === '2099-01-05', String(booked?.date));
    check('passengers array exposed', Array.isArray(booked?.passengers) && booked.passengers.length === 2);

    const filtered = await call('GET', '/api/admin/bookings?status=BOOKED', { token: adminToken });
    check('status filter narrows the list', filtered.body?.bookings?.length === 1 && filtered.body.bookings[0].pnr === 'PNRBK001', JSON.stringify(filtered.body));
    const badStatus = await call('GET', '/api/admin/bookings?status=WHATEVER', { token: adminToken });
    check('unknown status → 400', badStatus.status === 400);

    console.log('\n=== 5. User management ===');
    const users = await call('GET', '/api/admin/users', { token: adminToken });
    check('users → 200 with array', users.status === 200 && Array.isArray(users.body?.users));
    check(
      'no passwordHash anywhere in the list',
      Array.isArray(users.body?.users) && users.body.users.every((u) => !('passwordHash' in u)),
    );
    const target = users.body?.users?.find((u) => u.email === 'user@example.com');
    check('registered user listed', Boolean(target));

    const promote = await call('PATCH', `/api/admin/users/${target.id}`, {
      body: { role: 'admin' },
      token: adminToken,
    });
    check('promote to admin → 200', promote.status === 200 && promote.body?.user?.role === 'admin', JSON.stringify(promote.body));

    const deactivate = await call('PATCH', `/api/admin/users/${target.id}`, {
      body: { active: false },
      token: adminToken,
    });
    check('deactivate → 200', deactivate.status === 200 && deactivate.body?.user?.active === false);

    const deactivatedLogin = await call('POST', '/api/auth/login', {
      body: { email: 'user@example.com', password: 'secret12' },
    });
    check('deactivated account cannot log in → 403', deactivatedLogin.status === 403, JSON.stringify(deactivatedLogin.body));

    const adminSelf = users.body?.users?.find((u) => u.email === ADMIN_EMAIL);
    const selfPatch = await call('PATCH', `/api/admin/users/${adminSelf.id}`, {
      body: { role: 'user' },
      token: adminToken,
    });
    check('admin cannot demote themself → 400', selfPatch.status === 400, JSON.stringify(selfPatch.body));

    const badRole = await call('PATCH', `/api/admin/users/${target.id}`, {
      body: { role: 'superuser' },
      token: adminToken,
    });
    check('invalid role → 400', badRole.status === 400);
    const emptyPatch = await call('PATCH', `/api/admin/users/${target.id}`, {
      body: {},
      token: adminToken,
    });
    check('empty patch → 400', emptyPatch.status === 400);
    const missingUser = await call('PATCH', '/api/admin/users/000000000000000000000000', {
      body: { role: 'user' },
      token: adminToken,
    });
    check('unknown user → 404', missingUser.status === 404);
    const invalidId = await call('PATCH', '/api/admin/users/not-an-id', {
      body: { role: 'user' },
      token: adminToken,
    });
    check('malformed user id → 400', invalidId.status === 400);

    console.log('\n=== 6. Station management (CRUD) ===');
    const stationsBody = { code: 'SYL', name: 'Sylhet', city: 'Sylhet' };
    const noAuthCreate = await call('POST', '/api/admin/stations', { body: stationsBody });
    check('POST /admin/stations without token → 401', noAuthCreate.status === 401, String(noAuthCreate.status));
    const userCreate = await call('POST', '/api/admin/stations', { body: stationsBody, token: userToken });
    check('POST /admin/stations as user → 403', userCreate.status === 403, String(userCreate.status));

    const created = await call('POST', '/api/admin/stations', {
      body: { code: 'syl', name: 'Sylhet', city: 'Sylhet' },
      token: adminToken,
    });
    check('create → 201 with normalized code', created.status === 201 && created.body?.station?.code === 'SYL', JSON.stringify(created.body));

    const dupStation = await call('POST', '/api/admin/stations', {
      body: { code: 'SYL', name: 'Dup', city: 'Sylhet' },
      token: adminToken,
    });
    check('duplicate station → 409', dupStation.status === 409, JSON.stringify(dupStation.body));

    const badCode = await call('POST', '/api/admin/stations', {
      body: { code: 'X!', name: 'Bad', city: 'Bad' },
      token: adminToken,
    });
    check('invalid code → 400', badCode.status === 400, JSON.stringify(badCode.body));
    const noName = await call('POST', '/api/admin/stations', {
      body: { code: 'JASH', city: 'Jashore' },
      token: adminToken,
    });
    check('missing name → 400', noName.status === 400, JSON.stringify(noName.body));

    const publicList = await call('GET', '/api/stations');
    check(
      'public list includes the new active station',
      Array.isArray(publicList.body?.stations) && publicList.body.stations.some((s) => s.code === 'SYL'),
    );

    // Admin list (GET /admin/stations): full list incl. inactive, admin-only.
    const noAuthList = await call('GET', '/api/admin/stations');
    check('GET /admin/stations without token → 401', noAuthList.status === 401, String(noAuthList.status));
    const userList = await call('GET', '/api/admin/stations', { token: userToken });
    check('GET /admin/stations as user → 403', userList.status === 403, String(userList.status));
    const adminList = await call('GET', '/api/admin/stations', { token: adminToken });
    const adminListed = adminList.body?.stations?.find((s) => s.code === 'SYL');
    check(
      'GET /admin/stations as admin → 200 with the new station',
      adminList.status === 200 && Boolean(adminListed),
      JSON.stringify(adminList.body),
    );
    check(
      'admin list exposes code/name/city/active and no _id',
      adminListed !== undefined && adminListed.active === true && !('_id' in adminListed),
      JSON.stringify(adminListed),
    );

    // Soft-disable (DATABASE.md §3.2: active = soft-disable instead of delete).
    const stationDeactivated = await call('PATCH', '/api/admin/stations/SYL', {
      body: { active: false },
      token: adminToken,
    });
    check(
      'PATCH {active:false} → deactivates',
      stationDeactivated.status === 200 && stationDeactivated.body?.station?.active === false,
      JSON.stringify(stationDeactivated.body),
    );
    const publicHidden = await call('GET', '/api/stations');
    check(
      'inactive station hidden from public list',
      !publicHidden.body?.stations?.some((s) => s.code === 'SYL'),
    );
    const adminStill = await call('GET', '/api/admin/stations', { token: adminToken });
    check(
      'inactive station still visible to admin',
      Boolean(adminStill.body?.stations?.find((s) => s.code === 'SYL' && s.active === false)),
      JSON.stringify(adminStill.body?.stations?.find((s) => s.code === 'SYL')),
    );
    const badActive = await call('PATCH', '/api/admin/stations/SYL', {
      body: { active: 'nope' },
      token: adminToken,
    });
    check('active must be a boolean → 400', badActive.status === 400, JSON.stringify(badActive.body));
    const stationEmptyPatch = await call('PATCH', '/api/admin/stations/SYL', {
      body: {},
      token: adminToken,
    });
    check('PATCH with nothing to update → 400', stationEmptyPatch.status === 400, JSON.stringify(stationEmptyPatch.body));
    const reactivated = await call('PATCH', '/api/admin/stations/SYL', {
      body: { active: true },
      token: adminToken,
    });
    check(
      'PATCH {active:true} → reactivates',
      reactivated.status === 200 && reactivated.body?.station?.active === true,
      JSON.stringify(reactivated.body),
    );
    const publicBack = await call('GET', '/api/stations');
    check(
      'reactivated station back in public list',
      Boolean(publicBack.body?.stations?.some((s) => s.code === 'SYL')),
    );

    const patched = await call('PATCH', '/api/admin/stations/SYL', {
      body: { code: 'SYL', name: 'Sylhet Junction', city: 'Sylhet' },
      token: adminToken,
    });
    check('update → 200 with new name', patched.status === 200 && patched.body?.station?.name === 'Sylhet Junction', JSON.stringify(patched.body));

    const rename = await call('PATCH', '/api/admin/stations/SYL', {
      body: { code: 'SYL2', name: 'Sylhet Junction', city: 'Sylhet' },
      token: adminToken,
    });
    check('code is immutable → 400', rename.status === 400, JSON.stringify(rename.body));

    const unknownStation = await call('PATCH', '/api/admin/stations/NOPE', {
      body: { name: 'X', city: 'Y' },
      token: adminToken,
    });
    check('patch unknown station → 404', unknownStation.status === 404, String(unknownStation.status));

    const inUse = await call('DELETE', '/api/admin/stations/DHA', { token: adminToken });
    check('station used by a route → 409', inUse.status === 409, JSON.stringify(inUse.body));
    check(
      '409 explains why (message surfaced verbatim by the UI)',
      typeof inUse.body?.error === 'string' && inUse.body.error.includes('cannot be deleted'),
      inUse.body?.error,
    );

    const userDelete = await call('DELETE', '/api/admin/stations/SYL', { token: userToken });
    check('DELETE as user → 403', userDelete.status === 403, String(userDelete.status));

    const deleted = await call('DELETE', '/api/admin/stations/SYL', { token: adminToken });
    check('unused station → deleted', deleted.status === 200 && deleted.body?.ok === true, JSON.stringify(deleted.body));
    const afterDelete = await call('GET', '/api/stations');
    check('deleted station gone from public list', !afterDelete.body?.stations?.some((s) => s.code === 'SYL'));

    const deleteUnknown = await call('DELETE', '/api/admin/stations/NOPE', { token: adminToken });
    check('delete unknown station → 404', deleteUnknown.status === 404, String(deleteUnknown.status));

    console.log('\n=== 7. Train management (CRUD + generated coach layout) ===');
    const trainsBody = {
      number: '1001',
      name: 'Test Express',
      type: 'Intercity',
      days: [1, 2, 3], // ignored server-side (operating days live on routes)
      classes: [{ classCode: 'SHOVAN', coaches: 2, seatsPerCoach: 48 }],
      stops: [], // ignored server-side (stops live on routes)
    };
    const noAuthTrains = await call('POST', '/api/admin/trains', { body: trainsBody });
    check('POST /admin/trains without token → 401', noAuthTrains.status === 401, String(noAuthTrains.status));
    const userTrains = await call('POST', '/api/admin/trains', { body: trainsBody, token: userToken });
    check('POST /admin/trains as user → 403', userTrains.status === 403, String(userTrains.status));
    const userListTrains = await call('GET', '/api/admin/trains', { token: userToken });
    check('GET /admin/trains as user → 403', userListTrains.status === 403, String(userListTrains.status));

    const madeTrain = await call('POST', '/api/admin/trains', { body: trainsBody, token: adminToken });
    check(
      'create → 201 with class rows echoed',
      madeTrain.status === 201 &&
        madeTrain.body?.train?.number === '1001' &&
        madeTrain.body.train.classes?.[0]?.classCode === 'SHOVAN',
      JSON.stringify(madeTrain.body),
    );

    const trainDoc = await collections.trains.findOne({ number: '1001' });
    const trainCoaches = await collections.coaches
      .find({ trainId: trainDoc._id }, { sort: { sortOrder: 1 } })
      .toArray();
    check('2 coaches generated', trainCoaches.length === 2, String(trainCoaches.length));
    check(
      'coach codes sequential per class',
      trainCoaches.map((c) => c.coachCode).join(',') === 'SH1,SH2',
      trainCoaches.map((c) => c.coachCode).join(','),
    );
    const trainSeats = await collections.seats
      .find({ coachId: { $in: trainCoaches.map((c) => c._id) } })
      .toArray();
    check('96 seats generated (2×48)', trainSeats.length === 96, String(trainSeats.length));
    check('seat numbers restart per coach', trainSeats.filter((s) => s.seatNumber === '1').length === 2);

    const dupTrain = await call('POST', '/api/admin/trains', { body: trainsBody, token: adminToken });
    check('duplicate train number → 409', dupTrain.status === 409, JSON.stringify(dupTrain.body));

    const badClass = await call('POST', '/api/admin/trains', {
      body: { number: '1002', name: 'X', classes: [{ classCode: 'FIRST', coaches: 1, seatsPerCoach: 10 }] },
      token: adminToken,
    });
    check('unknown class → 400', badClass.status === 400, JSON.stringify(badClass.body));
    const dupClass = await call('POST', '/api/admin/trains', {
      body: {
        number: '1002',
        name: 'X',
        classes: [
          { classCode: 'SHOVAN', coaches: 1, seatsPerCoach: 10 },
          { classCode: 'SHOVAN', coaches: 1, seatsPerCoach: 10 },
        ],
      },
      token: adminToken,
    });
    check('duplicate class row → 400', dupClass.status === 400, JSON.stringify(dupClass.body));
    const zeroCoaches = await call('POST', '/api/admin/trains', {
      body: { number: '1002', name: 'X', classes: [{ classCode: 'SHOVAN', coaches: 0, seatsPerCoach: 10 }] },
      token: adminToken,
    });
    check('zero coaches → 400', zeroCoaches.status === 400, JSON.stringify(zeroCoaches.body));
    check('invalid creates wrote nothing', !(await exists(collections.trains, { number: '1002' })));

    const trainList = await call('GET', '/api/admin/trains', { token: adminToken });
    check('list → 200', trainList.status === 200, JSON.stringify(trainList.body).slice(0, 200));
    const listed = trainList.body?.trains?.find((t) => t.number === '1001');
    check(
      'created train listed with joined classes',
      listed?.classes?.[0]?.coaches === 2 && listed?.classes?.[0]?.seatsPerCoach === 48,
      JSON.stringify(listed),
    );

    const renamed = await call('PATCH', '/api/admin/trains/1001', {
      body: { name: 'Renamed Express' },
      token: adminToken,
    });
    check('rename → 200', renamed.status === 200 && renamed.body?.train?.name === 'Renamed Express', JSON.stringify(renamed.body));

    const deactivated = await call('PATCH', '/api/admin/trains/1001', {
      body: { active: false },
      token: adminToken,
    });
    check('deactivate → 200', deactivated.status === 200 && deactivated.body?.train?.active === false, JSON.stringify(deactivated.body));

    const renumber = await call('PATCH', '/api/admin/trains/1001', {
      body: { number: '9999', name: 'X' },
      token: adminToken,
    });
    check('number is immutable → 400', renumber.status === 400, JSON.stringify(renumber.body));
    const badType = await call('PATCH', '/api/admin/trains/1001', { body: { type: 'Rocket' }, token: adminToken });
    check('invalid type → 400', badType.status === 400, JSON.stringify(badType.body));

    // The fixture train 701 has a trip → layout edits and delete are refused.
    const layoutOnTrip = await call('PATCH', '/api/admin/trains/701', {
      body: { classes: [{ classCode: 'SNIGDHA', coaches: 1, seatsPerCoach: 20 }] },
      token: adminToken,
    });
    check('layout change with trips → 409', layoutOnTrip.status === 409, JSON.stringify(layoutOnTrip.body));
    const deleteTripTrain = await call('DELETE', '/api/admin/trains/701', { token: adminToken });
    check('delete train with trips → 409', deleteTripTrain.status === 409, JSON.stringify(deleteTripTrain.body));

    // Layout edit without trips regenerates coaches + seats in place.
    const relayout = await call('PATCH', '/api/admin/trains/1001', {
      body: {
        classes: [
          { classCode: 'SHOVAN', coaches: 1, seatsPerCoach: 24 },
          { classCode: 'SNIGDHA', coaches: 2, seatsPerCoach: 20 },
        ],
      },
      token: adminToken,
    });
    check(
      'layout change without trips → 200 with new classes',
      relayout.status === 200 && relayout.body?.train?.classes?.length === 2,
      JSON.stringify(relayout.body),
    );
    const relaidCoaches = await collections.coaches
      .find({ trainId: trainDoc._id }, { sort: { sortOrder: 1 } })
      .toArray();
    check(
      'old coaches replaced',
      relaidCoaches.length === 3 &&
        relaidCoaches.map((c) => c.coachCode).join(',') === 'SH1,SN1,SN2',
      relaidCoaches.map((c) => c.coachCode).join(','),
    );
    const relaidSeats = await collections.seats
      .find({ coachId: { $in: relaidCoaches.map((c) => c._id) } })
      .toArray();
    check('seats regenerated (24 + 2×20)', relaidSeats.length === 64, String(relaidSeats.length));
    const seatIdsBeforeDelete = relaidSeats.map((s) => s._id);

    const gone = await call('DELETE', '/api/admin/trains/1001', { token: adminToken });
    check('delete train without trips → 200', gone.status === 200 && gone.body?.ok === true, JSON.stringify(gone.body));
    check('coaches removed with the train', !(await exists(collections.coaches, { trainId: trainDoc._id })));
    check('seats removed with the train', (await collections.seats.countDocuments({ _id: { $in: seatIdsBeforeDelete } })) === 0);
    const afterTrainDelete = await call('GET', '/api/admin/trains', { token: adminToken });
    check('deleted train gone from list', !afterTrainDelete.body?.trains?.some((t) => t.number === '1001'));

    console.log('\n=== 8. Route management (CRUD) ===');
    const noAuthRoutes = await call('GET', '/api/admin/routes');
    check('GET /admin/routes without token → 401', noAuthRoutes.status === 401, String(noAuthRoutes.status));
    const userRoutes = await call('GET', '/api/admin/routes', { token: userToken });
    check('GET /admin/routes as user → 403', userRoutes.status === 403, String(userRoutes.status));
    const userRoutePatch = await call('PATCH', '/api/admin/routes/DHA-CTG', { body: { name: 'X' }, token: userToken });
    check('PATCH /admin/routes as user → 403', userRoutePatch.status === 403, String(userRoutePatch.status));

    // A third station so a 3-stop validation case is possible.
    const raj = await call('POST', '/api/admin/stations', {
      body: { code: 'RAJ', name: 'Rajshahi', city: 'Rajshahi' },
      token: adminToken,
    });
    check('setup: third station created', raj.status === 201, JSON.stringify(raj.body));

    const twoStops = [
      { stationCode: 'CTG', departureOffsetMin: 0, kmFromOrigin: 0 },
      { stationCode: 'DHA', arrivalOffsetMin: 310, departureOffsetMin: 315, kmFromOrigin: 320 },
    ];
    const madeRoute = await call('POST', '/api/admin/routes', {
      body: {
        code: 'ctg-dha',
        name: 'Chattogram to Dhaka',
        originDepartureTime: '07:15',
        operatingDays: [1, 2, 3, 4, 5],
        stops: twoStops, // no seq / stationName — both server-derived
      },
      token: adminToken,
    });
    check(
      'create → 201 with normalized code and server-resolved station names',
      madeRoute.status === 201 &&
        madeRoute.body?.route?.code === 'CTG-DHA' &&
        madeRoute.body.route.stops?.[0]?.stationName === 'Chattogram' &&
        madeRoute.body.route.stops?.[1]?.stationName === 'Dhaka',
      JSON.stringify(madeRoute.body),
    );
    check('new route starts with 0 trips', madeRoute.body?.route?.trips === 0);

    const dupRoute = await call('POST', '/api/admin/routes', {
      body: {
        code: 'DHA-CTG',
        name: 'Dup',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: twoStops,
      },
      token: adminToken,
    });
    check('duplicate route code → 409', dupRoute.status === 409, JSON.stringify(dupRoute.body));

    const unknownStopStation = await call('POST', '/api/admin/routes', {
      body: {
        code: 'BAD-RT',
        name: 'Bad',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: [
          { stationCode: 'DHA', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'XXX', arrivalOffsetMin: 60, departureOffsetMin: 60, kmFromOrigin: 50 },
        ],
      },
      token: adminToken,
    });
    check('unknown station in stops → 400', unknownStopStation.status === 400, JSON.stringify(unknownStopStation.body));

    const oneStop = await call('POST', '/api/admin/routes', {
      body: {
        code: 'BAD-RT',
        name: 'Bad',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: [{ stationCode: 'DHA', departureOffsetMin: 0, kmFromOrigin: 0 }],
      },
      token: adminToken,
    });
    check('single stop → 400', oneStop.status === 400, JSON.stringify(oneStop.body));

    const offOrigin = await call('POST', '/api/admin/routes', {
      body: {
        code: 'BAD-RT',
        name: 'Bad',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: [
          { stationCode: 'DHA', departureOffsetMin: 5, kmFromOrigin: 0 },
          { stationCode: 'CTG', arrivalOffsetMin: 60, departureOffsetMin: 60, kmFromOrigin: 100 },
        ],
      },
      token: adminToken,
    });
    check('first stop must depart at offset 0 → 400', offOrigin.status === 400, JSON.stringify(offOrigin.body));

    const timeTravel = await call('POST', '/api/admin/routes', {
      body: {
        code: 'DHA-RAJ-CTG',
        name: 'Backwards',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: [
          { stationCode: 'DHA', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'RAJ', arrivalOffsetMin: 180, departureOffsetMin: 180, kmFromOrigin: 230 },
          { stationCode: 'CTG', arrivalOffsetMin: 150, departureOffsetMin: 150, kmFromOrigin: 500 },
        ],
      },
      token: adminToken,
    });
    check('arrival before previous departure → 400', timeTravel.status === 400, JSON.stringify(timeTravel.body));

    const repeated = await call('POST', '/api/admin/routes', {
      body: {
        code: 'TEST-DUP',
        name: 'Loop',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: [
          { stationCode: 'DHA', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'DHA', arrivalOffsetMin: 60, departureOffsetMin: 60, kmFromOrigin: 0 },
        ],
      },
      token: adminToken,
    });
    check('repeated station in stops → 400', repeated.status === 400, JSON.stringify(repeated.body));

    const badTime = await call('POST', '/api/admin/routes', {
      body: {
        code: 'BAD-TM',
        name: 'Bad time',
        originDepartureTime: '25:99',
        operatingDays: [1],
        stops: twoStops,
      },
      token: adminToken,
    });
    check('invalid origin time → 400', badTime.status === 400, JSON.stringify(badTime.body));
    const noDays = await call('POST', '/api/admin/routes', {
      body: {
        code: 'BAD-DY',
        name: 'No days',
        originDepartureTime: '06:30',
        operatingDays: [],
        stops: twoStops,
      },
      token: adminToken,
    });
    check('no operating days → 400', noDays.status === 400, JSON.stringify(noDays.body));
    const badRouteCode = await call('POST', '/api/admin/routes', {
      body: {
        code: 'DHA--CTG',
        name: 'Bad code',
        originDepartureTime: '06:30',
        operatingDays: [1],
        stops: twoStops,
      },
      token: adminToken,
    });
    check('malformed route code → 400', badRouteCode.status === 400, JSON.stringify(badRouteCode.body));
    check('invalid creates wrote no routes', !(await exists(collections.routes, { code: { $in: ['BAD-RT', 'DHA-RAJ-CTG', 'TEST-DUP', 'BAD-TM', 'BAD-DY', 'DHA--CTG'] } })));

    const routeList = await call('GET', '/api/admin/routes', { token: adminToken });
    check('list → 200', routeList.status === 200, JSON.stringify(routeList.body).slice(0, 200));
    const fixtureListed = routeList.body?.routes?.find((r) => r.code === 'DHA-CTG');
    check('fixture route listed with its trip count', fixtureListed?.trips === 1, JSON.stringify(fixtureListed));
    const newListed = routeList.body?.routes?.find((r) => r.code === 'CTG-DHA');
    check('new route listed with 2 stops', newListed?.stops?.length === 2 && newListed?.trips === 0, JSON.stringify(newListed));

    const renamedRoute = await call('PATCH', '/api/admin/routes/CTG-DHA', {
      body: { name: 'Coastal Link' },
      token: adminToken,
    });
    check('rename → 200', renamedRoute.status === 200 && renamedRoute.body?.route?.name === 'Coastal Link', JSON.stringify(renamedRoute.body));
    const renumberedRoute = await call('PATCH', '/api/admin/routes/CTG-DHA', {
      body: { code: 'NEW-CODE', name: 'X' },
      token: adminToken,
    });
    check('route code is immutable → 400', renumberedRoute.status === 400, JSON.stringify(renumberedRoute.body));
    const badTimePatch = await call('PATCH', '/api/admin/routes/CTG-DHA', {
      body: { originDepartureTime: '99:99' },
      token: adminToken,
    });
    check('invalid origin time on patch → 400', badTimePatch.status === 400, JSON.stringify(badTimePatch.body));

    // The fixture route DHA-CTG has a trip: name/time/active stay editable,
    // stops and operating days are locked.
    const renameTripped = await call('PATCH', '/api/admin/routes/DHA-CTG', {
      body: { name: 'Dhaka–Chattogram Expressway' },
      token: adminToken,
    });
    check('rename of route with trips → 200', renameTripped.status === 200, JSON.stringify(renameTripped.body));
    const sameDays = await call('PATCH', '/api/admin/routes/DHA-CTG', {
      body: { operatingDays: [0, 1, 2, 3, 4, 5, 6] },
      token: adminToken,
    });
    check('identical operating days (no-op) → 200', sameDays.status === 200, JSON.stringify(sameDays.body));
    const newDays = await call('PATCH', '/api/admin/routes/DHA-CTG', {
      body: { operatingDays: [1, 2, 3] },
      token: adminToken,
    });
    check('changed operating days with trips → 409', newDays.status === 409, JSON.stringify(newDays.body));
    const newStops = await call('PATCH', '/api/admin/routes/DHA-CTG', {
      body: {
        stops: [
          { stationCode: 'DHA', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'CTG', arrivalOffsetMin: 300, departureOffsetMin: 300, kmFromOrigin: 330 },
        ],
      },
      token: adminToken,
    });
    check('changed stops with trips → 409', newStops.status === 409, JSON.stringify(newStops.body));
    const invalidDaysOnTripped = await call('PATCH', '/api/admin/routes/DHA-CTG', {
      body: { operatingDays: [9] },
      token: adminToken,
    });
    check('malformed days still 400 before the trip lock', invalidDaysOnTripped.status === 400, JSON.stringify(invalidDaysOnTripped.body));
    const unknownRoute = await call('PATCH', '/api/admin/routes/NOPE-RT', {
      body: { name: 'X' },
      token: adminToken,
    });
    check('patch unknown route → 404', unknownRoute.status === 404, String(unknownRoute.status));
    const emptyRoutePatch = await call('PATCH', '/api/admin/routes/CTG-DHA', { body: {}, token: adminToken });
    check('empty patch → 400', emptyRoutePatch.status === 400, JSON.stringify(emptyRoutePatch.body));

    const deleteTrippedRoute = await call('DELETE', '/api/admin/routes/DHA-CTG', { token: adminToken });
    check('delete route with trips → 409', deleteTrippedRoute.status === 409, JSON.stringify(deleteTrippedRoute.body));
    const deleteFreshRoute = await call('DELETE', '/api/admin/routes/CTG-DHA', { token: adminToken });
    check('delete route without trips → 200', deleteFreshRoute.status === 200 && deleteFreshRoute.body?.ok === true, JSON.stringify(deleteFreshRoute.body));
    const afterRouteDelete = await call('GET', '/api/admin/routes', { token: adminToken });
    check('deleted route gone from list', !afterRouteDelete.body?.routes?.some((r) => r.code === 'CTG-DHA'));
    const deleteUnknownRoute = await call('DELETE', '/api/admin/routes/NOPE-RT', { token: adminToken });
    check('delete unknown route → 404', deleteUnknownRoute.status === 404, String(deleteUnknownRoute.status));

    console.log('\n=== 9. Schedule management (trips) ===');
    const noAuthTrips = await call('GET', '/api/admin/trips');
    check('GET /admin/trips without token → 401', noAuthTrips.status === 401, String(noAuthTrips.status));
    const userTrips = await call('GET', '/api/admin/trips', { token: userToken });
    check('GET /admin/trips as user → 403', userTrips.status === 403, String(userTrips.status));
    const userTripCreate = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '701', serviceDate: '2099-01-06' },
      token: userToken,
    });
    check('POST /admin/trips as user → 403', userTripCreate.status === 403, String(userTripCreate.status));

    const schedList = await call('GET', '/api/admin/trips', { token: adminToken });
    check('list → 200', schedList.status === 200, JSON.stringify(schedList.body).slice(0, 200));
    const fixtureTrip = schedList.body?.trips?.find((t) => t.serviceDate === '2099-01-05');
    check(
      'fixture trip joined with route + train',
      fixtureTrip?.routeCode === 'DHA-CTG' && fixtureTrip?.trainNumber === '701',
      JSON.stringify(fixtureTrip),
    );
    check('fixture trip has 2 snapshot stops', fixtureTrip?.stops?.length === 2, String(fixtureTrip?.stops?.length));
    check('fixture trip joined its booking count (3)', fixtureTrip?.bookings === 3, String(fixtureTrip?.bookings));

    const filterOne = await call('GET', '/api/admin/trips?date=2099-01-05', { token: adminToken });
    check('date filter narrows to 1', filterOne.body?.trips?.length === 1, String(filterOne.body?.trips?.length));
    const filterEmpty = await call('GET', '/api/admin/trips?date=2099-01-06', { token: adminToken });
    check('date with no trips → empty list', filterEmpty.status === 200 && filterEmpty.body?.trips?.length === 0, JSON.stringify(filterEmpty.body));
    const badStatusFilter = await call('GET', '/api/admin/trips?status=BOGUS', { token: adminToken });
    check('unknown status filter → 400', badStatusFilter.status === 400, JSON.stringify(badStatusFilter.body));
    const badTrainFilter = await call('GET', '/api/admin/trips?train=9999', { token: adminToken });
    check('unknown train filter → 404', badTrainFilter.status === 404, JSON.stringify(badTrainFilter.body));
    const badDateFilter = await call('GET', '/api/admin/trips?date=yesterday', { token: adminToken });
    check('malformed date filter → 400', badDateFilter.status === 400, JSON.stringify(badDateFilter.body));

    // Two trains for the scenarios below: 3001 (gets cancelled with a live
    // hold), 2001 (deactivated → cannot be scheduled).
    const train3001 = await call('POST', '/api/admin/trains', {
      body: { number: '3001', name: 'Hold Carrier', classes: [{ classCode: 'SHOVAN', coaches: 1, seatsPerCoach: 10 }] },
      token: adminToken,
    });
    check('setup: train 3001 created', train3001.status === 201, JSON.stringify(train3001.body));
    const train2001 = await call('POST', '/api/admin/trains', {
      body: { number: '2001', name: 'Retired Runner', classes: [{ classCode: 'SHOVAN', coaches: 1, seatsPerCoach: 10 }] },
      token: adminToken,
    });
    check('setup: train 2001 created', train2001.status === 201, JSON.stringify(train2001.body));
    const parkTrain2001 = await call('PATCH', '/api/admin/trains/2001', { body: { active: false }, token: adminToken });
    check('setup: train 2001 deactivated', parkTrain2001.status === 200, JSON.stringify(parkTrain2001.body));

    const madeTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '701', serviceDate: '2099-01-06' },
      token: adminToken,
    });
    check('create → 201 SCHEDULED', madeTrip.status === 201 && madeTrip.body?.trip?.status === 'SCHEDULED', JSON.stringify(madeTrip.body));
    check(
      'origin instant = Dhaka wall-clock (06:30 +06:00 → 00:30Z)',
      madeTrip.body?.trip?.originDepartureAt === '2099-01-06T00:30:00.000Z',
      String(madeTrip.body?.trip?.originDepartureAt),
    );
    check(
      'stop times = origin + route offsets (300 min → 05:30Z)',
      madeTrip.body?.trip?.stops?.[1]?.arrivalAt === '2099-01-06T05:30:00.000Z',
      String(madeTrip.body?.trip?.stops?.[1]?.arrivalAt),
    );
    check('origin stop has no arrival', madeTrip.body?.trip?.stops?.[0]?.arrivalAt === null);
    const tripAId = madeTrip.body?.trip?.id;

    const dupTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '701', serviceDate: '2099-01-06' },
      token: adminToken,
    });
    check('same route+date+train → 409', dupTrip.status === 409, JSON.stringify(dupTrip.body));

    const clashRouteSetup = await call('POST', '/api/admin/routes', {
      body: {
        code: 'CTG-RAJ',
        name: 'Coastal to Rajshahi',
        originDepartureTime: '08:00',
        operatingDays: [0, 1, 2, 3, 4, 5, 6],
        stops: [
          { stationCode: 'CTG', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'RAJ', arrivalOffsetMin: 120, departureOffsetMin: 120, kmFromOrigin: 140 },
        ],
      },
      token: adminToken,
    });
    check('setup: second route created', clashRouteSetup.status === 201, JSON.stringify(clashRouteSetup.body));
    const clashTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'CTG-RAJ', trainNumber: '701', serviceDate: '2099-01-06' },
      token: adminToken,
    });
    check('same train+date on another route → 409', clashTrip.status === 409, JSON.stringify(clashTrip.body));

    const opWeekday = new Date('2099-01-07T00:00:00Z').getUTCDay();
    const opRoute = await call('POST', '/api/admin/routes', {
      body: {
        code: 'RAJ-DHA',
        name: 'Rajshahi to Dhaka (limited)',
        originDepartureTime: '05:00',
        operatingDays: [(opWeekday + 1) % 7], // deliberately excludes 2099-01-07
        stops: [
          { stationCode: 'RAJ', departureOffsetMin: 0, kmFromOrigin: 0 },
          { stationCode: 'DHA', arrivalOffsetMin: 150, departureOffsetMin: 160, kmFromOrigin: 240 },
        ],
      },
      token: adminToken,
    });
    check('setup: limited-days route created', opRoute.status === 201, JSON.stringify(opRoute.body));
    const noOpTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'RAJ-DHA', trainNumber: '701', serviceDate: '2099-01-07' },
      token: adminToken,
    });
    check('non-operating day → 400', noOpTrip.status === 400, JSON.stringify(noOpTrip.body));

    const pastTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '701', serviceDate: '2020-01-01' },
      token: adminToken,
    });
    check('past service date → 400', pastTrip.status === 400, JSON.stringify(pastTrip.body));
    const unknownRouteTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'NOPE-RT', trainNumber: '701', serviceDate: '2099-01-08' },
      token: adminToken,
    });
    check('unknown route → 404', unknownRouteTrip.status === 404, JSON.stringify(unknownRouteTrip.body));
    const unknownTrainTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '9999', serviceDate: '2099-01-08' },
      token: adminToken,
    });
    check('unknown train → 404', unknownTrainTrip.status === 404, JSON.stringify(unknownTrainTrip.body));
    const deactivatedTrainTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '2001', serviceDate: '2099-01-08' },
      token: adminToken,
    });
    check('deactivated train → 400', deactivatedTrainTrip.status === 400, JSON.stringify(deactivatedTrainTrip.body));

    const deactivateRoute = await call('PATCH', '/api/admin/routes/DHA-CTG', { body: { active: false }, token: adminToken });
    check('setup: route deactivated', deactivateRoute.status === 200, JSON.stringify(deactivateRoute.body));
    const deactivatedRouteTrip = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '701', serviceDate: '2099-01-08' },
      token: adminToken,
    });
    check('deactivated route → 400', deactivatedRouteTrip.status === 400, JSON.stringify(deactivatedRouteTrip.body));
    const reactivateRoute = await call('PATCH', '/api/admin/routes/DHA-CTG', { body: { active: true }, token: adminToken });
    check('setup: route reactivated', reactivateRoute.status === 200, JSON.stringify(reactivateRoute.body));

    const delay15 = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: { delayMinutes: 15 }, token: adminToken });
    check('set delay → 200', delay15.status === 200 && delay15.body?.trip?.delayMinutes === 15, JSON.stringify(delay15.body));
    const delayNeg = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: { delayMinutes: -5 }, token: adminToken });
    check('negative delay → 400', delayNeg.status === 400, JSON.stringify(delayNeg.body));
    const delayHuge = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: { delayMinutes: 99999 }, token: adminToken });
    check('delay beyond 24h → 400', delayHuge.status === 400, JSON.stringify(delayHuge.body));
    const delayBadId = await call('PATCH', '/api/admin/trips/not-an-id', { body: { delayMinutes: 5 }, token: adminToken });
    check('malformed trip id → 400', delayBadId.status === 400, JSON.stringify(delayBadId.body));
    const delayUnknownId = await call('PATCH', '/api/admin/trips/000000000000000000000000', { body: { delayMinutes: 5 }, token: adminToken });
    check('unknown trip id → 404', delayUnknownId.status === 404, JSON.stringify(delayUnknownId.body));
    const delayEmpty = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: {}, token: adminToken });
    check('patch without delayMinutes → 400', delayEmpty.status === 400, JSON.stringify(delayEmpty.body));

    // Cancel scenario: trip C carries a live seat hold that must be released.
    const tripC = await call('POST', '/api/admin/trips', {
      body: { routeCode: 'DHA-CTG', trainNumber: '3001', serviceDate: '2099-01-09' },
      token: adminToken,
    });
    check('setup: trip C created', tripC.status === 201, JSON.stringify(tripC.body));
    const train3001Doc = await collections.trains.findOne({ number: '3001' });
    const coach3001 = await collections.coaches.findOne({ trainId: train3001Doc._id });
    const seat3001 = await collections.seats.findOne(
      { coachId: coach3001._id },
      { sort: { sortOrder: 1 } },
    );
    const standInBooking = await collections.bookings.findOne({ pnr: 'PNRBK001' });
    const seededHold = await insertDoc(collections.seatReservations, {
      // The API hands back the trip id as a string; the driver needs the
      // real ObjectId the row is stored under (Mongoose used to cast it).
      tripId: new ObjectId(tripC.body.trip.id),
      seatId: seat3001._id,
      coachId: coach3001._id,
      coachCode: coach3001.coachCode,
      seatNumber: seat3001.seatNumber,
      bookingId: standInBooking._id,
      passengerIndex: 0,
      segments: [0],
      boardSeq: 0,
      alightSeq: 1,
      boardStationCode: 'DHA',
      alightStationCode: 'CTG',
      status: 'HELD',
      active: true,
      expiresAt: new Date(Date.now() + 600_000),
    });

    const cancelled = await call('POST', `/api/admin/trips/${tripC.body.trip.id}/cancel`, {
      body: { reason: 'Engineering work' },
      token: adminToken,
    });
    check(
      'cancel → 200 CANCELLED with reason',
      cancelled.status === 200 &&
        cancelled.body?.trip?.status === 'CANCELLED' &&
        cancelled.body?.trip?.cancelledReason === 'Engineering work',
      JSON.stringify(cancelled.body),
    );
    check('cancel released the live hold', cancelled.body?.released === 1, String(cancelled.body?.released));
    const holdAfter = await collections.seatReservations.findOne({ _id: seededHold._id });
    check('reservation row flipped to RELEASED', holdAfter?.status === 'RELEASED' && holdAfter?.active === false, `${holdAfter?.status}/${holdAfter?.active}`);

    const cancelAgain = await call('POST', `/api/admin/trips/${tripC.body.trip.id}/cancel`, { body: {}, token: adminToken });
    check('second cancel → 409', cancelAgain.status === 409, JSON.stringify(cancelAgain.body));
    const delayAfterCancel = await call('PATCH', `/api/admin/trips/${tripC.body.trip.id}`, { body: { delayMinutes: 5 }, token: adminToken });
    check('delay a cancelled trip → 400', delayAfterCancel.status === 400, JSON.stringify(delayAfterCancel.body));
    const cancelledList = await call('GET', '/api/admin/trips?status=CANCELLED', { token: adminToken });
    check('status filter finds the cancelled trip', cancelledList.body?.trips?.some((t) => t.id === tripC.body.trip.id), JSON.stringify(cancelledList.body).slice(0, 200));
    const cancelBadId = await call('POST', '/api/admin/trips/not-an-id/cancel', { body: {}, token: adminToken });
    check('cancel malformed id → 400', cancelBadId.status === 400, JSON.stringify(cancelBadId.body));
    const cancelUnknownId = await call('POST', '/api/admin/trips/000000000000000000000000/cancel', { body: {}, token: adminToken });
    check('cancel unknown id → 404', cancelUnknownId.status === 404, JSON.stringify(cancelUnknownId.body));

    // Authorization for the routes the matrix above did not cover, then
    // the delete guards (CRUD completeness).
    const patchNoAuth = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: { delayMinutes: 5 } });
    check('PATCH /admin/trips without token → 401', patchNoAuth.status === 401, String(patchNoAuth.status));
    const patchAsUser = await call('PATCH', `/api/admin/trips/${tripAId}`, { body: { delayMinutes: 5 }, token: userToken });
    check('PATCH /admin/trips as user → 403', patchAsUser.status === 403, String(patchAsUser.status));
    const cancelNoAuth = await call('POST', `/api/admin/trips/${tripAId}/cancel`, { body: {} });
    check('POST cancel without token → 401', cancelNoAuth.status === 401, String(cancelNoAuth.status));
    const cancelAsUser = await call('POST', `/api/admin/trips/${tripAId}/cancel`, { body: {}, token: userToken });
    check('POST cancel as user → 403', cancelAsUser.status === 403, String(cancelAsUser.status));
    const deleteNoAuth = await call('DELETE', `/api/admin/trips/${tripAId}`);
    check('DELETE /admin/trips without token → 401', deleteNoAuth.status === 401, String(deleteNoAuth.status));
    const deleteAsUser = await call('DELETE', `/api/admin/trips/${tripAId}`, { token: userToken });
    check('DELETE /admin/trips as user → 403', deleteAsUser.status === 403, String(deleteAsUser.status));

    const unknownFieldPatch = await call('PATCH', `/api/admin/trips/${tripC.body.trip.id}`, { body: { status: 'COMPLETED' }, token: adminToken });
    check('PATCH unknown field → 400', unknownFieldPatch.status === 400, JSON.stringify(unknownFieldPatch.body));

    const deleteTripped = await call('DELETE', `/api/admin/trips/${fixtureTrip.id}`, { token: adminToken });
    check('delete trip with bookings → 409', deleteTripped.status === 409, JSON.stringify(deleteTripped.body));
    const deleteFresh = await call('DELETE', `/api/admin/trips/${tripAId}`, { token: adminToken });
    check('delete unbooked trip → 200', deleteFresh.status === 200 && deleteFresh.body?.ok === true, JSON.stringify(deleteFresh.body));
    const deleteAgain = await call('DELETE', `/api/admin/trips/${tripAId}`, { token: adminToken });
    check('delete unknown trip → 404', deleteAgain.status === 404, String(deleteAgain.status));
    const afterTripDelete = await call('GET', '/api/admin/trips?date=2099-01-06', { token: adminToken });
    check('deleted trip gone from list', afterTripDelete.status === 200 && afterTripDelete.body?.trips?.length === 0, JSON.stringify(afterTripDelete.body));
  } finally {
    server.kill('SIGTERM');
    await disconnectTestDatabase();
    await mongod.stop();
  }

  console.log('========================================');
  console.log(`  ${passed} passed, ${failed} failed`);
  console.log('========================================');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
