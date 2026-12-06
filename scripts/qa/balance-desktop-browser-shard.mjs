import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// These two whole files took roughly seven minutes together on the longest
// lane. All other tests, including new files, retain Playwright's allocation.
const movedFiles = new Set(['admin-portal-proof.spec.ts', 'program-holder.spec.ts']);
const receivingLane = 2;
const require = createRequire(import.meta.url);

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
  const selected = new Set([...native].filter(([, file]) => !movedFiles.has(file)).map(([test]) => test));
  if (lane === receivingLane) {
    const moved = collect([...movedFiles].map(file => `${file.replaceAll('.', '\\.')}$`));
    const seen = new Set(moved.values());
    if (seen.size !== movedFiles.size || [...seen].some(file => !movedFiles.has(file))) {
      throw new Error('Could not verify both reassigned desktop browser files');
    }
    for (const test of moved.keys()) selected.add(test);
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
