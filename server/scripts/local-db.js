/**
 * Local development database — a single-node MongoDB **replica set**.
 *
 * `docs/DATABASE.md` requires a replica set (multi-document transactions). A
 * plain local `mongod` starts as a *standalone*, and every transaction then
 * fails with "Transaction numbers are only allowed on a replica set member".
 * This script starts one on 127.0.0.1:27017 and initiates `rs0` for you, so
 * `npm run dev` can boot without a manually installed MongoDB — it reuses the
 * `mongod` binary `mongodb-memory-server` already downloads for the test
 * suites (and downloads it on first run if the cache is empty).
 *
 * Usage:  npm run db          (Ctrl+C stops it; data survives restarts)
 * Data:   .data/db            (git-ignored)
 * URI:    mongodb://127.0.0.1:27017/railway_ticket?replicaSet=rs0   ← .env
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = '127.0.0.1';
const PORT = Number(process.env.MONGO_PORT ?? 27017);
const REPL_SET = process.env.MONGO_REPL_SET ?? 'rs0';
const DB_PATH = process.env.MONGO_DB_PATH ?? path.join(ROOT, '.data', 'db');
const DB_NAME = 'railway_ticket';
const URI = `mongodb://${HOST}:${PORT}/${DB_NAME}?replicaSet=${REPL_SET}`;

/** True when something already accepts connections on the port. */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.setTimeout(2000, () => {
      socket.destroy();
      resolve(true);
    });
  });
}

if (await portInUse(PORT)) {
  console.error(`\nPort ${PORT} is already in use — a MongoDB instance may already be running.`);
  console.error(`Stop it first, or run with a different port:  MONGO_PORT=27018 npm run db\n`);
  process.exit(1);
}

fs.mkdirSync(DB_PATH, { recursive: true });

console.log(`[db] starting local replica set "${REPL_SET}" on ${HOST}:${PORT}`);
console.log(`[db] data directory: ${DB_PATH}`);

const replSet = await MongoMemoryReplSet.create({
  // The first instanceOpts entry owns the fixed dbPath/port; the set has one node.
  instanceOpts: [{ dbPath: DB_PATH, port: PORT }],
  replSet: {
    name: REPL_SET,
    count: 1,
    ip: HOST,
    storageEngine: 'wiredTiger',
    dbName: DB_NAME,
  },
});

console.log(`[db] replica set ready — MONGODB_URI=${URI}`);
console.log(`[db] leave this running, then start the API with:  npm run dev`);
console.log(`[db] stop with Ctrl+C\n`);

async function shutdown(signal) {
  console.log(`\n[db] ${signal} received — stopping local MongoDB`);
  await replSet.stop({ doCleanup: false }).catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
