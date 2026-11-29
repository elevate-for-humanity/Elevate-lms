import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';

test('preserves literal replacement tokens, including JavaScript dollar patterns',()=>{
  const replacement = "$& $$ $` $' $1";
  assert.deepEqual(applyExactRepairEdit('before OLD after','OLD',replacement),
    {ok:true,content:'before '+replacement+' after'});
});
test('rejects overlapping and nonoverlapping ambiguous source spans',()=>{
  for(const source of ['aaa','aa aa'])
    assert.deepEqual(applyExactRepairEdit(source,'aa','b'),{ok:false,reason:'SOURCE_BLOCK_AMBIGUOUS'});
});
test('rejects missing and empty source anchors',()=>{
  assert.equal(applyExactRepairEdit('abc','z','x').reason,'SOURCE_BLOCK_NOT_FOUND');
  assert.equal(applyExactRepairEdit('abc','','x').reason,'INVALID_EXACT_EDIT');
});
test('allows exact deletion and preserves surrounding bytes',()=>{
  assert.deepEqual(applyExactRepairEdit('a\r\nOLD\r\nb','OLD',''),{ok:true,content:'a\r\n\r\nb'});
});
