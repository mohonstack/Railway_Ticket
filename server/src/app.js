import express from 'express';
import cors from 'cors';
import { toNodeHandler } from 'better-auth/node';
import { env } from './config/env.js';
import { getBetterAuth } from './config/betterAuth.js';
import { requestLogger } from './middleware/requestLogger.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiRouter } from './routes/index.js';

/**
 * Strict CORS allowlist: requests from an unlisted Origin get no CORS headers
 * (the browser then blocks the response) instead of being met with `*`.
 * Requests without an Origin header (curl, server-to-server) are allowed.
 */
const corsOptions = {
  origin(origin, callback) {
    callback(null, !origin || env.corsOrigins.includes(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
  maxAge: 600,
};

/** Build the Express app. Kept separate from listening so tests can mount it. */
export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  // Order matters: CORS → logging → Better Auth raw handler → JSON parsing → routes → 404 → errors.
  app.use(cors(corsOptions));
  app.use(requestLogger);

  const handleBetterAuth = (req, res, next) =>
    Promise.resolve(toNodeHandler(getBetterAuth())(req, res)).catch(next);

  app.all('/api/better-auth', handleBetterAuth);
  app.all('/api/better-auth/*splat', handleBetterAuth);

  // `verify` keeps the raw bytes so the payment webhook can check its HMAC
  // signature over exactly what the provider signed (requirement 4).
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  // SSLCommerz posts its browser/IPN callbacks as application/x-www-form-urlencoded.
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Root landing route — a friendly "the server is up" answer instead of a 404.
  app.get('/', (_req, res) => {
    res.json({
      message: 'Hello! Railway Server is running 🚆',
      status: 'ok',
      service: 'railway-server',
      api: '/api/health',
    });
  });

  app.use('/api', apiRouter);

  // Registered after every route: unmatched paths become JSON 404s.
  app.use(notFound);

  // Must stay last: the 4-arg signature is how Express spots an error handler.
  app.use(errorHandler);

  return app;
}
