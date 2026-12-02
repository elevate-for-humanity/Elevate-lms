import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';

const invalid = {ok:false, reason:'INVALID_EXACT_EDIT'};

test('rejects raw NUL in a proposed text replacement before the GitHub write', () => {
  assert.deepEqual(applyExactRepairEdit('const x = OLD;', 'OLD', '1\u0000'), invalid);
});
test('does not treat binary source as inspected editable text', () => {
  assert.deepEqual(applyExactRepairEdit('header\u0000OLD', 'OLD', 'new'), invalid);
  assert.deepEqual(applyExactRepairEdit('header\u0000OLD', '\u0000OLD', 'new'), invalid);
});
test('preserves escaped NUL notation, Unicode and exact deletion in valid source', () => {
  const replacement = String.raw`'\u0000'`;
  assert.deepEqual(applyExactRepairEdit('const x = OLD;', 'OLD', replacement),
    {ok:true, content:'const x = '+replacement+';'});
  assert.deepEqual(applyExactRepairEdit('😀OLD\r\n', 'OLD', ''), {ok:true, content:'😀\r\n'});
});
