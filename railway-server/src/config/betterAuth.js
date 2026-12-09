/**
 * Better Auth instance configured with the live MongoDB driver handle and
 * `BETTER_AUTH_SECRET` from `env` (`railway-server/.env`).
 *
 * Lazily created per active `MongoClient` so both production boot and test
 * suites (which swap in-memory MongoDB instances between runs) always bind
 * to the currently connected database.
 */
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { bearer } from 'better-auth/plugins';
import { env } from './env.js';
import { getClient, getDb } from './db.js';

let cached = { client: null, instance: null };

export function getBetterAuth() {
  const client = getClient();
  const db = getDb();

  if (cached.instance && cached.client === client) {
    return cached.instance;
  }

  const trustedOrigins = [
    ...new Set([
      ...env.corsOrigins,
      env.betterAuthUrl,
      `http://localhost:${env.port}`,
      `http://127.0.0.1:${env.port}`,
    ]),
  ];

  const instance = betterAuth({
    database: mongodbAdapter(db, { client }),
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    basePath: '/api/better-auth',
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
    },
    plugins: [bearer()],
  });

  cached = { client, instance };
  return instance;
}
