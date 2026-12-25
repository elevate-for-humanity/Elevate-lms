#!/usr/bin/env node
/**
 * Local runner for the production bookkeeping workbook persistence spec.
 *
 * Until now this verification could only run inside GitHub Actions: the
 * fixture provisioner (scripts/qa/provision-learner-program-holder-e2e.mjs,
 * action `provision-bookkeeping`) and the spec both need the production
 * SUPABASE_SERVICE_ROLE_KEY, which existed only as a CI secret. This runner
 * mirrors the `bookkeeping-acceptance` job of
 * .github/workflows/deploy-google-lms-trigger.yml step for step —
 * confirm serving revision → provision the disposable learner → run the
 * spec → always clean up — but sources the key from a protected local env
 * file so the whole verification runs from this machine with one command:
 *
 *   node scripts/qa/run-bookkeeping-workbook-local.mjs [--project <name>]
 *
 * Credentials come ONLY from the env file (default
 * ~/workspace/.secrets/qa.env, override with --env-file <path> or
 * QA_LOCAL_ENV_FILE). Secret values are never printed: child output is
 * streamed through a filter that redacts the provisioner's ::add-mask::
 * line (which carries the generated disposable password), and this script
 * only ever reports variable NAMES, never values.
 *
 * If a required value is missing, the runner refuses to run and names
 * exactly what is missing. Nothing is provisioned, nothing is contacted
 * beyond the public LMS health endpoint.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LMS_ORIGIN = 'https://lms.elevateforhumanity.org';
// The spec hard-asserts this exact project URL; it is a public value
// (it ships in the client bundle and in the spec source), not a secret.
const PRODUCTION_SUPABASE_URL = 'https://cuxzzpsyufcewtmicszk.supabase.co';
const PROJECT_INDEX = { 'desktop-chrome': 0, 'android-chrome': 1, 'iphone-webkit': 2 };
const EVIDENCE_DIR = path.join(homedir(), 'workspace', 'local-qa-20261224', 'evidence');

function parseArgs(argv) {
  const args = { project: 'desktop-chrome', envFile: process.env.QA_LOCAL_ENV_FILE || '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--project') args.project = argv[++i] || '';
    else if (argv[i] === '--env-file') args.envFile = argv[++i] || '';
    else if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

/** Parse a KEY=VALUE env file without executing it. Values are never logged. */
function loadEnvFile(file) {
  const values = {};
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

function looksLikePlaceholder(value) {
  const v = value.toLowerCase();
  return (
    v.length < 40 ||
    v.includes('placeholder') ||
    v.includes('example') ||
    v.includes('your-') ||
    v.includes('your_') ||
    v.includes('xxxxx')
  );
}

/** Run a child, streaming stdout through the ::add-mask:: redaction filter. */
function runStep(label, command, args, env) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'inherit'] });
    let pending = '';
    child.stdout.on('data', (chunk) => {
      pending += chunk.toString('utf8');
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        process.stdout.write(line.startsWith('::add-mask::') ? '::add-mask::[redacted]\n' : `${line}\n`);
      }
    });
    child.on('error', (error) => {
      process.stderr.write(`[local-qa] ${label} could not start: ${error.message}\n`);
      resolve(127);
    });
    child.on('close', (code) => {
      if (pending) process.stdout.write(pending.startsWith('::add-mask::') ? '::add-mask::[redacted]\n' : pending);
      resolve(code ?? 1);
    });
  });
}

function findEvidence(outputDir) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'bookkeeping-persistence.json') found.push(full);
    }
  };
  if (existsSync(outputDir)) walk(outputDir);
  return found;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write('Usage: node scripts/qa/run-bookkeeping-workbook-local.mjs [--project desktop-chrome|android-chrome|iphone-webkit] [--env-file <path>]\n');
    return;
  }
  if (!(args.project in PROJECT_INDEX)) {
    process.stderr.write(`[local-qa] --project must be one of: ${Object.keys(PROJECT_INDEX).join(', ')}\n`);
    process.exit(2);
  }
  const envFile = args.envFile
    ? path.resolve(args.envFile)
    : path.join(homedir(), 'workspace', '.secrets', 'qa.env');

  // --- Credential gate: refuse, naming exactly what is missing. ----------
  const missing = [];
  let fileValues = {};
  if (!existsSync(envFile)) {
    process.stderr.write(`[local-qa] REFUSING TO RUN: env file not found at ${envFile}\n`);
    process.stderr.write('[local-qa] Missing values: SUPABASE_SERVICE_ROLE_KEY\n');
    process.exit(2);
  }
  const mode = statSync(envFile).mode & 0o777;
  if (mode & 0o077) {
    process.stderr.write(
      `[local-qa] REFUSING TO RUN: ${envFile} is mode ${mode.toString(8)} — it must not be group/world readable. Fix: chmod 600 ${envFile}\n`,
    );
    process.exit(2);
  }
  fileValues = loadEnvFile(envFile);
  const serviceRoleKey = fileValues.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!serviceRoleKey || looksLikePlaceholder(serviceRoleKey)) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  const supabaseUrl = fileValues.NEXT_PUBLIC_SUPABASE_URL || PRODUCTION_SUPABASE_URL;
  if (supabaseUrl.replace(/\/$/, '') !== PRODUCTION_SUPABASE_URL) {
    process.stderr.write(
      `[local-qa] REFUSING TO RUN: NEXT_PUBLIC_SUPABASE_URL in ${envFile} does not name the production project the spec verifies. No value was printed.\n`,
    );
    process.exit(2);
  }
  if (missing.length) {
    process.stderr.write(`[local-qa] REFUSING TO RUN: missing required value(s) in ${envFile}: ${missing.join(', ')}\n`);
    process.exit(2);
  }

  // Dependencies must already be installed (one-time: pnpm install --frozen-lockfile).
  const playwrightBin = path.join(repoRoot, 'node_modules', '.bin', 'playwright');
  if (!existsSync(playwrightBin)) {
    process.stderr.write('[local-qa] REFUSING TO RUN: node_modules not installed in this worktree. One-time setup: npx --yes pnpm@10.28.2 install --frozen-lockfile --strict-peer-dependencies=false\n');
    process.exit(4);
  }

  // --- Confirm the serving revision (mirrors the CI step). --------------
  let expectedSha;
  try {
    const response = await fetch(`${LMS_ORIGIN}/api/health`, { signal: AbortSignal.timeout(15_000) });
    const health = await response.json();
    if (!response.ok || health.service !== 'lms' || health.ready !== true || !/^[a-f0-9]{40}$/.test(health.commit || '')) {
      throw new Error('unexpected health payload');
    }
    expectedSha = health.commit;
  } catch {
    process.stderr.write('[local-qa] REFUSING TO RUN: production LMS health check did not confirm a ready lms service with a full commit SHA.\n');
    process.exit(3);
  }

  const runId = `${Math.floor(Date.now() / 1000)}-1-${PROJECT_INDEX[args.project]}-bookkeeping`;
  const runDir = path.join(tmpdir(), `bookkeeping-local-qa-${runId}`);
  mkdirSync(runDir, { recursive: true });
  const statePath = path.join(runDir, '.qa-bookkeeping-fixture.json');
  const outputDir = path.join(runDir, 'test-results');
  const childEnv = {
    ...process.env,
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_SUPABASE_URL,
    QA_BOOKKEEPING_ACCEPTANCE: '1',
    QA_E2E_ALLOW_PRODUCTION_DISPOSABLES: '1',
    QA_PORTAL_E2E_RUN_ID: runId,
    QA_BOOKKEEPING_PROJECT: args.project,
    QA_PORTAL_E2E_STATE_PATH: statePath,
    PLAYWRIGHT_APPS: 'lms',
    PLAYWRIGHT_LMS_URL: LMS_ORIGIN,
    EXPECTED_LMS_SHA: expectedSha,
  };

  process.stdout.write(`[local-qa] run ${runId} · project ${args.project} · production LMS at ${expectedSha}\n`);
  let exitCode = 1;
  let stage = 'provision';
  try {
    const provisionCode = await runStep('provision', process.execPath,
      ['scripts/qa/provision-learner-program-holder-e2e.mjs', 'provision-bookkeeping'], childEnv);
    if (provisionCode !== 0) {
      process.stderr.write(`[local-qa] Provisioning failed (exit ${provisionCode}).\n`);
      exitCode = provisionCode;
    } else {
      stage = 'spec';
      exitCode = await runStep('spec', playwrightBin,
        ['test', 'tests/e2e/bookkeeping-workbook-persistence.spec.ts',
          `--project=${args.project}`, '--workers=1', '--retries=0', '--trace=off',
          '--reporter=line', `--output=${outputDir}`], childEnv);
    }
  } finally {
    // Mirror CI: whenever a fixture state exists, remove the exact
    // disposable response + enrollment, then delete the state file (it
    // holds the generated disposable password).
    if (existsSync(statePath)) {
      const cleanupCode = await runStep('cleanup', process.execPath,
        ['scripts/qa/provision-learner-program-holder-e2e.mjs', 'cleanup'], childEnv);
      if (cleanupCode !== 0) {
        process.stderr.write(`[local-qa] WARNING: fixture cleanup exited ${cleanupCode}; state kept at ${statePath} for manual recovery.\n`);
        if (exitCode === 0) exitCode = cleanupCode;
      } else {
        rmSync(statePath, { force: true });
      }
    }
  }

  for (const evidence of findEvidence(outputDir)) {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const dest = path.join(EVIDENCE_DIR, `${runId}-${args.project}.json`);
    copyFileSync(evidence, dest);
    process.stdout.write(`[local-qa] evidence: ${dest}\n`);
  }

  if (exitCode === 0) {
    process.stdout.write(`[local-qa] WORKBOOK VERDICT: PASS — the spec completed its save, sign-out and re-sign-in persistence assertions against production (run ${runId}, LMS ${expectedSha}).\n`);
  } else {
    process.stdout.write(`[local-qa] WORKBOOK VERDICT: FAIL — stage "${stage}" exited ${exitCode} (run ${runId}). The streamed output above shows exactly where it stopped.\n`);
  }
  process.exit(exitCode);
}

main().catch((error) => {
  process.stderr.write(`[local-qa] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
