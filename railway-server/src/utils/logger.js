/**
 * Minimal leveled logger.
 *
 * Kept dependency-free on purpose: the API logs to stdout/stderr and a real
 * log shipper can be added later without touching call sites.
 */

const timestamp = () => new Date().toISOString();

export const logger = {
  debug: (...args) => console.debug(`${timestamp()} DEBUG`, ...args),
  info: (...args) => console.log(`${timestamp()} INFO `, ...args),
  warn: (...args) => console.warn(`${timestamp()} WARN `, ...args),
  error: (...args) => console.error(`${timestamp()} ERROR`, ...args),
};
