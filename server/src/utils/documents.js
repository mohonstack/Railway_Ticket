/**
 * Document helpers — the bits every insert used to get for free from
 * Mongoose (`_id`, `createdAt`/`updatedAt`) expressed once, so no service
 * can forget them.
 *
 * Validation stays where it was: in the service that owns the write, before
 * the document is ever built (AGENTS.md — the server is authoritative).
 */
import { ObjectId } from 'mongodb';

/** Fresh primary key. The driver would add one, but being explicit keeps
 *  the returned document identical to the one stored. */
export function newId() {
  return new ObjectId();
}

/** Insert one document, stamping `_id` and the two timestamps.
 *  `options` is passed straight to the driver — `{ session }` joins an
 *  open transaction (DATABASE §8). */
export async function insertDoc(collection, doc, options = {}) {
  const now = new Date();
  const row = { _id: newId(), createdAt: now, updatedAt: now, ...doc };
  await collection.insertOne(row, options);
  return row;
}

/** Insert many documents (seeds and generated layouts) with the same stamps. */
export async function insertDocs(collection, docs, options = {}) {
  if (docs.length === 0) return [];
  const now = new Date();
  const rows = docs.map((doc) => ({ _id: newId(), createdAt: now, updatedAt: now, ...doc }));
  await collection.insertMany(rows, options);
  return rows;
}

/**
 * `$set` for a partial update — `updatedAt` is stamped exactly where
 * Mongoose's `timestamps` used to stamp it.
 */
export function setPatch(patch) {
  return { ...patch, updatedAt: new Date() };
}

/** True when at least one document matches (the old `Model.exists`). */
export async function exists(collection, filter) {
  return (await collection.findOne(filter, { projection: { _id: 1 } })) !== null;
}
