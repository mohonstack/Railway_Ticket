/**
 * One transaction, one caller-owned boundary (docs/DATABASE.md §8).
 *
 * Used by the services that must flip several collections together —
 * `bookings` (booking + reservations) and `payments` (payment + booking +
 * reservations). Each opens its own session; a nested call passes the outer
 * session down instead of opening a second one, so everything commits or
 * aborts as a single unit.
 */
import mongoose from 'mongoose';

async function startSession() {
  if (typeof mongoose.startSession === 'function') return mongoose.startSession();
  const conn = mongoose.connection;
  if (typeof conn?.startSession === 'function') return conn.startSession();
  if (conn?.db?.client?.startSession) return conn.db.client.startSession();
  throw new Error('No MongoDB connection available for transactions.');
}

/**
 * Run `fn(session)` inside a transaction. Uses the driver's
 * `withTransaction`, which retries the callback on a transient conflict
 * (WriteConflict / TransientTransactionError) — so a losing concurrent
 * settle re-runs and finds the conditional update already satisfied, rather
 * than surfacing a 500. Commits on success, aborts on any throw, always
 * ends the session.
 */
export async function withTransaction(fn) {
  const session = await startSession();
  try {
    return await session.withTransaction(() => fn(session));
  } finally {
    await session.endSession();
  }
}
