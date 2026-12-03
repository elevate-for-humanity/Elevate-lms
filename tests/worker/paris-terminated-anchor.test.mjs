import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';
import {applyAnchoredRepairEdit} from '../../lib/devstudio/paris-edit-recovery.mjs';

test('terminated LF anchor can recover a CRLF block before a nonblank line', () => {
  const source = 'head\r\n  a();\r\ntail\r\n';
  assert.equal(applyExactRepairEdit(source, 'a();\n', '  b();\n').reason, 'SOURCE_BLOCK_NOT_FOUND');
  assert.deepEqual(applyAnchoredRepairEdit(source, 'a();\n', '  b();\n'), {
    ok: true, via: 'anchored', content: 'head\r\n  b();\r\ntail\r\n',
  });
});

test('terminated anchor preserves an unrelated following blank line', () => {
  assert.equal(applyAnchoredRepairEdit('head\n  a();\n\ntail\n', 'a();\n', '  b();\n').content,
    'head\n  b();\n\ntail\n');
  assert.equal(applyAnchoredRepairEdit('head\n  a();\n\ntail\n', 'a();\n', '').content,
    'head\n\ntail\n');
});

test('terminated anchor detects duplicate lines regardless of following blank line', () => {
  assert.deepEqual(applyAnchoredRepairEdit('  a();\n\n  a();\ntail\n', 'a();\n', 'b();\n'),
    {ok: false, reason: 'SOURCE_BLOCK_AMBIGUOUS'});
});

test('terminated anchor cannot match an unterminated EOF', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();', 'a();\n', 'b();\n'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
});

test('terminated multiline anchor retains mixed-ending rejection', () => {
  assert.deepEqual(applyAnchoredRepairEdit('head\n  a();\r\n  b();\ntail\n', 'a();\nb();\n', 'c();\n'),
    {ok: false, reason: 'SOURCE_BLOCK_NOT_FOUND'});
});

test('terminated anchor at EOF follows exact replacement newline semantics', () => {
  assert.equal(applyAnchoredRepairEdit('head\r\n  a();\r\n', 'a();\n', 'b();').content, 'head\r\nb();');
});
