/**
 * Environment loading and validation — the single source of truth for config.
 *
 * Fails fast: every problem is reported at once, then the process exits with a
 * non-zero code. Nothing else in the app should read `process.env` directly;
 * import `{ env }` instead.
 */
import dotenv from 'dotenv';

// `.env.local` (gitignored, Next.js-style) overrides `.env` for local secret
// overrides such as SSLCommerz sandbox store credentials. dotenv never
// overwrites keys already present in process.env, so loading it first gives
// it precedence while tests that pre-set variables stay authoritative.
dotenv.config({ path: '.env.local' });
dotenv.config();

const DEFAULTS = {
  NODE_ENV: 'development',
  PORT: 4000,
  CORS_ORIGIN: 'http://localhost:3000',
  // Development-only fallbacks. Both become REQUIRED in production (§7).
  JWT_SECRET: 'dev-only-insecure-jwt-secret-change-me',
  BETTER_AUTH_SECRET: 'dev-only-insecure-better-auth-secret-change-me',
  BETTER_AUTH_URL: 'http://localhost:4000',
  PAYMENT_WEBHOOK_SECRET: 'dev-only-insecure-webhook-secret-change-me',
  // Simulated adapter by default; `sslcommerz` selects the real hosted
  // checkout (sandbox first — live requires explicit store credentials).
  PAYMENT_PROVIDER: 'mock-sandbox',
  PAYMENT_MODE: 'sandbox',
  PAYMENT_PENDING_TTL_MS: 15 * 60 * 1000, // matches the 15-minute seat hold
  // SSLCommerz's official shared sandbox test store (from their integration
  // docs: testbox / qwerty). Sandbox only — live mode requires
  // SSLCOMMERZ_STORE_ID / SSLCOMMERZ_STORE_PASSWORD from the environment.
  SSLCOMMERZ_STORE_ID: 'testbox',
  SSLCOMMERZ_STORE_PASSWORD: 'qwerty',
};

const VALID_NODE_ENVS = new Set(['development', 'test', 'production']);

/**
 * Closed allowlist of payment providers:
 *   • `mock-sandbox` — the in-process simulated adapter (tests/dev)
 *   • `sslcommerz`   — real SSLCommerz hosted checkout
 */
const VALID_PAYMENT_PROVIDERS = new Set(['mock-sandbox', 'sslcommerz']);

/** Sandbox by default; `live` requires explicit production credentials. */
const VALID_PAYMENT_MODES = new Set(['sandbox', 'live']);

/** Public SSLCommerz API origins per mode. */
const SSLCOMMERZ_ORIGINS = Object.freeze({
  sandbox: 'https://sandbox.sslcommerz.com',
  live: 'https://securepay.sslcommerz.com',
});

/** True when `value` parses as an http(s) origin. */
function parseOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

function validate() {
  const problems = [];

  // --- NODE_ENV ---
  const nodeEnv = process.env.NODE_ENV?.trim() || DEFAULTS.NODE_ENV;
  const isProduction = nodeEnv === 'production';
  if (!VALID_NODE_ENVS.has(nodeEnv)) {
    problems.push(
      `NODE_ENV must be one of ${[...VALID_NODE_ENVS].join(', ')} (received "${nodeEnv}").`,
    );
  }

  // --- PORT ---
  const rawPort = process.env.PORT?.trim();
  let port = DEFAULTS.PORT;
  if (rawPort) {
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      problems.push(`PORT must be an integer between 1 and 65535 (received "${rawPort}").`);
    } else {
      port = parsed;
    }
  }

  // --- MONGODB_URI (required) ---
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (!mongoUri) {
    problems.push('MONGODB_URI is required. Copy .env.example to .env and set it.');
  } else if (!/^mongodb(\+srv)?:\/\/\S+$/.test(mongoUri)) {
    problems.push('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }

  // --- CORS_ORIGIN (explicit allowlist, never a wildcard) ---
  const rawOrigins = process.env.CORS_ORIGIN?.trim() || DEFAULTS.CORS_ORIGIN;
  const entries = rawOrigins
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    problems.push('CORS_ORIGIN must contain at least one origin.');
  }

  const corsOrigins = [];
  for (const entry of entries) {
    if (entry === '*') {
      problems.push('CORS_ORIGIN must not use "*" — list explicit origins instead.');
      continue;
    }
    const origin = parseOrigin(entry);
    if (!origin) {
      problems.push(`CORS_ORIGIN entry "${entry}" is not a valid http(s) origin.`);
      continue;
    }
    if (!corsOrigins.includes(origin)) corsOrigins.push(origin);
  }

  // --- JWT_SECRET (required in production; dev fallback otherwise) ---
  const rawJwtSecret = process.env.JWT_SECRET?.trim();
  const jwtSecret = rawJwtSecret || DEFAULTS.JWT_SECRET;
  if (isProduction && !rawJwtSecret) {
    problems.push('JWT_SECRET is required in production. Set a long random value.');
  } else if (rawJwtSecret && rawJwtSecret.length < 16) {
    problems.push('JWT_SECRET must be at least 16 characters long.');
  }

  // --- BETTER_AUTH_* ---
  const rawBetterAuthSecret = process.env.BETTER_AUTH_SECRET?.trim();
  const betterAuthSecret = rawBetterAuthSecret || DEFAULTS.BETTER_AUTH_SECRET;
  if (isProduction && !rawBetterAuthSecret) {
    problems.push('BETTER_AUTH_SECRET is required in production. Set a long random value.');
  } else if (rawBetterAuthSecret && rawBetterAuthSecret.length < 16) {
    problems.push('BETTER_AUTH_SECRET must be at least 16 characters long.');
  }

  const rawBetterAuthUrl = process.env.BETTER_AUTH_URL?.trim();
  const betterAuthUrl = rawBetterAuthUrl
    ? parseOrigin(rawBetterAuthUrl) || DEFAULTS.BETTER_AUTH_URL
    : `http://localhost:${port}`;
  if (rawBetterAuthUrl && !parseOrigin(rawBetterAuthUrl)) {
    problems.push(`BETTER_AUTH_URL "${rawBetterAuthUrl}" is not a valid http(s) origin.`);
  }

  // --- PAYMENT_* ---
  const paymentProvider = process.env.PAYMENT_PROVIDER?.trim() || DEFAULTS.PAYMENT_PROVIDER;
  if (!VALID_PAYMENT_PROVIDERS.has(paymentProvider)) {
    problems.push(
      `PAYMENT_PROVIDER must be one of ${[...VALID_PAYMENT_PROVIDERS].join(', ')} ` +
        `(received "${paymentProvider}").`,
    );
  }

  // PAYMENT_MODE is authoritative when set; SSLCOMMERZ_IS_SANDBOX (the name
  // used in SSLCommerz's own samples) selects the mode only when PAYMENT_MODE
  // is unset: "true" → sandbox, "false" → live.
  const rawPaymentMode = process.env.PAYMENT_MODE?.trim();
  const rawIsSandbox = process.env.SSLCOMMERZ_IS_SANDBOX?.trim();
  let paymentMode;
  if (rawPaymentMode) {
    paymentMode = rawPaymentMode.toLowerCase();
  } else if (rawIsSandbox) {
    const normalized = rawIsSandbox.toLowerCase();
    if (normalized === 'true' || normalized === 'false') {
      paymentMode = normalized === 'false' ? 'live' : 'sandbox';
    } else {
      problems.push(
        `SSLCOMMERZ_IS_SANDBOX must be "true" or "false" (received "${rawIsSandbox}").`,
      );
      paymentMode = DEFAULTS.PAYMENT_MODE;
    }
  } else {
    paymentMode = DEFAULTS.PAYMENT_MODE;
  }
  if (!VALID_PAYMENT_MODES.has(paymentMode)) {
    problems.push(
      `PAYMENT_MODE must be one of ${[...VALID_PAYMENT_MODES].join(', ')} ` +
        `(received "${paymentMode}").`,
    );
  } else if (paymentProvider === 'mock-sandbox' && paymentMode !== 'sandbox') {
    problems.push('PAYMENT_MODE must be "sandbox" when PAYMENT_PROVIDER=mock-sandbox.');
  }

  const rawWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  const paymentWebhookSecret = rawWebhookSecret || DEFAULTS.PAYMENT_WEBHOOK_SECRET;
  if (isProduction && !rawWebhookSecret) {
    problems.push('PAYMENT_WEBHOOK_SECRET is required in production. Set a long random value.');
  }

  const rawPendingTtl = process.env.PAYMENT_PENDING_TTL_MS?.trim();
  let paymentPendingTtlMs = DEFAULTS.PAYMENT_PENDING_TTL_MS;
  if (rawPendingTtl) {
    const parsed = Number(rawPendingTtl);
    if (!Number.isInteger(parsed) || parsed < 1000) {
      problems.push(
        `PAYMENT_PENDING_TTL_MS must be an integer >= 1000 milliseconds (received "${rawPendingTtl}").`,
      );
    } else {
      paymentPendingTtlMs = parsed;
    }
  }

  // --- SSLCommerz store config (only when PAYMENT_PROVIDER=sslcommerz) ---
  const rawStoreId = process.env.SSLCOMMERZ_STORE_ID?.trim();
  const rawStorePassword = process.env.SSLCOMMERZ_STORE_PASSWORD?.trim();
  const rawSslcommerzBaseUrl = process.env.SSLCOMMERZ_BASE_URL?.trim();
  let sslcommerzStoreId = '';
  let sslcommerzStorePassword = '';
  let sslcommerzBaseUrl = '';
  if (paymentProvider === 'sslcommerz' && VALID_PAYMENT_MODES.has(paymentMode)) {
    const isLive = paymentMode === 'live';
    if (isLive) {
      if (!rawStoreId) {
        problems.push('SSLCOMMERZ_STORE_ID is required when PAYMENT_MODE=live.');
      }
      if (!rawStorePassword) {
        problems.push('SSLCOMMERZ_STORE_PASSWORD is required when PAYMENT_MODE=live.');
      }
    }
    sslcommerzStoreId = rawStoreId || (isLive ? '' : DEFAULTS.SSLCOMMERZ_STORE_ID);
    sslcommerzStorePassword =
      rawStorePassword || (isLive ? '' : DEFAULTS.SSLCOMMERZ_STORE_PASSWORD);

    if (rawSslcommerzBaseUrl) {
      const origin = parseOrigin(rawSslcommerzBaseUrl);
      if (!origin) {
        problems.push(
          `SSLCOMMERZ_BASE_URL "${rawSslcommerzBaseUrl}" is not a valid http(s) origin.`,
        );
      } else if (isProduction) {
        problems.push('SSLCOMMERZ_BASE_URL must not be overridden in production.');
      } else {
        // Non-production override — lets tests point at a local stub gateway.
        sslcommerzBaseUrl = origin;
      }
    } else {
      sslcommerzBaseUrl = SSLCOMMERZ_ORIGINS[paymentMode];
    }
  }

  if (problems.length > 0) {
    console.error('\nInvalid environment configuration:\n');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error('\nSee server/.env.example for the expected format.\n');
    process.exit(1);
  }

  return Object.freeze({
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port,
    mongoUri,
    corsOrigins: Object.freeze(corsOrigins),
    jwtSecret,
    jwtExpiresIn: '7d',
    betterAuthSecret,
    betterAuthUrl,
    paymentProvider,
    paymentMode,
    paymentWebhookSecret,
    paymentPendingTtlMs,
    sslcommerzStoreId,
    sslcommerzStorePassword,
    sslcommerzBaseUrl,
  });
}

export const env = validate();
