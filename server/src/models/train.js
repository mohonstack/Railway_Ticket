/** Physical rolling stock (docs/DATABASE.md §3.3). */
export const trainModel = {
  name: 'trains',
  indexes: [
    // Train numbers are the admin-facing identifier (DATABASE.md §3.3).
    { key: { number: 1 }, options: { unique: true } },
  ],
};
