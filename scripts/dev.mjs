// Root convenience runner: starts the API (:4000) and web client (:3000) in
// one console. Ctrl+C stops both (Windows delivers the event to the whole
// console group); if one process exits on its own, the other is stopped too.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const targets = [
  ['server', 'railway-server'],
  ['client', 'railway-client'],
];

let stopping = false;
const running = [];

function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    // npm.cmd wraps node; kill the whole tree, not just the wrapper.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      .on('error', () => {});
  } else {
    child.kill('SIGTERM');
  }
}

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const { child } of running) killTree(child);
  process.exitCode = code;
}

console.log('[dev] starting server (:4000) + client (:3000) — Ctrl+C stops both');

for (const [name, dir] of targets) {
  const opts = { cwd: path.join(root, dir), stdio: 'inherit' };
  // With shell:true pass one command string (avoids Node's DEP0190 warning);
  // cwd is an option, so the space in the project path never goes through the shell.
  const child = process.platform === 'win32'
    ? spawn('npm run dev', { ...opts, shell: true })
    : spawn('npm', ['run', 'dev'], opts);
  child.on('error', (err) => {
    console.error(`[dev] failed to start ${name}: ${err.message}`);
    stopAll(1);
  });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.log(`\n[dev] ${name} exited (${signal ?? code}) — stopping the other process.`);
    stopAll(code ?? 1);
  });
  running.push({ name, child });
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
