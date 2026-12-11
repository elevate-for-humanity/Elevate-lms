import test from 'node:test';
import assert from 'node:assert/strict';
import {
  plannerProgressGate,
  verifiedApplicationReadCount,
  MAX_VERIFIED_READS_BEFORE_WRITE,
  MAX_FORCED_WRITE_TURNS,
  PARIS_PLANNER_NO_WRITE_PROGRESS,
} from '../../lib/devstudio/paris-action-loop.mjs';

// PARIS end-to-end 2026-12-11: repair 1e2ff83c burned 38 of 40 turns
// with writes=0 reading file after file; the advisory constraint text
// never changed the reachable action set. The gate must close
// inspection deterministically and settle instead of burning MAX_TURNS.
const excerpt = (path) => ({path, sha: 'a'.repeat(40), excerpt: 'verified source'});
const reads = (count) => Array.from({length: count}, (_, i) => excerpt(`lib/source-${i}.ts`));

test('inspection stays open below the verified-read cap', () => {
  const gate = plannerProgressGate({
    writes: 0,
    verifiedSourceExcerpts: reads(MAX_VERIFIED_READS_BEFORE_WRITE - 1),
    forcedWriteTurns: 0,
    actionType: 'read',
  });
  assert.equal(gate.decision, 'inspect');
});

test('at the cap with zero writes, inspection is force-write, not executed', () => {
  for (const actionType of ['search', 'list', 'read', 'workflow_log']) {
    const gate = plannerProgressGate({
      writes: 0,
      verifiedSourceExcerpts: reads(MAX_VERIFIED_READS_BEFORE_WRITE),
      forcedWriteTurns: 0,
      actionType,
    });
    assert.equal(gate.decision, 'force-write', actionType);
    assert.equal(gate.verifiedReads, MAX_VERIFIED_READS_BEFORE_WRITE);
  }
});

test('forced turns exhausted with zero writes settles with the distinct reason', () => {
  const gate = plannerProgressGate({
    writes: 0,
    verifiedSourceExcerpts: reads(MAX_VERIFIED_READS_BEFORE_WRITE),
    forcedWriteTurns: MAX_FORCED_WRITE_TURNS,
    actionType: 'read',
  });
  assert.equal(gate.decision, 'settle');
  assert.equal(PARIS_PLANNER_NO_WRITE_PROGRESS, 'PARIS_PLANNER_NO_WRITE_PROGRESS');
});

test('write and complete actions are never gated', () => {
  for (const actionType of ['replace', 'create', 'complete']) {
    const gate = plannerProgressGate({
      writes: 0,
      verifiedSourceExcerpts: reads(MAX_VERIFIED_READS_BEFORE_WRITE + 4),
      forcedWriteTurns: MAX_FORCED_WRITE_TURNS,
      actionType,
    });
    assert.equal(gate.decision, 'inspect', actionType);
  }
});

test('a repair that has written is never gated', () => {
  const gate = plannerProgressGate({
    writes: 1,
    verifiedSourceExcerpts: reads(MAX_VERIFIED_READS_BEFORE_WRITE + 4),
    forcedWriteTurns: MAX_FORCED_WRITE_TURNS,
    actionType: 'read',
  });
  assert.equal(gate.decision, 'inspect');
});

test('only distinct verified application reads count toward the cap', () => {
  const excerpts = [
    excerpt('lib/a.ts'),
    excerpt('lib/a.ts'),
    excerpt('tests/unit/a.test.ts'),
    {path: 'lib/b.ts', sha: 'not-a-sha', excerpt: 'source'},
    {path: 'lib/c.ts', sha: 'b'.repeat(40), excerpt: ''},
    null,
    'garbage',
  ];
  assert.equal(verifiedApplicationReadCount(excerpts), 1);
  assert.equal(verifiedApplicationReadCount(undefined), 0);
});
