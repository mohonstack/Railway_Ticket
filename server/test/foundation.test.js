/**
 * Foundation smoke test — boots a real Express server against an in-memory
 * MongoDB and exercises every requirement from the task:
 *
 *   1. Express server configured
 *   2. MongoDB connected via environment variables
 *   3. Modular folder structure (asserted on disk)
 *   4. Centralized error handling
 *   5. 404 middleware
 *   6. Request logging
 *   7. CORS configured securely
 *   8. GET /api/health
 *   9. Environment variable validation
 *  10. Database connection failure handled
 *
 * Run: node test/foundation.test.js
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4310;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll until the server answers, or time out. */
async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok || res.status === 503) return true;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  return false;
}

async function main() {
  console.log('\n=== 3. Modular folder structure ===');
  const expectedDirs = ['src/config', 'src/middleware', 'src/routes', 'src/utils', 'src/modules'];
  for (const dir of expectedDirs) {
    check(`directory ${dir}/`, existsSync(join(ROOT, dir)));
  }
  const expectedFiles = [
    'src/server.js',
    'src/app.js',
    'src/config/env.js',
    'src/config/db.js',
    'src/middleware/requestLogger.js',
    'src/middleware/notFound.js',
    'src/middleware/errorHandler.js',
    'src/routes/index.js',
    'src/routes/health.js',
    'src/utils/logger.js',
    '.env.example',
    'package.json',
  ];
  for (const file of expectedFiles) {
    check(`file ${file}`, existsSync(join(ROOT, file)));
  }

  console.log('\n=== 10. Database connection failure (bad URI, fail fast) ===');
  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        MONGODB_URI: 'mongodb://127.0.0.1:1/does-not-exist?serverSelectionTimeoutMS=1500',
        PORT: String(PORT + 5),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const guard = setTimeout(() => {
      child.kill('SIGKILL');
      check('bad DB URI exits non-zero', false, 'process never exited');
      resolve();
    }, 30_000);
    child.on('exit', (code) => {
      clearTimeout(guard);
      check('bad DB URI exits non-zero before listening', code === 1, `code=${code}`);
      check(
        'failure is logged clearly',
        /connection failed/i.test(out) && /Startup aborted/i.test(out),
        out.slice(0, 300),
      );
      check('no stack trace leak to user', !/at Object\.<anonymous>/.test(out));
      resolve();
    });
  });

  console.log('\n=== 9. Environment validation (unit-level, via subprocess) ===');
  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: ROOT,
      env: { ...process.env, MONGODB_URI: '', PORT: '99999' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => {
      check('missing MONGODB_URI reported', /MONGODB_URI is required/.test(out));
      check('bad PORT reported', /PORT must be an integer/.test(out));
      check('both problems reported at once', /MONGODB_URI is required/.test(out) && /PORT must be an integer/.test(out));
      check('validation exits with code 1', code === 1, `code=${code}`);
      resolve();
    });
  });

  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/server.js'], {
      cwd: ROOT,
      env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27017/x', CORS_ORIGIN: '*' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => {
      check('wildcard CORS rejected', /must not use "\*"/.test(out));
      check('wildcard CORS exits 1', code === 1, `code=${code}`);
      resolve();
    });
  });

  console.log('\n=== Booting server against in-memory MongoDB ===');
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  console.log(`  in-memory mongod ready: ${uri}`);

  const logs = [];
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, MONGODB_URI: uri, PORT: String(PORT), CORS_ORIGIN: 'http://localhost:3000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => {
    String(d)
      .split('\n')
      .filter(Boolean)
      .forEach((l) => logs.push(l));
    process.stdout.write(`  [server] ${d}`);
  });
  server.stderr.on('data', (d) => {
    String(d)
      .split('\n')
      .filter(Boolean)
      .forEach((l) => logs.push(l));
    process.stdout.write(`  [server:err] ${d}`);
  });

  try {
    const up = await waitForServer();
    check('server starts and accepts connections', up);
    if (!up) throw new Error('server never came up');

    console.log('\n=== 8. GET /api/health ===');
    const health = await fetch(`${BASE}/api/health`);
    const body = await health.json();
    check('health returns 200', health.status === 200, `status=${health.status}`);
    check('health status field is "ok"', body.status === 'ok', JSON.stringify(body));
    check('health reports db connected=true', body.database?.connected === true, JSON.stringify(body.database));
    check('health reports db state "connected"', body.database?.state === 'connected');
    check('health carries timestamp + uptime', Boolean(body.timestamp) && typeof body.uptime === 'number');
    check('health exposes no internal detail', !('stack' in body) && !('mongoUri' in body));

    console.log('\n=== 5. 404 middleware ===');
    const nf = await fetch(`${BASE}/api/nope`);
    const nfBody = await nf.json();
    check('unknown API route -> 404', nf.status === 404, `status=${nf.status}`);
    check('404 body is JSON {error}', typeof nfBody.error === 'string');
    check('404 mentions method + path', nfBody.error.includes('GET') && nfBody.error.includes('/api/nope'), nfBody.error);

    const root = await fetch(`${BASE}/`);
    const rootBody = await root.json();
    check('root path -> 200 welcome JSON', root.status === 200, `status=${root.status}`);
    check('root body carries a greeting message', typeof rootBody.message === 'string' && rootBody.message.length > 0, JSON.stringify(rootBody));
    check('root body reports status "ok"', rootBody.status === 'ok');

    const nfOther = await fetch(`${BASE}/nope`);
    check('other unknown path still -> 404 JSON', nfOther.status === 404 && (await nfOther.json()).error !== undefined);

    console.log('\n=== 7. CORS — secure allowlist ===');
    const allowed = await fetch(`${BASE}/api/health`, { headers: { Origin: 'http://localhost:3000' } });
    check(
      'allowed origin gets Access-Control-Allow-Origin',
      allowed.headers.get('access-control-allow-origin') === 'http://localhost:3000',
      String(allowed.headers.get('access-control-allow-origin')),
    );

    const blocked = await fetch(`${BASE}/api/health`, { headers: { Origin: 'http://evil.example' } });
    check(
      'disallowed origin gets NO CORS header (not *)',
      blocked.headers.get('access-control-allow-origin') === null,
      String(blocked.headers.get('access-control-allow-origin')),
    );

    const preflight = await fetch(`${BASE}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization',
      },
    });
    check('preflight allowed origin -> 204', preflight.status === 204, `status=${preflight.status}`);
    check(
      'preflight exposes only Content-Type + Authorization',
      (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase() === 'content-type,authorization',
      String(preflight.headers.get('access-control-allow-headers')),
    );

    const preflightBlocked = await fetch(`${BASE}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'GET' },
    });
    check(
      'preflight from bad origin gets no allow-origin',
      preflightBlocked.headers.get('access-control-allow-origin') === null,
    );

    console.log('\n=== 1 + 6. Server config & request logging ===');
    const poweredBy = allowed.headers.get('x-powered-by');
    check('X-Powered-By disabled', poweredBy === null, String(poweredBy));

    await fetch(`${BASE}/api/health`);
    await sleep(300);
    const logged = logs.some((l) => /GET \/api\/health 200 [\d.]+ms/.test(l));
    check('request logged with method, path, status, duration', logged, logs.slice(-3).join(' | '));

    console.log('\n=== 4. Centralized error handling ===');
    // Malformed JSON body -> body-parser throws -> central error handler.
    const badJson = await fetch(`${BASE}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken":',
    });
    const badBody = await badJson.json();
    check('malformed JSON -> 400 from central handler', badJson.status === 400, `status=${badJson.status}`);
    check('error body is {error: string}', typeof badBody.error === 'string', JSON.stringify(badBody));
    check('no stack trace in error response', !('stack' in badBody) && !/at /.test(JSON.stringify(badBody)));

    // 500 path: force an error through the handler by sending a payload over
    // the 100kb limit (express.json throws 413 -> same central handler).
    const tooBig = await fetch(`${BASE}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(120_000) }),
    });
    check('oversized body -> 413 from central handler', tooBig.status === 413, `status=${tooBig.status}`);
    const tooBigBody = await tooBig.json();
    check('413 body is {error}', typeof tooBigBody.error === 'string');

    const errLogged = logs.some((l) => /-> 400|-> 413/.test(l));
    check('handled errors are logged centrally', errLogged);

    console.log('\n=== Extra: health reflects a dropped DB connection ===');
    await mongod.stop();
    await sleep(1500);
    const after = await fetch(`${BASE}/api/health`);
    const afterBody = await after.json();
    check('health -> 503 when DB is down', after.status === 503, `status=${after.status}`);
    check('health reports connected=false', afterBody.database?.connected === false, JSON.stringify(afterBody.database));
    check('health status field is "unavailable"', afterBody.status === 'unavailable');
  } finally {
    server.kill('SIGTERM');
    await sleep(1500);
    if (!server.killed) server.kill('SIGKILL');
    try {
      await mongod.stop();
    } catch {
      /* already stopped */
    }
  }

  console.log(`\n========================================`);
  console.log(`  ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\nTest harness crashed:', err);
  process.exit(1);
});
