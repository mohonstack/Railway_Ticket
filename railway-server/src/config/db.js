/**
 * MongoDB connection lifecycle.
 *
 * Fail-fast on startup: `connectDatabase()` throws so `server.js` can abort
 * before binding the port. After the initial connection, Mongoose's own event
 * handlers keep the status visible (the health endpoint reads it live).
 */
import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

/** Mongoose readyState → human-readable name (used by /api/health). */
const STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/** Current connection state, safe to call before connecting. */
export function dbState() {
  return STATES[mongoose.connection.readyState] ?? 'unknown';
}

/** True only while the socket is actually up. */
export function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

/**
 * Strip credentials from a connection string so it is safe to log.
 * `mongodb+srv://user:pass@host/db` → `mongodb+srv://***@host/db`
 */
function redact(uri) {
  return uri.replace(/\/\/[^@/]+@/, '//***@');
}

export async function connectDatabase() {
  mongoose.set('strictQuery', true);

  mongoose.connection
    .on('connected', () => logger.info('[db] connected'))
    .on('disconnected', () => logger.warn('[db] disconnected'))
    .on('error', (err) => logger.error('[db] connection error:', err.message));

  logger.info(`[db] connecting to ${redact(env.mongoUri)}`);

  try {
    // serverSelectionTimeoutMS bounds the wait so a bad URI fails in seconds,
    // not the driver's 30s default.
    await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10_000 });
  } catch (err) {
    logger.error(`[db] connection failed: ${err.message}`);
    throw err;
  }
}

/** Graceful teardown — used by the shutdown handler. */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState === 0) return;
  await mongoose.disconnect();
  logger.info('[db] connection closed');
}
