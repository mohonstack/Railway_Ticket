/**
 * Import this FIRST (before anything that reaches `src/config/env.js`).
 *
 * `config/env.js` validates the environment and exits when `MONGODB_URI` is
 * missing. Test files run as plain `node test/…` processes with no `.env`,
 * so this side-effect module supplies a placeholder URI before that
 * validation runs. The connection itself is never opened against it — every
 * suite here connects to its own `mongodb-memory-server` instead.
 *
 * ESM evaluates imports in declaration order, so placing this import at the
 * top of a test file is what makes the timing work.
 */
process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/railway_tests_not_used';
