// @vitest-environment node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it as test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const actor = '55555555-0000-4000-8000-000000000001';

test('keeps ordinary runs visible and restricts private records to the scoped server path', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
      create function public.is_admin() returns boolean language sql as $$ select true $$;
      create table public.profiles(id uuid primary key);
      create table public.studio_conversations(id uuid primary key);
      insert into profiles values ('${actor}');
    `);
    for (const migration of ['20260916104500_create_canonical_studio_runs', '20261207112600_restrict_owned_team_review_runs']) {
      await db.exec(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'));
    }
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
