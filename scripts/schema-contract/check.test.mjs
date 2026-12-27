// Schema-contract gate tests.
//
// Two proofs, per the gate's acceptance:
//   1. a planted phantom reference FAILS the check (both historical defect
//      shapes: a table that does not exist, and a column that does not exist
//      on a table that does);
//   2. clean code PASSES — including storage buckets, aggregates, aliases,
//      nested relations, and a table created by a migration in the same tree.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTree, parseSelectList } from './check.mjs';

const MINI_SNAPSHOT = {
  generated_at: 'test',
  tables: {
    website_publications: ['website_id', 'subdomain', 'site_name', 'site_config', 'published_at'],
    quizzes: ['id', 'course_id', 'title'],
    course_media_assets: ['id', 'course_id', 'url'],
    profiles: ['id', 'email'],
  },
};

function fixtureTree(files, migrations = []) {
  const root = mkdtempSync(join(tmpdir(), 'schema-contract-'));
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  if (migrations.length) {
    const dir = join(root, 'supabase', 'migrations');
    mkdirSync(dir, { recursive: true });
    migrations.forEach((sql, i) => writeFileSync(join(dir, `2026010${i}_fixture.sql`), sql));
  }
  return root;
}

test('planted phantom table fails (the course_quizzes defect shape)', () => {
  const root = fixtureTree({
    'lib/scanner.ts': "export const scan = (db) => db.from('course_quizzes').select('id, title');\n",
  });
  const findings = checkTree(root, MINI_SNAPSHOT, {});
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'TABLE_MISSING');
  assert.equal(findings[0].detail, 'course_quizzes');
});

test('planted phantom column fails (the website_publications.created_at defect shape)', () => {
  const root = fixtureTree({
    'lib/sites.ts': "export const list = (db) => db.from('website_publications').select('website_id, created_at');\n",
  });
  const findings = checkTree(root, MINI_SNAPSHOT, {});
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'COLUMN_MISSING');
  assert.equal(findings[0].detail, 'website_publications.created_at');
});

test('planted phantom relation fails', () => {
  const root = fixtureTree({
    'lib/rel.ts': "export const q = (db) => db.from('quizzes').select('id, ghost_table(title)');\n",
  });
  const findings = checkTree(root, MINI_SNAPSHOT, {});
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'RELATION_MISSING');
});

test('clean code passes: real tables/columns, storage, aggregates, aliases, nested relations', () => {
  const root = fixtureTree({
    'lib/clean.ts': [
      "export const a = (db) => db.from('website_publications').select('website_id, published_at');",
      "export const b = (db) => db.from('quizzes').select('id, course_media_assets(url)');",
      "export const c = (db) => db.from('quizzes').select('count');",
      "export const d = (db) => db.from('profiles').select('name:email');",
      "export const e = (supabase) => supabase.storage.from('contracts').list();",
      "export const f = (db) => db.from('quizzes').select('id, title').eq('id', 1);",
      '',
    ].join('\n'),
  });
  const findings = checkTree(root, MINI_SNAPSHOT, {});
  assert.deepEqual(findings, []);
});

test('a table created by a migration in the same tree passes', () => {
  const root = fixtureTree(
    { 'lib/new.ts': "export const n = (db) => db.from('brand_new_table').select('id, fresh_col');\n" },
    ['create table if not exists public.brand_new_table (id uuid primary key, fresh_col text);'],
  );
  const findings = checkTree(root, MINI_SNAPSHOT, {});
  assert.deepEqual(findings, []);
});

test('allowlisted file is exempt; other files are still checked', () => {
  const root = fixtureTree({
    'lib/dead.ts': "export const d = (db) => db.from('ghost').select('id');\n",
    'lib/live.ts': "export const l = (db) => db.from('ghost').select('id');\n",
  });
  const findings = checkTree(root, MINI_SNAPSHOT, { files: [{ path: 'lib/dead.ts', reason: 'fixture' }] });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].file, 'lib/live.ts');
});

test('parseSelectList handles the shapes production code uses', () => {
  assert.deepEqual(parseSelectList('id, title'), { columns: ['id', 'title'], relations: [] });
  assert.deepEqual(parseSelectList('*'), { columns: [], relations: [] });
  assert.deepEqual(parseSelectList('id, rel(a, b)'), { columns: ['id'], relations: ['rel'] });
  assert.deepEqual(parseSelectList('alias:rel!inner(a)'), { columns: [], relations: ['rel'] });
  assert.deepEqual(parseSelectList('count'), { columns: [], relations: [] });
  assert.deepEqual(parseSelectList('total:sum(amount)'), { columns: [], relations: [] });
});

test('the checked-in production snapshot carries the historical truths', () => {
  const snapshot = JSON.parse(readFileSync(new URL('./production-schema.json', import.meta.url), 'utf8'));
  assert.ok(snapshot.tables.website_publications, 'website_publications must be in the contract');
  assert.ok(snapshot.tables.website_publications.includes('published_at'));
  assert.ok(!snapshot.tables.website_publications.includes('created_at'),
    'created_at must NOT be on website_publications — that was the Dec 27 defect');
  assert.ok(snapshot.tables.quizzes, 'quizzes exists in production');
  assert.ok(snapshot.tables.course_media_assets, 'course_media_assets exists in production');
  assert.ok(!snapshot.tables.course_quizzes, 'course_quizzes must NOT exist — that was the phantom');
  assert.ok(!snapshot.tables.course_media, 'course_media must NOT exist — that was the phantom');
});
