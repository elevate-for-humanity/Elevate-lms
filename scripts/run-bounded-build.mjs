import { mkdirSync, statfsSync, mkdtempSync, readdirSync, lstatSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { boundedBuildEnvironment, buildMemoryLimitBytes, childExitStatus } from './build-memory-policy.mjs';

export function verifyBuildDisk({ availableBytes, requiredBytes = 4 * 1024 ** 3 }) {
  if (!Number.isFinite(availableBytes) || availableBytes < requiredBytes) {
    throw Error(`Build disk has ${Math.max(0, Math.floor(availableBytes / 1024 ** 2))} MiB available; at least ${requiredBytes / 1024 ** 3} GiB is required. Clear completed local build outputs before retrying.`);
  }
}

const tempOwner = 'elevate-build-temporary-v1';
const tempMarker = '.elevate-temporary-owner.json';
function ownedTemporaryDirectory(path) {
  try {
    return lstatSync(path).isDirectory() && !lstatSync(path).isSymbolicLink() &&
      JSON.parse(readFileSync(join(path, tempMarker), 'utf8')).owner === tempOwner;
  } catch { return false; }
}

// Call only after the build slot is held. Nested children share their parent's
// task directory; they never collect or delete the parent's active workspace.
export function createBuildTemporaryDirectory(root, inheritedPath) {
  if (inheritedPath && ownedTemporaryDirectory(inheritedPath))
    return { path: inheritedPath, cleanup() {} };
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(root)) {
    const previous = join(root, name);
    if (/^job-[A-Za-z0-9]+$/.test(name) && ownedTemporaryDirectory(previous))
      rmSync(previous, { recursive: true, force: true });
  }
  const path = mkdtempSync(join(root, 'job-'));
  writeFileSync(join(path, tempMarker), JSON.stringify({ owner: tempOwner, createdAt: new Date().toISOString() }), { mode: 0o600 });
  return { path, cleanup() {
    if (ownedTemporaryDirectory(path)) rmSync(path, { recursive: true, force: true });
  } };
}

export function runBoundedBuild(argv = process.argv.slice(2)) {
  const args = [...argv];
  const validation = args[0] === '--validation';
  if (validation) args.shift();
  const explicitInsideSlot = args[0] === '--inside-slot';
  const inheritedSlot = process.env.ELEVATE_BUILD_SLOT_HELD === '1' && ownedTemporaryDirectory(process.env.ELEVATE_BUILD_TEMP);
  const insideSlot = explicitInsideSlot;
  if (explicitInsideSlot || args[0] === '--') args.shift();
  if (!args.length) throw new Error('A build or validation command is required.');
  let child;
  let temporary;
  const cleanupTemporary = () => {
    try { temporary?.cleanup(); }
    catch (error) { console.error(`Temporary cleanup failed: ${error.message}`); process.exitCode = 1; }
  };
  if (insideSlot) {
    const disk = statfsSync(process.cwd());
    verifyBuildDisk({ availableBytes: disk.bavail * disk.bsize,
      ...(validation ? { requiredBytes: 512 * 1024 ** 2 } : {}) });
    console.log('[build-memory] shared validation slot acquired; disk capacity verified');
    const pool = createHash('sha256').update(process.env.ELEVATE_BUILD_LOCK_DIRECTORY || '/tmp/elevate-build-locks').digest('hex').slice(0, 16);
    temporary = createBuildTemporaryDirectory(join(dirname(fileURLToPath(import.meta.url)), '..', 'tmp', 'elevate-jobs', pool), process.env.ELEVATE_BUILD_TEMP);
    child = spawn(args[0], args.slice(1), { env: { ...process.env, TMPDIR: temporary.path, TMP: temporary.path, TEMP: temporary.path, ELEVATE_BUILD_TEMP: temporary.path, ELEVATE_BUILD_SLOT_HELD: '1' }, stdio: 'inherit' });
  } else {
    // Job-local TMPDIR must not create a second admission lock.
    const depth = inheritedSlot ? Number(process.env.ELEVATE_BUILD_DEPTH || 0) + 1 : 0;
    if (!Number.isSafeInteger(depth) || depth < 0) throw Error('Invalid build nesting depth');
    const directory = inheritedSlot ? process.env.ELEVATE_BUILD_TEMP : (process.env.ELEVATE_BUILD_LOCK_DIRECTORY || '/tmp/elevate-build-locks');
    mkdirSync(directory, { recursive: true });
    const budget = boundedBuildEnvironment(process.env, buildMemoryLimitBytes());
    console.log(`[build-memory] container=${budget.memoryMiB}MiB heap=${budget.heapMiB}MiB; waiting for ${inheritedSlot ? 'nested validation' : 'the shared build/validation'} slot`);
    // Kernel ownership survives PID namespaces and releases on crashes. The
    // same script runs under flock so Docker needs no additional copied helper.
    child = spawn('flock', ['--exclusive', '--timeout', '1800', '--conflict-exit-code', '75',
      join(directory, inheritedSlot ? `nested-${depth}.lock` : 'memory-intensive.lock'), process.execPath, fileURLToPath(import.meta.url), ...(validation ? ['--validation'] : []), '--inside-slot', ...args],
    { env: { ...budget.env, ELEVATE_BUILD_DEPTH: String(depth) }, stdio: 'inherit', detached: true });
  }
  const forward = signal => {
    try { process.kill(insideSlot ? child.pid : -child.pid, signal); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  const interrupt = () => forward('SIGINT');
  const terminate = () => forward('SIGTERM');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  child.once('error', error => {
    cleanupTemporary();
    console.error(error.code === 'ENOENT' ? 'Build command or flock is unavailable; validation did not run.' : error.message);
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
    if (!insideSlot && code === 75) console.error('Build admission timed out after 30 minutes; another build or validation still owns the slot.');
    process.exitCode = childExitStatus(code, signal);
    cleanupTemporary();
  });
  return child;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { runBoundedBuild(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
