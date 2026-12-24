#!/usr/bin/env node
/**
 * Deadline-chain sync (owner directive, Dec 23, 2026: a drifted route
 * gets FIXED, not failed).
 *
 * lib/ai/deadline-chain.ts is the single source of truth for the
 * owned-model deadline chain (provider clamp 270s < long-job deadline
 * 285s < maxDuration 300s). In-code deadlines consume its constants
 * directly. A route's `maxDuration` export is platform segment config
 * and must stay a literal in the route file, so this sync rewrites a
 * drifted literal in every 'aligned' manifest route to the chain
 * value (LONG_JOB_MAX_DURATION_SECONDS). Run it after editing the
 * chain or adding an aligned route:
 *
 *   pnpm sync:deadline-chain          # rewrite drifted literals
 *   pnpm check:deadline-chain         # report drift only, exit 1 on drift
 *
 * tests/unit/ai-deadline-chain.test.ts runs the --check mode as a
 * guard that the sync output is applied; this script is the remedy.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHAIN_MODULE = 'lib/ai/deadline-chain.ts';
const MAX_DURATION_EXPORT = /export const maxDuration\s*=\s*(\d+)/;

/** Extract the three chain constants from the deadline-chain module. */
export function extractChainValues(chainSource) {
  const read = (name) => {
    const match = chainSource.match(new RegExp(`export const ${name} = ([\\d_]+)`));
    if (!match) throw new Error(`sync-deadline-chain: ${name} not found in ${CHAIN_MODULE}`);
    return Number(match[1].replace(/_/g, ''));
  };
  return {
    providerClampMs: read('OWNED_PROVIDER_CLAMP_MS'),
    longJobDeadlineMs: read('LONG_JOB_DEADLINE_MS'),
    longJobMaxDurationSeconds: read('LONG_JOB_MAX_DURATION_SECONDS'),
  };
}

/**
 * Extract the sync targets from the manifest: entries whose
 * disposition is 'aligned' and which declare a maxDuration. Each
 * manifest entry block ends with a closing `},` at two-space indent.
 */
export function extractAlignedTargets(chainSource) {
  const targets = [];
  const blockPattern = /route: '([^']+)'([\s\S]*?)\n  \},/g;
  let match;
  while ((match = blockPattern.exec(chainSource)) !== null) {
    const [, route, block] = match;
    const disposition = block.match(/disposition: '([^']+)'/)?.[1] ?? null;
    const maxDurationRaw = block.match(/maxDurationSeconds: (\d+|null)/)?.[1] ?? null;
    if (disposition === 'aligned' && maxDurationRaw !== null && maxDurationRaw !== 'null') {
      targets.push({ route, maxDurationSeconds: Number(maxDurationRaw) });
    }
  }
  return targets;
}

/**
 * Plan the sync against a root directory: one entry per aligned route
 * whose committed maxDuration literal differs from the chain value
 * (or is missing where the manifest declares one).
 */
export function planDeadlineSync(rootDir) {
  const chainSource = readFileSync(path.join(rootDir, CHAIN_MODULE), 'utf8');
  const chain = extractChainValues(chainSource);
  const targets = extractAlignedTargets(chainSource);
  const changes = [];
  for (const target of targets) {
    const file = path.join(rootDir, target.route);
    if (!existsSync(file)) {
      changes.push({ route: target.route, problem: 'route file missing' });
      continue;
    }
    const source = readFileSync(file, 'utf8');
    const current = source.match(MAX_DURATION_EXPORT)?.[1] ?? null;
    if (current === null) {
      changes.push({ route: target.route, problem: 'maxDuration export missing' });
    } else if (Number(current) !== chain.longJobMaxDurationSeconds) {
      changes.push({
        route: target.route,
        from: Number(current),
        to: chain.longJobMaxDurationSeconds,
      });
    }
  }
  return { chain, targets, changes };
}

/** Apply the plan: rewrite each drifted maxDuration literal in place. */
export function applyDeadlineSync(rootDir, plan) {
  const applied = [];
  for (const change of plan.changes) {
    if (change.problem) continue;
    const file = path.join(rootDir, change.route);
    const source = readFileSync(file, 'utf8');
    const next = source.replace(
      MAX_DURATION_EXPORT,
      `export const maxDuration = ${change.to}`,
    );
    if (next !== source) {
      writeFileSync(file, next);
      applied.push(change);
    }
  }
  return applied;
}

function main(argv) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const checkOnly = argv.includes('--check');
  const plan = planDeadlineSync(rootDir);
  const problems = plan.changes.filter((change) => change.problem);
  const drift = plan.changes.filter((change) => !change.problem);

  for (const problem of problems) {
    console.error(`sync-deadline-chain: ${problem.route}: ${problem.problem} (fix the manifest entry or the route; the sync cannot rewrite this)`);
  }
  if (checkOnly) {
    for (const change of drift) {
      console.error(`sync-deadline-chain: ${change.route}: maxDuration ${change.from} != chain ${change.to} — run \`pnpm sync:deadline-chain\` to fix`);
    }
    if (plan.changes.length === 0) {
      console.log(
        `deadline chain in sync: ${plan.targets.length} aligned routes at maxDuration ${plan.chain.longJobMaxDurationSeconds}s (clamp ${plan.chain.providerClampMs}ms < deadline ${plan.chain.longJobDeadlineMs}ms < maxDuration ${plan.chain.longJobMaxDurationSeconds * 1000}ms)`,
      );
      return 0;
    }
    return 1;
  }

  const applied = applyDeadlineSync(rootDir, plan);
  for (const change of applied) {
    console.log(`sync-deadline-chain: ${change.route}: maxDuration ${change.from} -> ${change.to}`);
  }
  if (applied.length === 0 && problems.length === 0) {
    console.log(
      `deadline chain in sync: ${plan.targets.length} aligned routes already at maxDuration ${plan.chain.longJobMaxDurationSeconds}s`,
    );
  }
  return problems.length ? 1 : 0;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exit(main(process.argv.slice(2)));
}
