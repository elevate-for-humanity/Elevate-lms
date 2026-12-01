import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {applyExactRepairEdit} from '../../lib/devstudio/paris-exact-edit.mjs';

// Exercise the actual controller parser without importing server-only services.
const source = readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
const extract = name => {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const end = source.indexOf('\n}\n', start);
  assert.ok(end > start, name);
  return source.slice(start, end + 2);
};
const parse = new Function(stripTypeScriptTypes(extract('normalizePath') + '\n' + extract('parseAction')) + '\nreturn parseAction;')();
const valid = {type: 'replace', path: 'lib/example.ts', old: 'OLD', replacement: 'NEW'};

test('missing or null replacement cannot become an implicit source deletion', () => {
  const {replacement, ...missing} = valid;
  for (const value of [missing, {...valid, replacement: null}]) {
    assert.throws(() => parse(value), /Engineering replace requires/);
  }
});

test('non-string exact edit operands cannot be coerced into source text', () => {
  for (const invalid of [0, true, {}, ['OLD']]) {
    assert.throws(() => parse({...valid, old: invalid}), /Engineering replace requires/);
    assert.throws(() => parse({...valid, replacement: invalid}), /Engineering replace requires/);
  }
});

test('explicit deletion and literal replacement still reach the exact-edit engine', () => {
  for (const replacement of ['', '$&', '  NEW\r\n']) {
    const action = parse({...valid, replacement});
    assert.deepEqual(applyExactRepairEdit('before OLD after', action.old, action.replacement),
      {ok: true, content: 'before ' + replacement + ' after'});
  }
  assert.throws(() => parse({...valid, old: ''}), /Engineering replace requires/);
  assert.throws(() => parse({...valid, path: ''}), /Engineering replace requires/);
});
