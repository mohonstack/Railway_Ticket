#!/usr/bin/env node
/**
 * Always-on local stack supervisor for Railway Ticket.
 *
 * Keeps the API (:4000) and the production Next.js client (:3000) running,
 * independent of any terminal or agent session:
 *   - both services are spawned as detached processes owned by this supervisor
 *   - every 10s they are health-checked; a crashed service is restarted and a
 *     hung/unresponsive one (e.g. a wedged dev server) is killed and restarted
 *   - logs go to %LOCALAPPDATA%\RailwayTicketStack\logs\{supervisor,server,client}.log
 *   - a tiny loopback control API on 127.0.0.1:41234 exposes status/restart/stop
 *
 * Commands:
 *   node scripts/stack.mjs start       start the supervisor (detached) and wait until ready
 *   node scripts/stack.mjs stop        stop the supervisor and both services
 *   node scripts/stack.mjs restart     stop + start
 *   node scripts/stack.mjs status      print supervisor + service status
 *   node scripts/stack.mjs build       next build, then restart the client
 *   node scripts/stack.mjs install     auto-start at Windows logon (HKCU Run + VBS)
 *   node scripts/stack.mjs uninstall   remove the auto-start entry
 *   node scripts/stack.mjs run         foreground supervisor (used by the logon launcher)
 *
 * While the supervisor owns the ports, do NOT also run `npm run dev` (the two
 * would fight over :3000/:4000). For hot-reload development: `npm run stack:stop`
 * first, then `npm run dev`.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SCRIPT), '..');
const IS_WIN = process.platform === 'win32';
const CONTROL_PORT = 41234;
const TICK_MS = 10_000;

const DATA_DIR = IS_WIN
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'RailwayTicketStack')
  : path.join(os.homedir(), '.railway-ticket-stack');
const LOG_DIR = path.join(DATA_DIR, 'logs');
const REG_RUN_PATH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const REG_RUN_NAME = 'RailwayTicketStack';

const NEXT_BIN = path.join(ROOT, 'client', 'node_modules', 'next', 'dist', 'bin', 'next');
const CLIENT_BUILD_ID = path.join(ROOT, 'client', '.next', 'BUILD_ID');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Service table. `isHealthy` receives the HTTP status; `isStarting` marks a
 * status that means "process is alive but warming up" (the API answers 503
 * while its MongoDB ping fails).
 */
const SERVICES = [
  {
    name: 'server',
    cwd: path.join(ROOT, 'server'),
    args: ['src/server.js'],
    port: 4000,
    healthUrl: 'http://127.0.0.1:4000/api/health',
    healthTimeoutMs: 6_000,
    graceMs: 45_000,
    failThreshold: 2,
    degradedMaxMs: 120_000,
    isHealthy: (status) => status === 200,
    isStarting: (status) => status === 503,
  },
  {
    name: 'client',
    cwd: path.join(ROOT, 'client'),
    args: [NEXT_BIN, 'start', '-p', '3000'],
    port: 3000,
    healthUrl: 'http://127.0.0.1:3000/login',
    healthTimeoutMs: 10_000,
    graceMs: 20_000,
    failThreshold: 2,
    precheck: CLIENT_BUILD_ID,
    isHealthy: (status) => status > 0 && status < 500,
  },
];

// --- logging -----------------------------------------------------------------

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function rotateIfBig(file) {
  try {
    if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
  } catch {
    /* file does not exist yet */
  }
}

function supLog(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    ensureDir(LOG_DIR);
    const file = path.join(LOG_DIR, 'supervisor.log');
    rotateIfBig(file);
    fs.appendFileSync(file, `${line}\n`);
  } catch {
    /* logging must never crash the supervisor */
  }
}

// --- process helpers ---------------------------------------------------------

/** PIDs listening on a TCP port (IPv4 + IPv6). */
function listenerPids(port) {
  if (IS_WIN) {
    const netstat = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'netstat.exe');
    const res = spawnSync(netstat, ['-ano'], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    const pids = new Set();
    for (const line of (res.stdout || '').split(/\r?\n/)) {
      // "  TCP    0.0.0.0:4000   0.0.0.0:0   LISTENING   1234"
      const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
      if (m && Number(m[1]) === port) pids.add(Number(m[2]));
    }
    return [...pids];
  }
  const res = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  return (res.stdout || '')
    .split(/\s+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
}

function killTree(pid) {
  if (!pid) return;
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/** Kill whatever is listening on `port`, so a fresh child can bind it. */
async function freePort(port) {
  for (const pid of listenerPids(port)) {
    if (pid === process.pid) continue;
    supLog(`port ${port}: killing stale listener pid ${pid}`);
    killTree(pid);
    await sleep(250);
  }
}

// --- supervisor state --------------------------------------------------------

const state = {
  startedAt: Date.now(),
  stopping: false,
  controlServer: null,
  services: SERVICES.map((def) => ({
    def,
    child: null,
    pid: null,
    bornAt: 0,
    state: 'stopped',
    spawns: 0,
    crashStreak: 0,
    failStreak: 0,
    degradedSince: 0,
    nextStartAt: 0,
    healthySince: 0,
    lastProbe: null,
    lastExit: null,
  })),
};

function openServiceLog(name) {
  ensureDir(LOG_DIR);
  const file = path.join(LOG_DIR, `${name}.log`);
  rotateIfBig(file);
  const fd = fs.openSync(file, 'a');
  fs.writeSync(fd, `\n[${new Date().toISOString()}] ---- starting ${name} ----\n`);
  return fd;
}

async function startService(svc) {
  if (state.stopping || svc.child) return;
  const { def } = svc;

  if (def.precheck && !fs.existsSync(def.precheck)) {
    supLog(`${def.name}: production build missing — run "npm run stack:build"`);
    svc.nextStartAt = Date.now() + 30_000;
    return;
  }

  await freePort(def.port);
  if (state.stopping) return;

  let fd;
  try {
    fd = openServiceLog(def.name);
  } catch (err) {
    supLog(`${def.name}: cannot open log file (${err.message})`);
    svc.nextStartAt = Date.now() + 10_000;
    return;
  }

  let child;
  try {
    child = spawn(process.execPath, def.args, {
      cwd: def.cwd,
      env: process.env,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
    });
  } catch (err) {
    supLog(`${def.name}: spawn failed (${err.message})`);
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
    svc.nextStartAt = Date.now() + 10_000;
    return;
  }
  try {
    fs.closeSync(fd);
  } catch {
    /* ignore */
  }

  svc.child = child;
  svc.pid = child.pid;
  svc.bornAt = Date.now();
  svc.state = 'starting';
  svc.spawns += 1;
  svc.failStreak = 0;
  svc.degradedSince = 0;
  svc.healthySince = 0;
  svc.lastProbe = null;
  supLog(`${def.name}: started pid ${child.pid}${svc.spawns > 1 ? ` (restart #${svc.spawns - 1})` : ''}`);

  child.on('error', (err) => {
    supLog(`${def.name}: process error (${err.message})`);
    if (svc.child !== child) return;
    svc.child = null;
    svc.pid = null;
    svc.state = 'stopped';
    svc.nextStartAt = Date.now() + 5_000;
  });

  child.on('exit', (code, signal) => {
    if (state.stopping) return;
    if (svc.child !== child) return; // replaced by a manual restart
    svc.child = null;
    svc.pid = null;
    svc.state = 'stopped';
    svc.healthySince = 0;
    svc.lastExit = { code, signal: signal || null, at: Date.now() };
    const quickCrash = Date.now() - svc.bornAt < 60_000;
    svc.crashStreak = quickCrash ? svc.crashStreak + 1 : 0;
    const delay = Math.min(30_000, 1_500 * 2 ** Math.min(5, svc.crashStreak));
    svc.nextStartAt = Date.now() + delay;
    supLog(
      `${def.name}: exited (code=${code}, signal=${signal ?? 'none'}) — restarting in ${Math.round(delay / 1000)}s`,
    );
    scheduleTick(delay + 100);
  });

  child.unref();
}

function requestRestart(svc, reason) {
  supLog(`${svc.def.name}: ${reason} — restarting`);
  const child = svc.child;
  svc.child = null;
  svc.pid = null;
  svc.state = 'restarting';
  svc.failStreak = 0;
  svc.degradedSince = 0;
  svc.healthySince = 0;
  svc.lastProbe = null;
  if (child) killTree(child.pid);
  svc.nextStartAt = Date.now() + 1_500;
  scheduleTick(1_700);
}

/** One bounded HTTP probe — never throws. */
async function probe(def) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), def.healthTimeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(def.healthUrl, { signal: controller.signal, redirect: 'manual' });
    try {
      await res.body?.cancel();
    } catch {
      /* body already consumed/empty */
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const error =
      err?.name === 'AbortError'
        ? 'timeout'
        : String(err?.cause?.code || err?.cause?.message || err?.message || err);
    return { ok: false, error };
  } finally {
    clearTimeout(timer);
  }
}

let ticking = false;

async function tick() {
  if (ticking || state.stopping) return;
  ticking = true;
  try {
    for (const svc of state.services) {
      if (state.stopping) return;
      const { def } = svc;

      if (!svc.child) {
        if (Date.now() >= svc.nextStartAt) await startService(svc);
        continue;
      }

      // Probe during the boot grace window too: a pass marks the service
      // healthy right away, while early misses are ignored (still booting).
      const withinGrace = Date.now() - svc.bornAt < def.graceMs;
      const result = await probe(def);
      svc.lastProbe = { at: Date.now(), ...result };

      if (result.ok && def.isHealthy(result.status)) {
        if (svc.state !== 'running') supLog(`${def.name}: healthy (HTTP ${result.status})`);
        svc.state = 'running';
        svc.failStreak = 0;
        svc.degradedSince = 0;
        svc.healthySince ||= Date.now();
      } else if (withinGrace) {
        svc.state = 'starting';
      } else if (result.ok && def.isStarting?.(result.status)) {
        svc.state = 'degraded';
        svc.degradedSince ||= Date.now();
        if (Date.now() - svc.degradedSince > def.degradedMaxMs) {
          requestRestart(
            svc,
            `still HTTP ${result.status} after ${Math.round(def.degradedMaxMs / 1000)}s (database unreachable?)`,
          );
        }
      } else {
        svc.failStreak += 1;
        const why = result.ok ? `HTTP ${result.status}` : result.error;
        if (svc.failStreak >= def.failThreshold) {
          requestRestart(svc, `unhealthy (${why}) for ${svc.failStreak} checks in a row`);
        } else {
          supLog(`${def.name}: health check failed (${why}) — will re-check`);
        }
      }

      // A service that stays healthy for a few minutes clears its crash backoff.
      if (svc.state === 'running' && svc.healthySince && Date.now() - svc.healthySince > 120_000) {
        svc.crashStreak = 0;
      }
    }
  } finally {
    ticking = false;
  }
}

/** Best-effort early wake-up so restarts don't wait for the next interval tick. */
function scheduleTick(delayMs) {
  const timer = setTimeout(() => {
    tick().catch((err) => supLog(`tick error: ${err.message}`));
  }, delayMs);
  timer.unref?.();
}

function statusPayload() {
  return {
    ok: true,
    supervisorPid: process.pid,
    startedAt: new Date(state.startedAt).toISOString(),
    uptimeSec: Math.round((Date.now() - state.startedAt) / 1000),
    logs: LOG_DIR,
    services: Object.fromEntries(
      state.services.map((svc) => [
        svc.def.name,
        {
          state: svc.state,
          pid: svc.pid,
          port: svc.def.port,
          restarts: Math.max(0, svc.spawns - 1),
          startedAt: svc.bornAt ? new Date(svc.bornAt).toISOString() : null,
          lastProbe: svc.lastProbe
            ? {
                ok: svc.lastProbe.ok,
                status: svc.lastProbe.status ?? null,
                error: svc.lastProbe.error ?? null,
                at: new Date(svc.lastProbe.at).toISOString(),
              }
            : null,
          lastExit: svc.lastExit
            ? { ...svc.lastExit, at: new Date(svc.lastExit.at).toISOString() }
            : null,
        },
      ]),
    ),
  };
}

async function shutdown(reason) {
  if (state.stopping) return;
  state.stopping = true;
  supLog(`supervisor shutting down (${reason})`);
  for (const svc of state.services) {
    const child = svc.child;
    svc.child = null;
    svc.pid = null;
    if (child) killTree(child.pid);
  }
  try {
    state.controlServer?.close();
  } catch {
    /* ignore */
  }
  process.exit(0);
}

function startControlServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const json = (code, payload) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload, null, 2));
      };

      if (req.method === 'GET' && url.pathname === '/status') {
        return json(200, statusPayload());
      }

      if (req.method === 'POST' && url.pathname === '/restart') {
        const only = url.searchParams.get('service');
        const targets = only
          ? state.services.filter((svc) => svc.def.name === only)
          : state.services;
        if (only && targets.length === 0) {
          return json(404, { ok: false, error: `unknown service "${only}"` });
        }
        for (const svc of targets) {
          if (svc.child) requestRestart(svc, 'manual restart via control API');
          else svc.nextStartAt = 0;
        }
        return json(200, { ok: true, restarting: targets.map((svc) => svc.def.name) });
      }

      if (req.method === 'POST' && url.pathname === '/shutdown') {
        json(200, { ok: true });
        setImmediate(() => shutdown('control API'));
        return;
      }

      return json(404, { ok: false, error: 'not found' });
    });
    server.once('error', reject);
    server.listen(CONTROL_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function runSupervisor() {
  ensureDir(LOG_DIR);

  // Bind the control port first: if another supervisor owns it, exit quietly
  // without touching the running services.
  try {
    state.controlServer = await startControlServer();
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      console.log('Railway Ticket stack supervisor is already running.');
      process.exit(0);
    }
    throw err;
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  supLog(`supervisor started (pid ${process.pid}) — API :4000, client :3000 (production)`);

  // Clean any leftover listeners on our ports (old npm run dev, stale child).
  for (const def of SERVICES) await freePort(def.port);
  if (state.stopping) return;

  await tick();
  setInterval(() => {
    tick().catch((err) => supLog(`tick error: ${err.message}`));
  }, TICK_MS);
}

// --- CLI ---------------------------------------------------------------------

async function getStatus() {
  try {
    const res = await fetch(`http://127.0.0.1:${CONTROL_PORT}/status`, {
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function control(method, pathname) {
  const res = await fetch(`http://127.0.0.1:${CONTROL_PORT}${pathname}`, {
    method,
    signal: AbortSignal.timeout(5_000),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, body };
}

function printStatus(st) {
  console.log(`Supervisor : running (pid ${st.supervisorPid}, up ${st.uptimeSec}s)`);
  console.log(`Logs       : ${st.logs}`);
  for (const [name, svc] of Object.entries(st.services)) {
    const probe = svc.lastProbe
      ? svc.lastProbe.ok
        ? `HTTP ${svc.lastProbe.status}`
        : svc.lastProbe.error
      : 'n/a';
    console.log(
      `  ${name.padEnd(7)} : ${svc.state.padEnd(9)} port ${svc.port} pid ${svc.pid ?? '-'} restarts ${svc.restarts} lastCheck ${probe}`,
    );
  }
}

function runBuild() {
  console.log('Building the client (next build)...');
  const res = spawnSync(process.execPath, [NEXT_BIN, 'build'], {
    cwd: path.join(ROOT, 'client'),
    stdio: 'inherit',
  });
  return res.status ?? 1;
}

async function cmdStart() {
  const existing = await getStatus();
  if (existing) {
    console.log('Supervisor already running.');
    printStatus(existing);
    return 0;
  }

  if (!fs.existsSync(CLIENT_BUILD_ID)) {
    console.log('No production client build found — building first...');
    const code = runBuild();
    if (code !== 0) {
      console.error('Client build failed — not starting the stack.');
      return 1;
    }
  }

  const child = spawn(process.execPath, [SCRIPT, 'run'], {
    cwd: ROOT,
    env: process.env,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  let st = null;
  const bootDeadline = Date.now() + 15_000;
  while (Date.now() < bootDeadline) {
    st = await getStatus();
    if (st) break;
    await sleep(300);
  }
  if (!st) {
    console.error(`Supervisor did not answer on 127.0.0.1:${CONTROL_PORT}.`);
    console.error(`Check ${path.join(LOG_DIR, 'supervisor.log')}`);
    return 1;
  }

  console.log(`Supervisor started (pid ${st.supervisorPid}). Waiting for API :4000 + client :3000...`);
  const readyDeadline = Date.now() + 90_000;
  while (Date.now() < readyDeadline) {
    st = await getStatus();
    if (st && st.services.server.state === 'running' && st.services.client.state === 'running') {
      break;
    }
    await sleep(700);
  }
  printStatus(st);
  const ready = st && st.services.server.state === 'running' && st.services.client.state === 'running';
  if (!ready) {
    console.error('Stack did not become fully healthy in time — see the logs above.');
    return 1;
  }
  return 0;
}

async function cmdStop() {
  const st = await getStatus();
  if (st) {
    try {
      await control('POST', '/shutdown');
    } catch {
      /* supervisor may exit before the response completes */
    }
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      if (!(await getStatus())) break;
      await sleep(250);
    }
  } else {
    console.log('Supervisor was not running.');
  }
  for (const def of SERVICES) await freePort(def.port);
  console.log('Stack stopped.');
  return 0;
}

async function cmdStatus() {
  const st = await getStatus();
  if (!st) {
    console.log('Supervisor : NOT running');
    for (const def of SERVICES) {
      const result = await probe({ ...def, healthTimeoutMs: 2_000 });
      console.log(
        `  ${def.name.padEnd(7)} : port ${def.port} — ${result.ok ? `HTTP ${result.status} (unmanaged process)` : result.error}`,
      );
    }
    return 1;
  }
  printStatus(st);
  return 0;
}

async function cmdBuild() {
  const code = runBuild();
  if (code !== 0) {
    console.error('Client build failed.');
    return code || 1;
  }
  console.log('Client build complete.');
  const st = await getStatus();
  if (!st) {
    console.log('Supervisor is not running — run "npm run stack:start" to serve the new build.');
    return 0;
  }
  await control('POST', '/restart?service=client');
  const deadline = Date.now() + 60_000;
  let cur = null;
  while (Date.now() < deadline) {
    await sleep(700);
    cur = await getStatus();
    if (cur && cur.services.client.state === 'running') break;
  }
  printStatus(cur ?? (await getStatus()));
  return cur && cur.services.client.state === 'running' ? 0 : 1;
}

async function cmdInstall() {
  if (!IS_WIN) {
    console.error('Auto-start install is Windows-only; use a systemd unit or cron on this platform.');
    return 1;
  }
  ensureDir(DATA_DIR);
  const vbsPath = path.join(DATA_DIR, 'autostart.vbs');
  const vbs = [
    "' Railway Ticket stack auto-start (generated by scripts/stack.mjs install).",
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run """${process.execPath}"" ""${SCRIPT}"" run", 0, False`,
    '',
  ].join('\r\n');
  fs.writeFileSync(vbsPath, vbs, 'utf8');

  const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
  const command = `"${wscript}" //B //Nologo "${vbsPath}"`;
  const res = spawnSync(
    'reg',
    ['add', REG_RUN_PATH, '/v', REG_RUN_NAME, '/t', 'REG_SZ', '/d', command, '/f'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (res.status !== 0) {
    console.error('Could not write the auto-start registry entry:', (res.stderr || res.stdout || '').trim());
    return 1;
  }
  console.log(`Auto-start installed: ${REG_RUN_PATH}\\${REG_RUN_NAME}`);
  console.log(`  command: ${command}`);
  console.log('  The supervisor will start automatically at every Windows logon.');
  return 0;
}

async function cmdUninstall() {
  if (!IS_WIN) {
    console.error('Auto-start uninstall is Windows-only.');
    return 1;
  }
  const res = spawnSync('reg', ['delete', REG_RUN_PATH, '/v', REG_RUN_NAME, '/f'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  try {
    fs.unlinkSync(path.join(DATA_DIR, 'autostart.vbs'));
  } catch {
    /* not present */
  }
  console.log(res.status === 0 ? 'Auto-start entry removed.' : 'Auto-start entry was not present.');
  return 0;
}

const USAGE = `Railway Ticket stack supervisor

  node scripts/stack.mjs start       start detached supervisor, wait until API :4000 + client :3000 are up
  node scripts/stack.mjs stop        stop supervisor and both services
  node scripts/stack.mjs restart     stop + start
  node scripts/stack.mjs status      show supervisor + service health
  node scripts/stack.mjs build       rebuild the client (next build) then restart it
  node scripts/stack.mjs install     auto-start at Windows logon (HKCU Run + hidden VBS launcher)
  node scripts/stack.mjs uninstall   remove the auto-start entry
  node scripts/stack.mjs run         foreground supervisor (used by the logon launcher)
`;

const [, , command = '', ...args] = process.argv;

switch (command) {
  case 'run':
    await runSupervisor();
    break;
  case 'start':
    process.exit(await cmdStart());
    break;
  case 'stop':
    process.exit(await cmdStop());
    break;
  case 'restart': {
    await cmdStop();
    process.exit(await cmdStart());
    break;
  }
  case 'status':
    process.exit(await cmdStatus());
    break;
  case 'build':
    process.exit(await cmdBuild());
    break;
  case 'install':
    process.exit(await cmdInstall());
    break;
  case 'uninstall':
    process.exit(await cmdUninstall());
    break;
  default:
    console.log(USAGE);
    process.exit(command === '' || command === '--help' || command === '-h' ? 0 : 1);
}
