// @vitest-environment node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it as test } from 'vitest';
import {
  pendingStudioReviewColumns,
  requireStudioReviewSchema,
  studioReviewSchemaQuery,
  studioReviewView,
} from '../../scripts/supabase/studio-team-review-schema.mjs';
import { PGlite } from '@electric-sql/pglite';

const actor = '55555555-0000-4000-8000-000000000001';

test('keeps ordinary runs visible and restricts private records to the scoped server path', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      create table public.ai_tool_runs(idempotency_key text,status text);
      create table public.ai_chat_sessions(id uuid primary key);
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
      create function public.is_admin() returns boolean language sql as $$ select true $$;
      create table public.profiles(id uuid primary key);
      create table public.studio_conversations(id uuid primary key);
      insert into profiles values ('${actor}');
    `);
    await db.exec(readFileSync('supabase/migrations/20260916104500_create_canonical_studio_runs.sql', 'utf8'));
    const base = await db.query<{ column_name: string }>(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'studio_runs'
    `);
    const baseColumns = new Set(base.rows.map(row => row.column_name));
    const liveSchema = new Map([['studio_runs', baseColumns]]);
    const migrationSql = readFileSync('supabase/migrations/20261207112600_restrict_owned_team_review_runs.sql');
    const projected = pendingStudioReviewColumns(liveSchema, migrationSql);
    assert.ok(projected);
    assert.equal(pendingStudioReviewColumns(new Map([[studioReviewView, new Set(['id'])]]), migrationSql), null);
    assert.equal(pendingStudioReviewColumns(new Map([['studio_runs', new Set(['id'])]]), migrationSql), null);
    assert.throws(() => pendingStudioReviewColumns(liveSchema, 'select 1;'), /STUDIO_REVIEW_MIGRATION_CHECKSUM_MISMATCH/);

    for (const migration of ['20261207112600_restrict_owned_team_review_runs', '20261207115742_align_studio_retry_and_chat_session_indexes']) {
      await db.exec(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'));
    }
    const installed = await db.query<{ column_name: string }>(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = '${studioReviewView}'
      order by ordinal_position
    `);
    assert.deepEqual([...projected], installed.rows.map(row => row.column_name));
    const catalog = await db.query<{ studio_review_schema: Record<string, boolean> }>(studioReviewSchemaQuery);
    requireStudioReviewSchema(catalog.rows[0]?.studio_review_schema);
    await db.exec(`
      set role service_role;
      insert into studio_runs(user_id,command,goal) values ('${actor}','ordinary','ordinary');
      insert into studio_owned_team_review_runs(user_id,command,goal,idempotency_key,context)
        values ('${actor}','private','private','owned-team-review:fixture','{"mode":"owned-team-review"}');
      update studio_owned_team_review_runs set result='{"complete":true}' where user_id='${actor}';
    `);
    assert.deepEqual((await db.query('select result from studio_owned_team_review_runs')).rows, [{ result: { complete: true } }]);
    await db.exec('reset role; set role authenticated;');
    assert.deepEqual((await db.query('select command from studio_runs')).rows, [{ command: 'ordinary' }]);
    assert.deepEqual((await db.query("select has_table_privilege('public.studio_owned_team_review_runs', 'SELECT') as allowed")).rows, [{ allowed: false }]);
  } finally {
    await db.close();
  }
});
