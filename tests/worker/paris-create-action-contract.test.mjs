import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const source = readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
const extract = name => {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name);
  const end = source.indexOf('\n}\n', start);
  assert.ok(end > start, name);
  return source.slice(start, end + 2);
};
const parse = new Function(stripTypeScriptTypes(extract('normalizePath') + '\n' + extract('parseAction')) + '\nreturn parseAction;')();
const valid = {type:'create', path:'lib/example.ts', content:'export const answer = 42;\n'};

test('create rejects non-string or omitted source instead of coercing it into code', () => {
  for (const content of [undefined, null, 0, 42, true, {}, ['export const x = 1;']])
    assert.throws(() => parse({...valid,content}), /Engineering create requires/);
});
test('create rejects empty and whitespace-only files at action admission', () => {
  for (const content of ['', ' \t\r\n'])
    assert.throws(() => parse({...valid,content}), /Engineering create requires/);
});
test('create rejects malformed Unicode before the UTF-8 write can change source bytes', () => {
  for (const content of ['\uD800', '\uDC00', 'a\uD800b'])
    assert.throws(() => parse({...valid,content}), /Engineering create requires/);
});
test('create preserves literal valid source including CRLF and supplementary Unicode', () => {
  const content = '  export const label = "😀";\r\n';
  assert.deepEqual(parse({...valid,content,message:'fix: add source'}), {...valid,content,message:'fix: add source'});
  assert.throws(() => parse({...valid,path:''}), /Engineering create requires/);
});

test('create rejects raw binary NUL before any GitHub write', () => {
  for (const content of ['\u0000', 'export const x = 1;\u0000', 'a\u0000b'])
    assert.throws(() => parse({...valid,content}), /Engineering create requires/);
});
test('create preserves textual NUL escape notation and matches exact edit text policy', () => {
  const content = 'export const x = "\\u0000";\n';
  assert.deepEqual(parse({...valid,content}), {...valid,content,message:undefined});
});
