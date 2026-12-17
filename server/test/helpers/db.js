/**
 * Test-side database helpers — import this (after `helpers/env.js`) in any
 * suite that touches data.
 *
 * `connectTestDatabase(uri)` opens the app's own connection (the same one
 * `collections.*` reads through) against the suite's in-memory replica set
 * and builds every index, so the unique/partial-unique guarantees the tests
 * exercise are the real ones. Always pair it with `disconnectTestDatabase()`
 * in a `finally`.
 */
export { connectDatabase as connectTestDatabase, disconnectDatabase as disconnectTestDatabase, getDb } from '../../src/config/db.js';
export { collections } from '../../src/models/index.js';
export { ensureIndexes } from '../../src/config/db.js';
export { insertDoc, insertDocs, setPatch, exists, newId } from '../../src/utils/documents.js';
