import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCollection, prepareDesktopShard } from '../../scripts/qa/balance-desktop-browser-shard.mjs';

const row = file => `[desktop-chrome] › ${file}:10:1 › saves and restores`;
const collection = names => new Map(names.map(name => [row(name), name]));
const moved = ['program-holder.spec.ts', 'admin-portal-proof.spec.ts'];
function tempList(t) {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-test-list-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'cases.txt');
}

test('rejects truncated, ambiguous, empty and unrecognized Playwright output', () => {
  const entry = '  ' + row('sample.spec.ts');
  const example = `${entry}\nTotal: 1 test in 1 file\n`;
  assert.deepEqual(parseCollection(example), collection(['sample.spec.ts']));
  for (const broken of ['', 'Total: 0 tests in 0 files', entry, example + example,
    `${entry}\nTotal: 2 tests in 1 file`, `[tablet] › example\nTotal: 1 test in 1 file`]) {
    assert.throws(() => parseCollection(broken));
  }
});

test('every case appears once when lane two workload is shared with lanes three and four', t => {
  const original = [
    [moved[1], 'first.spec.ts'],
    ['second.spec.ts', 'another.spec.ts', 'fourth.spec.ts', 'more.spec.ts', moved[0]],
    ['third.spec.ts'],
    ['future.spec.ts'],
  ];
  const verified = [];
  for (const index of original.keys()) {
    const path = tempList(t);
    const count = prepareDesktopShard(index + 1, path, args => {
      if (args[0] === '--test-list') {
        const entries = readFileSync(args[1], 'utf8').trim().split('\n');
        verified.push(entries);
        return new Map(entries.map(entry => [entry, '']));
      }
      const shard = /^--shard=([1-4])\/4$/.exec(args[0]);
      if (shard) return collection(original[Number(shard[1]) - 1]);
      return collection(moved);
    });
    assert.equal(count, verified[index].length);
  }
  assert.deepEqual(verified.flat().sort(), original.flat().map(row).sort());
  assert.deepEqual(verified[1].sort(), ['another.spec.ts', 'second.spec.ts'].map(row).sort());
  assert.deepEqual(verified[2].sort(), ['third.spec.ts', 'fourth.spec.ts', moved[0]].map(row).sort());
  assert.deepEqual(verified[3].sort(), ['future.spec.ts', 'more.spec.ts', moved[1]].map(row).sort());
});

test('all tests in a serial spec stay on the same lane', t => {
  const second = collection(['light-a.spec.ts', 'light-b.spec.ts', 'light-c.spec.ts', 'serial.spec.ts']);
  const followup = row('serial.spec.ts').replace('saves and restores', 'updates the same fixture');
  second.set(followup, 'serial.spec.ts');
  const path = tempList(t);
  prepareDesktopShard(2, path, args => {
    if (args[0] === '--test-list') {
      return new Map(readFileSync(args[1], 'utf8').trim().split('\n').map(entry => [entry, '']));
    }
    return second;
  });
  const manifest = readFileSync(path, 'utf8');
  assert.ok(manifest.includes(row('serial.spec.ts')));
  assert.ok(manifest.includes(followup));
});

test('unverified round-trip, missing targeted files and empty lanes never pass', t => {
  assert.throws(() => prepareDesktopShard(1, tempList(t), args =>
    collection([args[0] === '--test-list' ? 'unexpected.spec.ts' : 'before.spec.ts'])), /round-trip/);
  assert.throws(() => prepareDesktopShard(3, tempList(t), () => collection([moved[0]])), /both reassigned/);
  assert.throws(() => prepareDesktopShard(2, tempList(t), () => collection(moved)), /empty/);
  assert.throws(() => prepareDesktopShard(5, tempList(t), () => new Map()), /Invalid/);
});
