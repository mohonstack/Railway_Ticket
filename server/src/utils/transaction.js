/**
 * One transaction, one caller-owned boundary (docs/DATABASE.md §8).
 *
 * Used by the services that must flip several collections together —
 * `bookings` (booking + reservations) and `payments` (payment + booking +
 * reservations). Each opens its own session; a nested call passes the outer
 * session down instead of opening a second one, so everything commits or
 * aborts as a single unit.
 *
 * Requires a replica set (the driver only supports sessions against one) —
 * `scripts/local-db.js` starts one, and the test suites boot an in-memory
 * replica set for the same reason.
 */
import { getClient } from '../config/db.js';

/**
 * Run `fn(session)` inside a transaction. Uses the driver's
 * `withTransaction`, which retries the callback on a transient conflict
 * (WriteConflict / TransientTransactionError) — so a losing concurrent
 * settle re-runs and finds the conditional update already satisfied, rather
 * than surfacing a 500. Commits on success, aborts on any throw, always
 * ends the session.
 */
export async function withTransaction(fn) {
  const session = await getClient().startSession();
  try {
    return await session.withTransaction(() => fn(session));
  } finally {
    await session.endSession();
  }
}
