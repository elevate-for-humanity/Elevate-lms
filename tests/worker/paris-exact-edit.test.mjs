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

test('rejects an anchor that matches only half of a Unicode character',()=>{
  for (const half of ['\uD83D','\uDE00'])
    assert.deepEqual(applyExactRepairEdit('before 😀 after',half,'x'),
      {ok:false,reason:'INVALID_EXACT_EDIT'});
});
test('rejects malformed Unicode before a UTF-8 commit can silently alter it',()=>{
  for (const malformed of ['\uD800','\uDC00','a\uD800b']) {
    assert.deepEqual(applyExactRepairEdit('before OLD after','OLD',malformed),
      {ok:false,reason:'INVALID_EXACT_EDIT'});
    assert.deepEqual(applyExactRepairEdit(malformed+' OLD','OLD','new'),
      {ok:false,reason:'INVALID_EXACT_EDIT'});
  }
});
test('preserves complete supplementary Unicode characters through UTF-8 encoding',()=>{
  const edit=applyExactRepairEdit('a😀b','😀','🚀');
  assert.deepEqual(edit,{ok:true,content:'a🚀b'});
  assert.equal(Buffer.from(edit.content,'utf8').toString('utf8'),edit.content);
});
