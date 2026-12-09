/**
 * ObjectId helpers.
 *
 * Mongoose used to cast string ids to `ObjectId` for us; with the driver a
 * query such as `{ _id: '65f…' }` simply matches nothing instead of raising,
 * which is how an unknown id would silently turn into a 404. Every id that
 * arrives from a URL, a body or a joined document therefore goes through
 * `toObjectId`, which turns a malformed value into the 400 it deserves.
 */
import { ObjectId } from 'mongodb';
import { badRequest } from './httpError.js';

/** True for a well-formed 24-hex ObjectId (or a real ObjectId instance). */
export function isObjectId(value) {
  if (value instanceof ObjectId) return true;
  return typeof value === 'string' && ObjectId.isValid(value) && String(new ObjectId(value)) === value;
}

/**
 * Cast to ObjectId or throw a 400 with an actionable message.
 * `label` names the field so the message reads like the rest of the API.
 */
export function toObjectId(value, label = 'id') {
  if (value instanceof ObjectId) return value;
  if (typeof value === 'string' && value.trim() !== '' && isObjectId(value)) {
    return new ObjectId(value);
  }
  throw badRequest(`${label} must be a valid id.`);
}

/** Same cast, but returns `null` for empty values (optional foreign keys). */
export function toOptionalObjectId(value, label = 'id') {
  if (value === undefined || value === null || value === '') return null;
  return toObjectId(value, label);
}
