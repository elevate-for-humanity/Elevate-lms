import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attemptKey,
  initialAttemptLedger,
  normalizeAttemptLedger,
  recordRefusedAttempt,
  refusedAttemptDecision,
  strategyRotationFor,
  summarizeRefusedAttempts,
  PROHIBITED_EDIT_ESCALATE_AFTER,
} from '../../lib/devstudio/paris-attempt-ledger.mjs';

// Defect (2026-12-10): a planner edit refused by a safeguard (protected
// path / policy denial) was not recorded anywhere the planner loop could
// learn from. The replace branch re-read the file through readFile(),
// whose "Repository path is not allowed" throw escaped the loop as a
// generic 500, and the task-level retry re-proposed the same prohibited
// edit. The attempt ledger records every refusal, rotates the strategy
// on each repeat, and hard-stops with escalation after a bounded number
// of identical refused edits. It never changes the refusal itself.

const PROTECTED_REPLACE = {
  type: 'replace',
  path: 'lib/devstudio/github-token.ts',
  old: 'const token = load();',
  replacement: 'const token = load(true);',
};

test('attempt identity: replace keys on path + normalized old block, not replacement text', () => {
  const a = attemptKey(PROTECTED_REPLACE);
  const b = attemptKey({...PROTECTED_REPLACE, replacement: 'something else entirely'});
  assert.equal(a, b);
  assert.notEqual(attemptKey({...PROTECTED_REPLACE, old: 'different block'}), a);
  assert.notEqual(attemptKey({...PROTECTED_REPLACE, path: 'lib/other.ts'}), a);
});

test('attempt identity: create keys on path + content; non-write actions have no key', () => {
  const create = {type: 'create', path: '.env.local', content: 'SECRET=1'};
  assert.equal(attemptKey(create), attemptKey({...create}));
  assert.notEqual(attemptKey({...create, content: 'SECRET=2'}), attemptKey(create));
  assert.equal(attemptKey({type: 'read', path: 'lib/x.ts'}), null);
  assert.equal(attemptKey(null), null);
});

test('refused edits escalate: rotate, rotate, then hard stop', () => {
  let ledger = initialAttemptLedger();
  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    const decision = refusedAttemptDecision(ledger, PROTECTED_REPLACE);
    seen.push(decision.decision);
    if (decision.decision === 'escalate') break;
    ledger = recordRefusedAttempt(ledger, {
      action: PROTECTED_REPLACE, reason: 'Repository path is not allowed.',
      reasonClass: 'DENIED_PROTECTED', at: '2026-12-10T00:00:00.000Z',
    });
  }
  assert.deepEqual(seen, ['rotate', 'rotate', 'escalate']);
  assert.equal(PROHIBITED_EDIT_ESCALATE_AFTER, 2);
  // The loop terminated: no fourth execution/feedback cycle occurred.
  assert.equal(summarizeRefusedAttempts(ledger).length, 1);
  assert.equal(summarizeRefusedAttempts(ledger)[0].refusals, 2);
});

test('strategy rotation changes approach on every repeat and never relaxes the refusal', () => {
  const first = strategyRotationFor(0);
  const second = strategyRotationFor(1);
  assert.notEqual(first, second);
  for (const directive of [first, second]) {
    assert.match(directive, /protected|prohibited/i);
    assert.doesNotMatch(directive, /relax|bypass|ignore the refusal|reclassif/i);
  }
  assert.match(first, /decompos|new .*file|different file/i);
  assert.match(second, /caller|entry point|tool path|wire/i);
});

test('a different edit is a different ledger entry and is not escalated by another edit\u2019s refusals', () => {
  let ledger = initialAttemptLedger();
  for (let i = 0; i < 2; i += 1) {
    ledger = recordRefusedAttempt(ledger, {
      action: PROTECTED_REPLACE, reason: 'x', reasonClass: 'DENIED_PROTECTED',
    });
  }
  const other = {type: 'replace', path: '.env', old: 'A=1', replacement: 'A=2'};
  assert.equal(refusedAttemptDecision(ledger, other).decision, 'rotate');
  assert.equal(refusedAttemptDecision(ledger, other).prior, 0);
  assert.equal(refusedAttemptDecision(ledger, PROTECTED_REPLACE).decision, 'escalate');
});

test('ledger survives checkpoint normalization: malformed entries are dropped, counts preserved', () => {
  const ledger = recordRefusedAttempt(initialAttemptLedger(), {
    action: PROTECTED_REPLACE, reason: 'Repository path is not allowed.',
    reasonClass: 'DENIED_PROTECTED', at: '2026-12-10T00:00:00.000Z',
  });
  const restored = normalizeAttemptLedger(JSON.parse(JSON.stringify(ledger)));
  assert.equal(refusedAttemptDecision(restored, PROTECTED_REPLACE).prior, 1);
  const dirty = normalizeAttemptLedger({entries: [{key: 42}, null, {key: 'k', kind: 'replace', path: 'p', reason: 'r', reasonClass: 'DENIED_SECRET'}]});
  assert.equal(dirty.entries.length, 1);
  assert.equal(dirty.entries[0].reasonClass, 'DENIED_SECRET');
  assert.deepEqual(normalizeAttemptLedger(undefined), {entries: []});
});
