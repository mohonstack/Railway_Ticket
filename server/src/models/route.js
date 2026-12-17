/**
 * A one-directional timetable corridor with time offsets from the route's
 * origin departure (docs/DATABASE.md §3.6). Segment `i` connects stop `i`
 * and stop `i+1`; a journey boarding at `b` and alighting at `a` occupies
 * segments `[b … a-1]`.
 */
export const routeModel = {
  name: 'routes',
  indexes: [
    // Route codes are the admin-facing identifier (DATABASE.md §3.6).
    { key: { code: 1 }, options: { unique: true } },
    // "Find corridors serving a station" (docs/DATABASE.md §4).
    { key: { 'stops.stationCode': 1 } },
  ],
};

/** 0 = Sunday … 6 = Saturday (JS Date.getDay()). */
export const OPERATING_DAYS_MAX = 6;
/** Local wall-clock departure of stop 0, "HH:MM". */
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
