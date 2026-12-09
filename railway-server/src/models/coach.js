/**
 * One coach of a train, belonging to one travel class (docs/DATABASE.md §3.4).
 * `seatCount` is the denormalized capacity used for availability math.
 */
export const coachModel = {
  name: 'coaches',
  indexes: [
    // Coach codes unique per train (docs/DATABASE.md §4).
    { key: { trainId: 1, coachCode: 1 }, options: { unique: true } },
  ],
};

/** Mirrors the client's CLASS_OPTIONS — one row per class, no duplicates. */
export const CLASS_CODES = ['AC_SITTING', 'SNIGDHA', 'SHOVAN'];
