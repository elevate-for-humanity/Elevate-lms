import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnchoredRepairEdit,
  checkReplaceBudget,
  clearReplaceHistoryForPath,
  replaceActionKey,
} from '../../lib/devstudio/paris-edit-recovery.mjs';

// The proof-attempt-1 failure (2026-12-01): the planner's exact block
// never matched lib/video/process-video-job.ts and was repeated 8 times.
// The anchored fallback exists for blocks that drifted only in
// whitespace — the usual excerpt-copy failure.

test('anchored replace applies a block whose indentation drifted', () => {
  const source = 'function f() {\n    const a = 1;\n    return a;\n}\n';
  const original = '  const a = 1;\n  return a;';
  const result = applyAnchoredRepairEdit(source, original, '    const a = 2;\n    return a + 1;');
  assert.deepEqual(result, {
    ok: true,
    via: 'anchored',
    content: 'function f() {\n    const a = 2;\n    return a + 1;\n}\n',
  });
});

test('anchored replace tolerates trailing-whitespace drift and preserves surrounding bytes', () => {
  const source = 'head\n  keep();   \ntail\n';
  const result = applyAnchoredRepairEdit(source, 'keep();', 'keep(1);');
  assert.deepEqual(result, {ok: true, via: 'anchored', content: 'head\nkeep(1);\ntail\n'});
});

test('anchored replace spans blank lines inside the block', () => {
  const source = 'a\n\n  b\nc\n';
  const result = applyAnchoredRepairEdit(source, 'a\n\nb', 'x\n\ny');
  assert.deepEqual(result, {ok: true, via: 'anchored', content: 'x\n\ny\nc\n'});
});

test('anchored replace fails closed when the span is absent or ambiguous', () => {
  assert.deepEqual(applyAnchoredRepairEdit('a\nb\n', 'zzz', 'x'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
  assert.deepEqual(applyAnchoredRepairEdit('  dup\nmid\n  dup\n', 'dup', 'x'),
    {ok: false, reason: 'SOURCE_BLOCK_AMBIGUOUS'});
});

test('anchored replace rejects invalid operands like the exact editor', () => {
  assert.equal(applyAnchoredRepairEdit('abc', '', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', '   \n  ', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', 'a\u0000b', 'x').reason, 'INVALID_EXACT_EDIT');
  assert.equal(applyAnchoredRepairEdit('abc', 'b', 'x\uD800').reason, 'INVALID_EXACT_EDIT');
});

test('replace identity is path + old block, independent of replacement text', () => {
  const a = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'NEW'});
  const b = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'OTHER'});
  const c = replaceActionKey({type: 'replace', path: 'lib/x.ts', old: 'OLD2', replacement: 'NEW'});
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(replaceActionKey({type: 'read', path: 'lib/x.ts'}), null);
  assert.equal(replaceActionKey(null), null);
});

test('replace budget escalates apply -> redirect -> stop for identical blocked edits', () => {
  const action = {type: 'replace', path: 'lib/x.ts', old: 'OLD', replacement: 'NEW'};
  const key = replaceActionKey(action);
  assert.deepEqual(checkReplaceBudget([], action), {decision: 'apply', key, prior: 0});
  assert.deepEqual(checkReplaceBudget([key], action), {decision: 'redirect', key, prior: 1});
  assert.deepEqual(checkReplaceBudget([key, key], action), {decision: 'stop', key, prior: 2});
  assert.deepEqual(checkReplaceBudget([key, key], {type: 'read', path: 'lib/x.ts'}),
    {decision: 'not-replace', key: null, prior: 0});
});

test('clearing a path removes only that path\u2019s blocked-edit history', () => {
  const mine = replaceActionKey({type: 'replace', path: 'lib/a.ts', old: 'X', replacement: 'Y'});
  const sibling = replaceActionKey({type: 'replace', path: 'lib/a.ts2', old: 'X', replacement: 'Y'});
  const other = replaceActionKey({type: 'replace', path: 'lib/b.ts', old: 'X', replacement: 'Y'});
  assert.deepEqual(clearReplaceHistoryForPath([mine, sibling, other], 'lib/a.ts'), [sibling, other]);
});

test('anchored replacement preserves CRLF, including the final span terminator', () => {
  const source = 'head\r\n  a();\r\n  b();\r\ntail\r\n';
  assert.deepEqual(applyAnchoredRepairEdit(source, 'a();\nb();', '  c();\n  d();'), {
    ok: true, via: 'anchored', content: 'head\r\n  c();\r\n  d();\r\ntail\r\n',
  });
});

test('anchored replacement normalizes CRLF proposals to an LF source', () => {
  assert.equal(applyAnchoredRepairEdit('head\n  a();\ntail\n', 'a();', '  c();\r\n  d();').content,
    'head\n  c();\n  d();\ntail\n');
});

test('anchored replacement rejects a mixed-ending span', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();\r\n  b();\ntail\n', 'a();\nb();', 'c();'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
});

test('anchored replacement uses preceding CRLF at an unterminated EOF', () => {
  assert.equal(applyAnchoredRepairEdit('head\r\n  a();', 'a();', '  c();\n  d();').content,
    'head\r\n  c();\r\n  d();');
});

test('anchored replacement rejects bare carriage returns', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();\ntail\n', 'a();', 'c();\rd();'),
    {ok: false, reason: 'INVALID_EXACT_EDIT'});
});
