/**
 * Collection handles (docs/ARCHITECTURE.md §2).
 *
 * Services read and write through `collections.<name>` — plain `mongodb`
 * driver collections, no query builder in between. The getters resolve the
 * live handle on every access, so importing this module before the database
 * connects is safe and a reconnect is picked up automatically.
 *
 * Field-level rules (required, enum, range, format) live with the services
 * that enforce them — the server is authoritative for validation
 * (AGENTS.md), and Mongoose's schema layer no longer exists to backstop it.
 */
import { getDb } from '../config/db.js';

export const collections = {
  get stations() {
    return getDb().collection('stations');
  },
  get trains() {
    return getDb().collection('trains');
  },
  get coaches() {
    return getDb().collection('coaches');
  },
  get seats() {
    return getDb().collection('seats');
  },
  get routes() {
    return getDb().collection('routes');
  },
  get trips() {
    return getDb().collection('trips');
  },
  get bookings() {
    return getDb().collection('bookings');
  },
  get payments() {
    return getDb().collection('payments');
  },
  get seatReservations() {
    return getDb().collection('seat_reservations');
  },
  get users() {
    return getDb().collection('users');
  },
};

export { allModels } from './indexes.js';
