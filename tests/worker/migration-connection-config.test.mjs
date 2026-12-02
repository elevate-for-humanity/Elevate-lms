import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const source = readFileSync(new URL('../../scripts/run-migration.ts', import.meta.url), 'utf8');
const program = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\s*$/gm, '');
const entry = program.lastIndexOf('runMigration().catch(');
assert.ok(entry > 0, 'migration entry point must be present');

function harness(env, main = false) {
  const state = { clients: [], reads: 0, connects: 0, queries: [], closes: 0, logs: [] };
  class Client {
    constructor(options) { state.clients.push(options); }
    async connect() { state.connects++; }
    async query(sql) { state.queries.push(sql); return { rows: [] }; }
    async end() { state.closes++; }
  }
  const fs = { readFileSync() { state.reads++; return 'CREATE TABLE fixture (value integer);\nINSERT INTO fixture VALUES (1);\n'; } };
  const process = { env, cwd: () => '/fixture-only', exitCode: undefined };
  const console = { log: (...args) => state.logs.push(args.join(' ')), error: (...args) => state.logs.push(args.join(' ')) };
  const body = main ? program.slice(0, entry) + 'return ' + program.slice(entry) : program.slice(0, entry) + '\nreturn runMigration;';
  const result = new Function('pg', 'fs', 'path', 'process', 'console', body)({ Client }, fs, path, process, console);
  return { state, process, result };
}

for (const [name, env] of [
  ['missing configuration', {}],
  ['empty configuration', { DATABASE_URL: '', POSTGRES_URL: '' }],
  ['whitespace configuration', { DATABASE_URL: '   ' }],
  ['malformed URL', { DATABASE_URL: 'not-a-url' }],
  ['non-PostgreSQL protocol', { DATABASE_URL: 'https://fixture.invalid/database' }],
  ['missing host', { DATABASE_URL: 'postgres:///database' }],
  ['missing database', { DATABASE_URL: 'postgres://fixture.invalid/' }],
  ['URL fragment', { DATABASE_URL: 'postgres://fixture.invalid/database#invalid' }],
]) {
  test(`migration fails closed before file or database access: ${name}`, async () => {
    const h = harness(env);
    await assert.rejects(h.result(), /database URL|DATABASE_URL/);
    assert.equal(h.state.reads, 0);
    assert.equal(h.state.clients.length, 0);
    assert.equal(h.state.connects, 0);
    assert.deepEqual(h.state.queries, []);
  });
}

for (const name of ['DATABASE_URL', 'POSTGRES_URL']) {
  test(`accepts explicit ${name} and retains the migration query path`, async () => {
    const url = new URL('postgresql://fixture.invalid/fixture-db?sslmode=require');
    url.username = 'fixture-user';
    url.password = 'fixture-password';
    const value = url.toString();
    const h = harness({ [name]: value });
    await h.result();
    assert.equal(h.state.clients[0].connectionString, value);
    assert.equal(h.state.connects, 1);
    assert.equal(h.state.closes, 1);
    assert.equal(h.state.reads, 1);
    assert.equal(h.state.queries[0], 'CREATE TABLE fixture (value integer)');
    assert.equal(h.state.queries[1], 'INSERT INTO fixture VALUES (1)');
    assert.match(h.state.queries[2], /information_schema.tables/);
    assert.equal(h.state.logs.join('\n').includes(value), false);
  });
}

test('invalid primary configuration cannot silently fall back to another database', async () => {
  const h = harness({ DATABASE_URL: 'invalid-primary', POSTGRES_URL: 'postgres://fixture.invalid/secondary' });
  await assert.rejects(h.result(), /valid PostgreSQL URL/);
  assert.equal(h.state.clients.length, 0);
});

test('command entry reports invalid configuration as failure without echoing the supplied value', async () => {
  const value = 'not-a-database-uri-fixture-private-marker';
  const h = harness({ DATABASE_URL: value }, true);
  await h.result;
  assert.equal(h.process.exitCode, 1);
  assert.equal(h.state.clients.length, 0);
  assert.equal(h.state.logs.join('\n').includes(value), false);
});
