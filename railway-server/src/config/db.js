/**
 * MongoDB connection lifecycle — official `mongodb` driver (no ODM).
 *
 * Fail-fast on startup: `connectDatabase()` throws so `server.js` can abort
 * before binding the port. Indexes are created here too (see
 * `models/indexes.js`), because the unique/partial-unique indexes are what
 * make the data model correct — a process serving traffic without them would
 * be able to double-book seats.
 *
 * Liveness for `/api/health` is a cached `ping` rather than a stored flag:
 * a flag would stay `true` after the server goes away, which is exactly the
 * case the health endpoint has to notice (docs/DATABASE.md §7).
 */
import { MongoClient } from 'mongodb';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { allModels } from '../models/indexes.js';

/** disconnected → connecting → connected → disconnecting. */
let state = 'disconnected';
/** @type {import('mongodb').MongoClient | null} */
let client = null;

/** A health probe answers at most once per this window. */
const PING_TTL_MS = 1_000;
const PING_TIMEOUT_MS = 1_000;
let pingCache = { at: 0, ok: false };

/** Current connection state, safe to call before connecting. */
export function dbState() {
  return state;
}

/** The live handle — throws when called before `connectDatabase()` resolves. */
export function getDb() {
  if (!client || state !== 'connected') {
    throw new Error('Database is not connected.');
  }
  return client.db();
}

/** The raw client — `withTransaction` needs it to open a session. */
export function getClient() {
  if (!client || state !== 'connected') {
    throw new Error('Database is not connected.');
  }
  return client;
}

/**
 * One bounded `ping`, memoized for `PING_TTL_MS`.
 *
 * The timeout matters twice over: without it a dead server would stall the
 * health endpoint for the driver's 30 s server-selection window, and the
 * losing side of the race must be observed so it can never become an
 * unhandled rejection that kills the process (server.js).
 */
async function ping() {
  const now = Date.now();
  if (now - pingCache.at < PING_TTL_MS) return pingCache.ok;

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('ping timed out')), PING_TIMEOUT_MS);
    timer.unref?.();
  });
  const probe = client
    .db()
    .command({ ping: 1 })
    .then(() => true, () => false);

  let ok;
  try {
    ok = await Promise.race([probe, timeout]);
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }

  pingCache = { at: Date.now(), ok };
  return ok;
}

/**
 * True only while the socket is actually up — the health endpoint reads it
 * live, so it reports 503 shortly after the database disappears.
 */
export async function isDbConnected() {
  if (state !== 'connected' || !client) return false;
  return ping();
}

/**
 * Strip credentials from a connection string so it is safe to log.
 * `mongodb+srv://user:pass@host/db` → `mongodb+srv://***@host/db`
 */
function redact(uri) {
  return uri.replace(/\/\/[^@/]+@/, '//***@');
}

/**
 * Build every index the app depends on (docs/DATABASE.md §4).
 *
 * Mongoose used to create these implicitly from the schemas; with the driver
 * they are declared once in `models/*.js` and applied here. Idempotent —
 * `createIndex` is a no-op when the key already matches, and it is what a
 * fresh database or a wiped test database needs on every boot.
 */
export async function ensureIndexes(database) {
  let created = 0;
  for (const model of allModels) {
    const collection = database.collection(model.name);
    for (const index of model.indexes) {
      await collection.createIndex(index.key, index.options ?? {});
      created += 1;
    }
  }
  logger.info(`[db] ${created} indexes ensured across ${allModels.length} collections`);
}

/**
 * @param {string} [uri] connection string — tests pass their in-memory
 *   replica-set URI here; the API passes nothing and uses `MONGODB_URI`.
 */
export async function connectDatabase(uri = env.mongoUri) {
  state = 'connecting';
  logger.info(`[db] connecting to ${redact(uri)}`);

  try {
    // serverSelectionTimeoutMS bounds the wait so a bad URI fails in seconds,
    // not the driver's 30s default.
    const mongoClient = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
    await mongoClient.connect();
    await mongoClient.db().command({ ping: 1 });
    client = mongoClient;
    state = 'connected';
    pingCache = { at: 0, ok: true };

    await ensureIndexes(mongoClient.db());
  } catch (err) {
    state = 'disconnected';
    client = null;
    logger.error(`[db] connection failed: ${err.message}`);
    throw err;
  }
}

/** Graceful teardown — used by the shutdown handler. */
export async function disconnectDatabase() {
  if (!client) return;
  state = 'disconnecting';
  try {
    await client.close();
  } finally {
    client = null;
    state = 'disconnected';
    pingCache = { at: 0, ok: false };
    logger.info('[db] connection closed');
  }
}
