// @vitest-environment node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it as test } from 'vitest';
import { preflightStudioView, studioReviewView, studioReviewSchemaQuery, requireStudioReviewSchema } from '../../scripts/supabase/studio-team-review-schema.mjs';
import { reviewedMigrations } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';
import { PGlite } from '@electric-sql/pglite';

const actor = '55555555-0000-4000-8000-000000000001';
const readSql = (file: string) => readFileSync('supabase/migrations/' + file);
const sourceKeys = 'id status started_at completed_at context result failure user_id organization_id conversation_id command goal idempotency_key'.split(' ');

test('preflights only pinned, live-backed columns and never supplements a deployed view', () => {
  const columns = new Set([...sourceKeys, 'preview_url']);
  const schema = new Map([['studio_runs', columns]]);
  const projected = preflightStudioView(schema, reviewedMigrations, readSql);
  assert.deepEqual([...projected!], sourceKeys);
  assert.equal(projected?.has('preview_url'), false);
  assert.equal(projected?.has('bad_column'), false);
  assert.throws(() => preflightStudioView(schema, [], readSql), /REVIEWED_MIGRATION_REQUIRED/);
  assert.throws(() => preflightStudioView(schema, reviewedMigrations, () => 'changed'), /MIGRATION_DRIFT/);
  columns.delete('context');
  assert.throws(() => preflightStudioView(schema, reviewedMigrations, readSql), /SOURCE_COLUMN_MISSING/);
  schema.set(studioReviewView, columns);
  assert.throws(() => preflightStudioView(schema, reviewedMigrations, readSql), /LIVE_VIEW_INCOMPLETE/);
  schema.set(studioReviewView, new Set(sourceKeys));
  assert.equal(preflightStudioView(schema, [], readSql), null);
});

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
    for (const migration of ['20260916104500_create_canonical_studio_runs', '20261207112600_restrict_owned_team_review_runs', '20261207115742_align_studio_retry_and_chat_session_indexes']) {
      await db.exec(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'));
    }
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
    for (const change of [
      'grant select on studio_owned_team_review_runs to authenticated',
      'grant select (context) on studio_owned_team_review_runs to anon',
      'alter view studio_owned_team_review_runs rename column context to missing_context',
      'drop policy studio_team_review_private_read on studio_runs',
    ]) {
      await db.exec('reset role; begin; ' + change);
      const drift = await db.query<{ studio_review_schema: Record<string, boolean> }>(studioReviewSchemaQuery);
      assert.throws(() => requireStudioReviewSchema(drift.rows[0]?.studio_review_schema), /SCHEMA_READBACK_FAILED/);
      await db.exec('rollback');
    }
  } finally {
    await db.close();
  }
});
