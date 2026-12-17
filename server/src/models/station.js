/**
 * A physical station. `code` is the public business key used by search,
 * routes, and bookings (docs/DATABASE.md §3.2).
 *
 * With the official driver there is no schema object: a model is the
 * collection name plus the indexes it depends on (applied at startup by
 * `config/db.js`), and any shared constants the services validate against.
 */
export const stationModel = {
  name: 'stations',
  indexes: [
    // `code` is the business key handed to routes, trips and bookings —
    // a duplicate would make it ambiguous (DATABASE.md §3.2).
    { key: { code: 1 }, options: { unique: true } },
  ],
};
