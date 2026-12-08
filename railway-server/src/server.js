/**
 * Server entry point.
 *
 * Boot order: validate env → connect MongoDB → listen. If either the config or
 * the database is unavailable the process exits non-zero before binding the
 * port, so a broken deployment never serves traffic it can't back.
 */
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function bootstrap() {
  try {
    await connectDatabase('rallway-server', env.mongodbUri);
  } catch (err) {
    logger.error('Startup aborted — could not connect to MongoDB.');
    logger.error(`  ${err.message}`);
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info(`railway-server listening on http://localhost:${env.port} [${env.nodeEnv}]`);
    logger.info(`health check: http://localhost:${env.port}/api/health`);
  });

  server.on('error', (err) => {
    logger.error('HTTP server error:', err.message);
    process.exit(1);
  });

  /** Close the listener first (stop new work), then the DB socket. */
  async function shutdown(signal) {
    logger.warn(`${signal} received — shutting down`);

    const timer = setTimeout(() => {
      logger.error('Forced shutdown: timed out waiting for connections to close.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();

    server.close(async () => {
      await disconnectDatabase();
      logger.info('Shutdown complete.');
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/** Last-resort guard: an unexpected rejection would otherwise fail silently. */
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection:', reason);
  process.exit(1);
});

bootstrap();
