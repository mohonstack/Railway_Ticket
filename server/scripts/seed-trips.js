/**
 * Seed upcoming scheduled trips for the next 30 days (today … +30 Dhaka
 * days) so every bookable date has trains to search/book. Idempotent:
 * existing trips (409) and runs whose departure has already left are skipped.
 *
 *   cd server && npm run seed:trips
 *
 * Uses the existing admin schedule service (`createTrip`) so the same
 * validations apply (active train/route, operating day, unique route/train/
 * date, snapshotted stops). Pairings below use the seeded fleet; missing or
 * inactive trains/routes are skipped with a warning.
 */
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { collections } from '../src/models/index.js';
import { createTrip } from '../src/modules/trips/service.js';
import { DAY_MS, MAX_ADVANCE_DAYS, dhakaDate } from '../src/utils/dhaka.js';

const DAILY_RUNS = [
  { trainNumber: '1002', routeCode: 'DHK-CTG' }, // Meghna Runner
  { trainNumber: '1008', routeCode: 'CTG-DHK' }, // Coastal Arrow
  { trainNumber: '1006', routeCode: 'DHK-RJH' }, // Capital Express
  { trainNumber: '33', routeCode: 'DHK-RJH' }, // joy guru (Shovan)
];

async function main() {
  await connectDatabase();

  try {
    const [trains, routes] = await Promise.all([
      collections.trains.find({ active: { $ne: false } }).toArray(),
      collections.routes.find({ active: { $ne: false } }).toArray(),
    ]);
    const trainNumbers = new Set(trains.map((t) => String(t.number).toUpperCase()));
    const routeCodes = new Set(routes.map((r) => String(r.code).toUpperCase()));

    const runs = DAILY_RUNS.filter(({ trainNumber, routeCode }) => {
      const trainOk = trainNumbers.has(trainNumber);
      const routeOk = routeCodes.has(routeCode);
      if (!trainOk || !routeOk) {
        console.warn(
          `Skipping ${trainNumber} on ${routeCode}: ` +
            `${!trainOk ? `train ${trainNumber} missing/inactive` : ''}` +
            `${!trainOk && !routeOk ? '; ' : ''}` +
            `${!routeOk ? `route ${routeCode} missing/inactive` : ''}`,
        );
      }
      return trainOk && routeOk;
    });

    if (runs.length === 0) {
      console.log('No active train/route pairings available — nothing to seed.');
      return;
    }

    let created = 0;
    let existing = 0;
    let departed = 0;
    let failed = 0;

    const today = Date.now();
    for (let offset = 0; offset <= MAX_ADVANCE_DAYS; offset += 1) {
      const serviceDate = dhakaDate(today + offset * DAY_MS);
      for (const { trainNumber, routeCode } of runs) {
        try {
          await createTrip({ trainNumber, routeCode, serviceDate });
          created += 1;
        } catch (err) {
          if (err?.statusCode === 409) {
            existing += 1;
          } else if (err?.statusCode === 400 && /already left/i.test(err.message)) {
            departed += 1;
          } else {
            failed += 1;
            console.warn(
              `Failed ${trainNumber} on ${routeCode} ${serviceDate}: ${err?.message || err}`,
            );
          }
        }
      }
    }

    console.log(
      `Trips seeded for ${MAX_ADVANCE_DAYS + 1} Dhaka dates: ` +
        `${created} created, ${existing} already existed, ` +
        `${departed} already departed, ${failed} failed.`,
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error(`Trip seed failed: ${err.message}`);
  process.exit(1);
});
