import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Keep the two large portal suites off the shard that twice lost its runner
// before publishing results. Move whole files so serial suites stay intact.
const portalLanes = new Map([['program-holder.spec.ts', 3], ['admin-portal-proof.spec.ts', 4]]);
const require = createRequire(import.meta.url);

function distributeSecondShard(cases) {
  const counts = new Map();
  for (const file of cases.values()) {
    if (!portalLanes.has(file)) counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  const loads = [
    { lane: 2, assigned: 0, share: 2 },
    { lane: 3, assigned: 0, share: 1 },
    { lane: 4, assigned: 0, share: 1 },
  ];
  const destinations = new Map();
  for (const [file, count] of [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))) {
    const target = loads.reduce((best, lane) =>
      lane.assigned / lane.share < best.assigned / best.share ? lane : best);
    destinations.set(file, target.lane);
    target.assigned += count;
  }
  return destinations;
}

export function parseCollection(output) {
  const lines = output.split(/\r?\n/);
  const totals = lines.filter(line => /^Total: /.test(line));
  const count = totals[0]?.match(/^Total: (\d+) tests? in \d+ files?$/)?.[1];
  const cases = new Map();
  for (const line of lines) {
    if (!line.trimStart().startsWith('[desktop-chrome]')) continue;
    const selection = line.trim();
    const match = /^\[desktop-chrome\] › (.+?):\d+:\d+ › .+$/.exec(selection);
    if (!match || cases.has(selection)) throw new Error('Ambiguous desktop browser test collection');
    cases.set(selection, match[1]);
  }
  if (totals.length !== 1 || !count || Number(count) !== cases.size || cases.size === 0) {
    throw new Error('Incomplete desktop browser test collection');
  }
  return cases;
}

export function prepareDesktopShard(lane, outputPath, collect) {
  if (!Number.isInteger(lane) || lane < 1 || lane > 4 || !outputPath) throw new Error('Invalid desktop shard');
  const native = collect([`--shard=${lane}/4`]);
  const selected = new Set(lane === 2 ? [] : [...native].filter(([, file]) => !portalLanes.has(file)).map(([test]) => test));
  if (lane >= 2) {
    const second = lane === 2 ? native : collect(['--shard=2/4']);
    const destinations = distributeSecondShard(second);
    for (const [test, file] of second) {
      if (destinations.get(file) === lane) selected.add(test);
    }
  }
  if (lane === 3 || lane === 4) {
    const moved = collect([...portalLanes.keys()].map(file => `${file.replaceAll('.', '\\.')}$`));
    const seen = new Set(moved.values());
    if (seen.size !== portalLanes.size || [...seen].some(file => !portalLanes.has(file))) {
      throw new Error('Could not verify both reassigned desktop browser files');
    }
    for (const [test, file] of moved) {
      if (portalLanes.get(file) === lane) selected.add(test);
    }
  }
  if (!selected.size) throw new Error('Desktop browser shard would be empty');
  writeFileSync(outputPath, [...selected].join('\n') + '\n', { flag: 'wx' });
  // Playwright interprets the list it will run. Verify exact membership before
  // allowing a partial list or a parsing change to certify this lane.
  const verified = collect(['--test-list', outputPath]);
  if (verified.size !== selected.size || [...selected].some(test => !verified.has(test))) {
    throw new Error('Desktop browser shard did not round-trip through Playwright');
  }
  return selected.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const deadline = process.env.QA_DESKTOP_BODY_DEADLINE;
  const collect = args => {
    const timeout = deadline === undefined ? 60_000 : Math.min(60_000, Number(deadline) * 1000 - Date.now());
    if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new Error('Desktop browser collection exceeded its budget');
    return parseCollection(execFileSync(process.execPath, [
      require.resolve('@playwright/test/cli'), 'test', '--project=desktop-chrome',
      '--grep-invert', 'registered-apprenticeship-authenticated', '--list', '--reporter=list', ...args,
    ], { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, FORCE_COLOR: '0' } }));
  };
  const count = prepareDesktopShard(Number(process.argv[2]), process.argv[3], collect);
  console.log(`Verified ${count} desktop browser cases for shard ${process.argv[2]}/4`);
}
