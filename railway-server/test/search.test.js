/**
 * Search API test — boots the real server against an in-memory MongoDB,
 * seeds stations/routes/trips through the driver collections, then exercises
 * the public search endpoint over HTTP:
 *
 *   1. Required indexes exist (trip date+station search, unique business keys)
 *   2. Valid search: identity echo, times, duration, distance, fare, classes
 *   3. Route order: source must precede destination
 *   4. Eligibility: SCHEDULED only, active train/route only, not departed
 *   5. Case-insensitive station codes
 *   6. Empty results (no route / no trip that date) → 200 + []
 *   7. Validation failures → 400 {error}
 *
 * Run: node test/search.test.js   (or: npm test from railway-server/)
 */
import './helpers/env.js';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { connectTestDatabase, disconnectTestDatabase, collections } from './helpers/db.js';
import { insertDocs } from '../src/utils/documents.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4311;
const BASE = `http://127.0.0.1:${PORT}`;

const DAY_MS = 86_400_000;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/** Dhaka calendar date for an instant (mirrors the service's TZ rule). */
const dhakaDate = (ms) => new Date(ms + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
/** "2026-12-10" + "06:30" Dhaka wall clock → UTC instant. */
const atDhaka = (dateStr, hhmm) => new Date(`${dateStr}T${hhmm}:00+06:00`);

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

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

// --- fixtures ---------------------------------------------------------------

const STOPS_DHK_CTG = [
  { seq: 0, stationCode: 'DHK', stationName: 'Dhaka', arrivalOffsetMin: null, departureOffsetMin: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'TNG', stationName: 'Tongi', arrivalOffsetMin: 22, departureOffsetMin: 24, kmFromOrigin: 22 },
  { seq: 2, stationCode: 'AKH', stationName: 'Akhaura', arrivalOffsetMin: 255, departureOffsetMin: 260, kmFromOrigin: 190 },
  { seq: 3, stationCode: 'CTG', stationName: 'Chattogram', arrivalOffsetMin: 370, departureOffsetMin: 370, kmFromOrigin: 320 },
];

const STOPS_CTG_DHK = [
  { seq: 0, stationCode: 'CTG', stationName: 'Chattogram', arrivalOffsetMin: null, departureOffsetMin: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'AKH', stationName: 'Akhaura', arrivalOffsetMin: 110, departureOffsetMin: 115, kmFromOrigin: 130 },
  { seq: 2, stationCode: 'TNG', stationName: 'Tongi', arrivalOffsetMin: 340, departureOffsetMin: 345, kmFromOrigin: 298 },
  { seq: 3, stationCode: 'DHK', stationName: 'Dhaka', arrivalOffsetMin: 365, departureOffsetMin: 365, kmFromOrigin: 320 },
];

const STOPS_DHK_AKH = [
  { seq: 0, stationCode: 'DHK', stationName: 'Dhaka', arrivalOffsetMin: null, departureOffsetMin: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'AKH', stationName: 'Akhaura', arrivalOffsetMin: 240, departureOffsetMin: 240, kmFromOrigin: 190 },
];

const STOPS_DHK_CTG_NONSTOP = [
  { seq: 0, stationCode: 'DHK', stationName: 'Dhaka', arrivalOffsetMin: null, departureOffsetMin: 0, kmFromOrigin: 0 },
  { seq: 1, stationCode: 'CTG', stationName: 'Chattogram', arrivalOffsetMin: 285, departureOffsetMin: 285, kmFromOrigin: 320 },
];

/** Turn route stop offsets into a trip's absolute stop snapshot. */
function snapshot(stops, origin) {
  return stops.map((s) => ({
    seq: s.seq,
    stationCode: s.stationCode,
    stationName: s.stationName,
    arrivalAt: s.arrivalOffsetMin == null ? null : new Date(origin.getTime() + s.arrivalOffsetMin * 60_000),
    departureAt: new Date(origin.getTime() + s.departureOffsetMin * 60_000),
    kmFromOrigin: s.kmFromOrigin,
  }));
}

async function seed({ today, tomorrow, afterTomorrow }) {
  await insertDocs(collections.stations, [
    { code: 'DHK', name: 'Dhaka', city: 'Dhaka', active: true },
    { code: 'TNG', name: 'Tongi', city: 'Dhaka', active: true },
    { code: 'AKH', name: 'Akhaura', city: 'Brahmanbaria', active: true },
    { code: 'CTG', name: 'Chattogram', city: 'Chattogram', active: true },
    { code: 'RJH', name: 'Rajshahi', city: 'Rajshahi', active: true },
    { code: 'ZZZ', name: 'Ghost Town', city: 'Ghost', active: false },
  ]);

  const [trainA, trainB, trainC] = await insertDocs(collections.trains, [
    { number: '1002', name: 'Meghna Runner', type: 'Express', active: true },
    { number: '1004', name: 'Coastal Arrow', type: 'Intercity', active: false },
    { number: '1006', name: 'Capital Express', type: 'Express', active: true },
  ]);

  await insertDocs(collections.coaches, [
    { trainId: trainA._id, coachCode: 'A', classCode: 'SHOVAN', seatCount: 72, sortOrder: 1 },
    { trainId: trainA._id, coachCode: 'B', classCode: 'SNIGDHA', seatCount: 40, sortOrder: 2 },
    { trainId: trainA._id, coachCode: 'C', classCode: 'AC_SITTING', seatCount: 24, sortOrder: 3 },
    { trainId: trainC._id, coachCode: 'A', classCode: 'SHOVAN', seatCount: 48, sortOrder: 1 },
  ]);

  const [routeA, routeB, routeD, routeE] = await insertDocs(collections.routes, [
    { code: 'DHK-CTG', name: 'Dhaka – Chattogram Corridor', originDepartureTime: '06:30', operatingDays: [0, 1, 2, 3, 4, 5, 6], stops: STOPS_DHK_CTG, active: true },
    { code: 'CTG-DHK', name: 'Chattogram – Dhaka Corridor', originDepartureTime: '07:00', operatingDays: [0, 1, 2, 3, 4, 5, 6], stops: STOPS_CTG_DHK, active: true },
    { code: 'DHK-AKH', name: 'Dhaka – Akhaura Direct', originDepartureTime: '08:00', operatingDays: [0, 1, 2, 3, 4, 5, 6], stops: STOPS_DHK_AKH, active: false },
    { code: 'DHK-CTGX', name: 'Dhaka – Chattogram Nonstop', originDepartureTime: '22:00', operatingDays: [0, 1, 2, 3, 4, 5, 6], stops: STOPS_DHK_CTG_NONSTOP, active: true },
  ]);

  const now = Date.now();
  await insertDocs(collections.trips, [
    // T1 — tomorrow's flagship: DHK→CTG on train 1002 (departs 06:30 Dhaka).
    { routeId: routeA._id, trainId: trainA._id, serviceDate: tomorrow,
      originDepartureAt: atDhaka(tomorrow, '06:30'), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_CTG, atDhaka(tomorrow, '06:30')) },
    // T2 — return corridor on +2 days (tomorrow's reverse search must rely on stop order alone).
    { routeId: routeB._id, trainId: trainA._id, serviceDate: afterTomorrow,
      originDepartureAt: atDhaka(afterTomorrow, '07:00'), status: 'SCHEDULED',
      stops: snapshot(STOPS_CTG_DHK, atDhaka(afterTomorrow, '07:00')) },
    // T3 — cancelled run on +2 days → must never surface.
    { routeId: routeA._id, trainId: trainA._id, serviceDate: afterTomorrow,
      originDepartureAt: atDhaka(afterTomorrow, '06:30'), status: 'CANCELLED', cancelledReason: 'fixture',
      stops: snapshot(STOPS_DHK_CTG, atDhaka(afterTomorrow, '06:30')) },
    // T4 — today, already departed an hour ago → excluded from today's search.
    { routeId: routeA._id, trainId: trainA._id, serviceDate: today,
      originDepartureAt: new Date(now - 3_600_000), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_CTG, new Date(now - 3_600_000)) },
    // T5 — today, departs in 90 minutes → the only today result.
    { routeId: routeA._id, trainId: trainC._id, serviceDate: today,
      originDepartureAt: new Date(now + 90 * 60_000), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_CTG, new Date(now + 90 * 60_000)) },
    // T6 — tomorrow on an INACTIVE train → filtered out.
    { routeId: routeA._id, trainId: trainB._id, serviceDate: tomorrow,
      originDepartureAt: atDhaka(tomorrow, '06:30'), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_CTG, atDhaka(tomorrow, '06:30')) },
    // T7 — tomorrow on an INACTIVE route → filtered out.
    { routeId: routeD._id, trainId: trainA._id, serviceDate: tomorrow,
      originDepartureAt: atDhaka(tomorrow, '08:00'), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_AKH, atDhaka(tomorrow, '08:00')) },
    // T8 — tomorrow's nonstop evening run (arrives past Dhaka midnight → next day).
    { routeId: routeE._id, trainId: trainC._id, serviceDate: tomorrow,
      originDepartureAt: atDhaka(tomorrow, '22:00'), status: 'SCHEDULED',
      stops: snapshot(STOPS_DHK_CTG_NONSTOP, atDhaka(tomorrow, '22:00')) },
  ]);
}

async function main() {
  const now = Date.now();
  const today = dhakaDate(now);
  const tomorrow = dhakaDate(now + DAY_MS);
  const afterTomorrow = dhakaDate(now + 2 * DAY_MS);
  const noTripDate = dhakaDate(now + 5 * DAY_MS);
  const pastDate = dhakaDate(now - DAY_MS);
  const tooLateDate = dhakaDate(now + 31 * DAY_MS);
  const boundaryDate = dhakaDate(now + 30 * DAY_MS);

  console.log('\n=== Booting server against in-memory MongoDB ===');
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  // Opens the app's own connection (the same one `collections.*` reads
  // through) and applies every index — the ones section 1 asserts on.
  await connectTestDatabase(uri);

  await seed({ today, tomorrow, afterTomorrow });

  console.log('\n=== 1. Indexes ===');
  const tripIndexes = await collections.trips.indexes();
  check(
    'trips: {serviceDate, stops.stationCode} search index exists',
    tripIndexes.some((ix) => ix.key.serviceDate === 1 && ix.key['stops.stationCode'] === 1),
    JSON.stringify(tripIndexes.map((ix) => ix.name)),
  );
  check(
    'trips: unique {routeId, serviceDate, trainId} index exists',
    tripIndexes.some(
      (ix) => ix.key.routeId === 1 && ix.key.serviceDate === 1 && ix.key.trainId === 1 && ix.unique === true,
    ),
  );
  const stationIndexes = await collections.stations.indexes();
  check(
    'stations: unique code index exists',
    stationIndexes.some((ix) => ix.key.code === 1 && ix.unique === true),
  );
  const trainIndexes = await collections.trains.indexes();
  check(
    'trains: unique number index exists',
    trainIndexes.some((ix) => ix.key.number === 1 && ix.unique === true),
  );

  const logs = [];
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, MONGODB_URI: uri, PORT: String(PORT), CORS_ORIGIN: 'http://localhost:3000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => {
    String(d).split('\n').filter(Boolean).forEach((l) => logs.push(l));
    process.stdout.write(`  [server] ${d}`);
  });
  server.stderr.on('data', (d) => {
    String(d).split('\n').filter(Boolean).forEach((l) => logs.push(l));
    process.stdout.write(`  [server:err] ${d}`);
  });

  try {
    const up = await waitForServer();
    check('server starts and accepts connections', up);
    if (!up) throw new Error('server never came up');

    console.log('\n=== 2. Valid search: DHK → CTG tomorrow ===');
    const ok = await get(`/api/search?from=DHK&to=CTG&date=${tomorrow}`);
    check('200 OK', ok.status === 200, `status=${ok.status}`);
    check('echoes from station', ok.body?.from?.code === 'DHK' && ok.body?.from?.name === 'Dhaka', JSON.stringify(ok.body?.from));
    check('echoes to station', ok.body?.to?.code === 'CTG' && ok.body?.to?.name === 'Chattogram', JSON.stringify(ok.body?.to));
    check('echoes date', ok.body?.date === tomorrow);
    check('exactly 2 eligible trips', ok.body?.results?.length === 2,
      JSON.stringify(ok.body?.results?.map((r) => r.trainNumber)));
    const [first, second] = ok.body?.results ?? [];
    check('sorted by departure (06:30 before 22:00)', first?.trainNumber === '1002' && second?.trainNumber === '1006');
    check('train identity + route', first?.name === 'Meghna Runner' && first?.type === 'Express' && first?.routeCode === 'DHK-CTG');
    check('tripId exposed for booking flow', typeof first?.tripId === 'string' && first.tripId.length > 0);
    check('departure 06:30', first?.departureTime === '06:30', first?.departureTime);
    check('arrival 12:40', first?.arrivalTime === '12:40', first?.arrivalTime);
    check('arrivalNextDay false', first?.arrivalNextDay === false);
    check('duration 370 min', first?.durationMinutes === 370, String(first?.durationMinutes));
    check('distance 320 km', first?.distanceKm === 320, String(first?.distanceKm));
    check('board/alight seq 0→3', first?.boardSeq === 0 && first?.alightSeq === 3);
    check('3 classes returned', first?.classes?.length === 3, JSON.stringify(first?.classes));
    const shovan = first?.classes?.find((c) => c.classCode === 'SHOVAN');
    check('SHOVAN fare 545 (320×1.7 → nearest 5)', shovan?.fare === 545, String(shovan?.fare));
    check('SHOVAN available = capacity', shovan?.available === 72 && shovan?.totalSeats === 72, JSON.stringify(shovan));
    check('class display name', shovan?.className === 'Shovan');
    const snigdha = first?.classes?.find((c) => c.classCode === 'SNIGDHA');
    check('SNIGDHA fare 830 (320×2.6)', snigdha?.fare === 830, String(snigdha?.fare));
    const ac = first?.classes?.find((c) => c.classCode === 'AC_SITTING');
    check('AC_SITTING fare 1120 (320×3.5)', ac?.fare === 1120, String(ac?.fare));
    check('classes ordered by coach sortOrder',
      first?.classes?.[0]?.classCode === 'SHOVAN' && first?.classes?.[2]?.classCode === 'AC_SITTING',
      JSON.stringify(first?.classes?.map((c) => c.classCode)));
    check('nonstop evening trip arrives next day', second?.arrivalNextDay === true, JSON.stringify(second && { d: second.departureTime, a: second.arrivalTime }));
    check('nonstop duration 285 min', second?.durationMinutes === 285, String(second?.durationMinutes));
    check('nonstop SHOVAN available 48', second?.classes?.[0]?.available === 48, JSON.stringify(second?.classes));

    console.log('\n=== 3. Route order: source before destination ===');
    const revTomorrow = await get(`/api/search?from=CTG&to=DHK&date=${tomorrow}`);
    check('200 OK', revTomorrow.status === 200, `status=${revTomorrow.status}`);
    check('wrong-order trips rejected (no return route yet)',
      revTomorrow.body?.results?.length === 0, JSON.stringify(revTomorrow.body?.results?.map((r) => r.trainNumber)));
    const revLater = await get(`/api/search?from=CTG&to=DHK&date=${afterTomorrow}`);
    check('return corridor found on its own date', revLater.body?.results?.length === 1,
      JSON.stringify(revLater.body?.results?.map((r) => r.trainNumber)));
    check('return departs 07:00', revLater.body?.results?.[0]?.departureTime === '07:00');
    check('return duration 365 min', revLater.body?.results?.[0]?.durationMinutes === 365);

    console.log('\n=== 4. Eligibility: cancelled / inactive train / inactive route ===');
    const cancelled = await get(`/api/search?from=DHK&to=CTG&date=${afterTomorrow}`);
    check('cancelled trip never surfaces', cancelled.status === 200 && cancelled.body?.results?.length === 0,
      JSON.stringify(cancelled.body?.results));
    const inactiveRoute = await get(`/api/search?from=DHK&to=AKH&date=${tomorrow}`);
    check('inactive-route trip excluded (only DHK-CTG remains)',
      inactiveRoute.body?.results?.length === 1 && inactiveRoute.body?.results?.[0]?.routeCode === 'DHK-CTG',
      JSON.stringify(inactiveRoute.body?.results?.map((r) => r.routeCode)));
    const inactiveTrain = await get(`/api/search?from=DHK&to=CTG&date=${tomorrow}`);
    check('inactive-train trip excluded (length already asserted = 2)',
      !inactiveTrain.body?.results?.some((r) => r.trainNumber === '1004'));

    console.log('\n=== 5. Same-day search: departed trip excluded ===');
    const sameDay = await get(`/api/search?from=DHK&to=CTG&date=${today}`);
    check('200 OK', sameDay.status === 200, `status=${sameDay.status}`);
    check('only the future-departure trip returned',
      sameDay.body?.results?.length === 1, JSON.stringify(sameDay.body?.results?.map((r) => r.trainNumber)));
    check('returned trip departs in 90 min (train 1006)', sameDay.body?.results?.[0]?.trainNumber === '1006');

    console.log('\n=== 6. Case-insensitive station codes ===');
    const lower = await get(`/api/search?from=dhk&to=ctg&date=${tomorrow}`);
    check('lowercase codes accepted', lower.status === 200 && lower.body?.results?.length === 2,
      `status=${lower.status} n=${lower.body?.results?.length}`);

    console.log('\n=== 7. Empty results (valid params, no service) ===');
    const noRoute = await get(`/api/search?from=DHK&to=RJH&date=${tomorrow}`);
    check('no route serving the pair → 200 + []', noRoute.status === 200 && noRoute.body?.results?.length === 0,
      `status=${noRoute.status}`);
    check('from/to still echoed', noRoute.body?.from?.code === 'DHK' && noRoute.body?.to?.code === 'RJH');
    const noTrips = await get(`/api/search?from=DHK&to=CTG&date=${noTripDate}`);
    check('trains exist but no trip that date → 200 + []',
      noTrips.status === 200 && noTrips.body?.results?.length === 0, `status=${noTrips.status}`);

    console.log('\n=== 8. Validation: 400 {error} ===');
    const cases = [
      ['missing from', '/api/search?to=CTG&date=' + tomorrow, /from is required/],
      ['missing to', '/api/search?from=DHK&date=' + tomorrow, /to is required/],
      ['missing date', '/api/search?from=DHK&to=CTG', /date is required/],
      ['same station', `/api/search?from=DHK&to=DHK&date=${tomorrow}`, /different/],
      ['unknown station', `/api/search?from=QQQ&to=CTG&date=${tomorrow}`, /Station not found: QQQ/],
      ['inactive station', `/api/search?from=ZZZ&to=CTG&date=${tomorrow}`, /Station not found/],
      ['bad station code', `/api/search?from=D!K&to=CTG&date=${tomorrow}`, /Invalid station code/],
      ['malformed date', '/api/search?from=DHK&to=CTG&date=10-12-2026', /YYYY-MM-DD/],
      ['impossible date', '/api/search?from=DHK&to=CTG&date=2026-02-30', /YYYY-MM-DD/],
      ['past date', `/api/search?from=DHK&to=CTG&date=${pastDate}`, /past/],
      ['beyond 30 days', `/api/search?from=DHK&to=CTG&date=${tooLateDate}`, /30 days/],
    ];
    for (const [name, path, pattern] of cases) {
      const res = await get(path);
      check(`${name} → 400`, res.status === 400, `status=${res.status} body=${JSON.stringify(res.body)}`);
      check(`${name} → message`, pattern.test(res.body?.error ?? ''), res.body?.error);
    }
    const boundary = await get(`/api/search?from=DHK&to=CTG&date=${boundaryDate}`);
    check('+30 days boundary accepted', boundary.status === 200, `status=${boundary.status}`);

    console.log('\n=== 9. Stations list (public combobox source) ===');
    const list = await get('/api/stations');
    check('GET /api/stations → 200', list.status === 200, `status=${list.status}`);
    check('payload is { stations: [...] }', Array.isArray(list.body?.stations), JSON.stringify(list.body));

    const stations = list.body?.stations ?? [];
    const codes = stations.map((s) => s.code);
    check('every active station is listed', ['DHK', 'TNG', 'AKH', 'CTG', 'RJH'].every((c) => codes.includes(c)),
      JSON.stringify(codes));
    check('inactive station (ZZZ) is not listed', !codes.includes('ZZZ'), JSON.stringify(codes));

    const names = stations.map((s) => s.name);
    check('sorted by name', JSON.stringify(names) === JSON.stringify([...names].sort()),
      JSON.stringify(names));
    check('entries expose only {code, name, city}',
      stations.every((s) => Object.keys(s).sort().join(',') === 'city,code,name'
        && typeof s.code === 'string' && typeof s.name === 'string' && typeof s.city === 'string'),
      JSON.stringify(stations[0]));
  } finally {
    server.kill('SIGTERM');
    await sleep(1500);
    if (!server.killed) server.kill('SIGKILL');
    await disconnectTestDatabase().catch(() => {});
    try {
      await mongod.stop();
    } catch {
      /* already stopped */
    }
  }

  console.log('\n========================================');
  console.log(`  ${passed} passed, ${failed} failed`);
  console.log('========================================\n');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\nTest harness crashed:', err);
  process.exit(1);
});
