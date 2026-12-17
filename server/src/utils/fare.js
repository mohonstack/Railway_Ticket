/**
 * Indicative fare table (BDT) shared by the `search` and `bookings`
 * modules, so a fare shown in search can never drift from the fare charged
 * at booking time. Assumption A-001 (docs/PRD.md): simulated, indicative
 * per-km rates — never a real BR tariff.
 *
 * BR-007: fares round to the nearest 5 BDT.
 */

/** Per-km indicative rates (BDT/km) by travel class. */
export const FARE_PER_KM = { AC_SITTING: 3.5, SNIGDHA: 2.6, SHOVAN: 1.7 };

/** Display names for the three classes (API payloads, tickets). */
export const CLASS_NAMES = { AC_SITTING: 'AC Sitting', SNIGDHA: 'Snigdha', SHOVAN: 'Shovan' };

/** BR-007: round to the nearest 5 BDT. */
export const roundTo5 = (n) => Math.round(n / 5) * 5;

/**
 * One passenger's fare for `distanceKm` in `classCode`, or `null` when the
 * class is unknown (callers map that to a 400).
 */
export function fareFor(classCode, distanceKm) {
  const rate = FARE_PER_KM[classCode];
  return rate == null ? null : roundTo5(distanceKm * rate);
}
