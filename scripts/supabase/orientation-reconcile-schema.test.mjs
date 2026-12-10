import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { orientationPrerequisitesQuery, orientationScopeQuery } from './reviewed-stabilization-migrations.mjs';

test('orientation migration keeps duplicate evidence and isolates role, program, and video upserts', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.orientation_completions (
        id uuid primary key default gen_random_uuid(), user_id uuid, orientation_type text,
        program_id uuid, video_url text, name text, created_at timestamptz default now(),
        visited_at timestamptz, completed_at timestamptz
      );
      create type public.onboarding_status as enum ('completed');
      create table public.onboarding_progress (
        id uuid primary key default gen_random_uuid(), user_id uuid,
        profile_completed boolean, agreements_completed boolean, handbook_acknowledged boolean,
        documents_uploaded boolean, orientation_completed boolean, current_step int,
        completed boolean, is_complete boolean, status public.onboarding_status, step text,
        profile_completed_at timestamptz, agreements_completed_at timestamptz,
        handbook_acknowledged_at timestamptz, documents_uploaded_at timestamptz,
        orientation_completed_at timestamptz, updated_at timestamptz, completed_at timestamptz
      );
      create table public.license_agreement_acceptances (user_id uuid, agreement_type text, accepted_at timestamptz);
      create table public.handbook_acknowledgments (user_id uuid, acknowledged_at timestamptz);
      create table public.profiles (id uuid, handbook_acknowledged_at timestamptz);
      insert into public.orientation_completions
        (id, user_id, orientation_type, program_id, video_url, name, created_at, visited_at, completed_at)
      values
        ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'learner', null, null, 'Learner', '2026-12-05', '2026-12-01', null),
        ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'learner', null, null, 'Learner', '2026-12-06', '2026-12-06', '2026-12-06'),
        ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', null, null, null, 'Instructor Orientation', '2026-12-01', null, '2026-12-01'),
        ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', null, '00000000-0000-0000-0000-000000000008', null, 'Program visit', '2026-12-02', '2026-12-02', null),
        ('00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', null, '00000000-0000-0000-0000-000000000008', 'video', null, '2026-12-03', null, '2026-12-03');
    `);
    assert.deepEqual((await db.query(orientationPrerequisitesQuery)).rows, [{ orientation_prerequisites_ready: true }]);
    assert.deepEqual((await db.query(orientationScopeQuery)).rows, [{ orientation_scope_ready: false }]);
    await db.exec('alter table public.onboarding_progress rename orientation_completed_at to missing_orientation_completed_at');
    assert.deepEqual((await db.query(orientationPrerequisitesQuery)).rows, [{ orientation_prerequisites_ready: false }]);
    await db.exec('alter table public.onboarding_progress rename missing_orientation_completed_at to orientation_completed_at');

    const migration = await readFile(new URL('../../supabase/migrations/20261208140000_onboarding_live_progress_reconcile.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    assert.deepEqual((await db.query(orientationScopeQuery)).rows, [{ orientation_scope_ready: true }]);

    await db.exec(`
      insert into public.orientation_completions (user_id, orientation_type, completed_at)
      values ('00000000-0000-0000-0000-000000000001', 'learner', '2026-12-09')
      on conflict (user_id, orientation_type, program_id, video_url, duplicate_discriminator)
      do update set completed_at = excluded.completed_at;
    `);
    const { rows } = await db.query(`
      select right(id::text, 1) as id, orientation_type,
        orientation_completions.duplicate_discriminator is not null as duplicate,
        to_char(visited_at at time zone 'UTC', 'YYYY-MM-DD') as visited,
        to_char(completed_at at time zone 'UTC', 'YYYY-MM-DD') as completed
      from public.orientation_completions order by id
    `);
    assert.deepEqual(rows, [
      { id: '2', orientation_type: 'learner', duplicate: true, visited: '2026-12-01', completed: null },
      { id: '3', orientation_type: 'learner', duplicate: false, visited: '2026-12-01', completed: '2026-12-09' },
      { id: '4', orientation_type: 'instructor', duplicate: false, visited: null, completed: '2026-12-01' },
      { id: '5', orientation_type: 'learner', duplicate: false, visited: '2026-12-02', completed: null },
      { id: '6', orientation_type: 'learner', duplicate: false, visited: null, completed: '2026-12-03' },
    ]);
  } finally {
    await db.close();
  }
});
