// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migrations = 'supabase/migrations';
const readMigration = (name: string) => readFileSync(`${migrations}/${name}`, 'utf8');
const repairFiles = readdirSync(migrations).filter((name) =>
  name.endsWith('_apply_assigned_apprentice_theory_schedules_automatically.sql'),
);
const signature = 'rpc_private.theory_access_status(uuid,uuid,timestamptz)';
const learner = '00000000-0000-4000-8000-000000000001';
const course = '00000000-0000-4000-8000-000000000002';
const program = '00000000-0000-4000-8000-000000000003';
const inside = '2026-12-03T23:15:00Z';
let db: PGlite;

async function access(when = inside, user = learner) {
  const result = await db.query<{ state: Record<string, unknown> }>(
    'SELECT rpc_private.theory_access_status($1,$2,$3) AS state',
    [user, course, when],
  );
  return result.rows[0].state;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE SCHEMA rpc_private;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$
      SELECT current_setting('request.jwt.claim.role', true);
    $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    CREATE TABLE public.apprenticeship_theory_schedules (
      id integer PRIMARY KEY, user_id uuid, course_id uuid, program_slug text,
      active boolean, updated_at timestamptz DEFAULT now(), starts_on date,
      timezone text, days_of_week smallint[], start_time time, end_time time,
      weekly_target_minutes integer, weekly_max_minutes integer
    );
    CREATE TABLE public.courses (id uuid, program_id uuid);
    CREATE TABLE public.program_enrollments (
      user_id uuid, student_id uuid, program_slug text, status text,
      course_id uuid, program_id uuid, revoked_at timestamptz
    );
    CREATE TABLE public.course_pacing_plans (course_id uuid, enabled boolean);
    CREATE TABLE public.theory_activity_sessions (user_id uuid, week_ending date, active_seconds integer);
    CREATE TABLE public.apprentices (id uuid, user_id uuid);
    CREATE TABLE public.progress_entries (
      apprentice_id uuid, work_date date, clock_in_at timestamptz,
      clock_out_at timestamptz, last_seen_at timestamptz
    );
  `);
  const initial = readMigration('20261028160455_scheduled_theory_access_windows.sql');
  await db.exec(initial.split('-- Extend existing course')[0]);
  await db.exec(readMigration('20261028160518_qualify_theory_window_plan_flag.sql'));

  const inheritance = readMigration('20261107191849_inherit_apprentice_theory_schedules_for_all_enrollments.sql');
  await db.exec('DO $patch$' + inheritance.split('DO $patch$')[1].split(
    " SELECT pg_get_functiondef('rpc_private.paced_lesson_access",
  )[0] + 'END $patch$;');
  const ojl = readMigration('20261028163425_distinguish_live_ojl_from_incomplete_history.sql');
  await db.exec(ojl.split(" select pg_get_functiondef('public.record_theory_activity_heartbeat")[0] + 'end $patch$;');

  await db.query('INSERT INTO public.courses VALUES ($1,$2)', [course, program]);
  await db.query(`INSERT INTO public.program_enrollments(user_id,program_slug,status,program_id)
    VALUES ($1,'barber-apprenticeship','active',$2)`, [learner, program]);
  await db.query(`INSERT INTO public.apprenticeship_theory_schedules
    (id,user_id,course_id,program_slug,active,starts_on,timezone,days_of_week,start_time,end_time,
      weekly_target_minutes,weekly_max_minutes)
    VALUES (1,$1,$2,'barber-apprenticeship',true,'2026-11-13','America/Indiana/Indianapolis',
      ARRAY[1,2,3,4],'18:00','18:45',180,600)`, [learner, course]);
  await db.exec("SET request.jwt.claim.role = 'service_role'");

  expect(await access()).toMatchObject({ allowed: false, reason: 'SCHEDULE_REQUIRED' });
  expect(repairFiles).toHaveLength(1);
  await db.exec(readMigration(repairFiles[0]));
  await db.exec(readMigration(repairFiles[0]));
  const flexible = readdirSync(migrations).filter((name) =>
    name.endsWith('_flexible_beauty_theory_hours.sql'),
  );
  expect(flexible).toHaveLength(1);
  await db.exec(readMigration(flexible[0]));
});

beforeEach(async () => { await db.exec('BEGIN'); });
afterEach(async () => { await db.exec('ROLLBACK'); });
afterAll(async () => { await db?.close(); });

describe('assigned apprentice theory windows', () => {
  it.each([
    'barber-apprenticeship', 'cosmetology-apprenticeship',
    'esthetician-apprenticeship', 'nail-technician-apprenticeship',
  ])('opens %s all week and caps credited time at ten hours', async (slug) => {
    await db.query('UPDATE public.apprenticeship_theory_schedules SET program_slug = $1', [slug]);
    expect(await access()).toMatchObject({ allowed: true, scheduled: true, reason: null });
    await db.query("INSERT INTO public.theory_activity_sessions VALUES ($1,'2026-12-05',35999)", [learner]);
    for (let hour = 0; hour < 168; hour++) {
      const when = new Date(Date.parse('2026-11-29T05:00:00Z') + hour * 3600000);
      expect(await access(when.toISOString())).toMatchObject({
        allowed: true, flexibleStudy: true, weeklyActiveSeconds: 35999,
      });
    }
    await db.query("INSERT INTO public.theory_activity_sessions VALUES ($1,'2026-12-05',1)", [learner]);
    expect(await access('2026-12-06T04:59:59Z')).toMatchObject({
      allowed: false, reason: 'WEEKLY_THEORY_LIMIT_REACHED',
    });
    expect(await access('2026-12-06T05:00:00Z')).toMatchObject({
      allowed: true, weeklyActiveSeconds: 0,
    });
    const saved = await db.query('SELECT learner_confirmed_at FROM public.apprenticeship_theory_schedules');
    expect(saved.rows[0]).toEqual({ learner_confirmed_at: null });
  });

  it('preserves assigned windows for other apprenticeships', async () => {
    await db.exec("UPDATE public.apprenticeship_theory_schedules SET program_slug='other-apprenticeship'");
    expect(await access('2026-12-03T22:59:59Z')).toMatchObject({
      allowed: false, scheduled: true, reason: 'OUTSIDE_THEORY_WINDOW',
      nextOpensAt: '2026-12-03T23:00:00+00:00',
    });
  });

  it('keeps the start date and tighter individual caps', async () => {
    await db.exec('UPDATE public.apprenticeship_theory_schedules SET weekly_max_minutes=300');
    expect(await access('2026-11-12T23:15:00Z')).toMatchObject({
      allowed: false, reason: 'THEORY_NOT_STARTED',
    });
    await db.query("INSERT INTO public.theory_activity_sessions VALUES ($1,'2026-12-05',18000)", [learner]);
    expect(await access()).toMatchObject({ allowed: false, reason: 'WEEKLY_THEORY_LIMIT_REACHED' });
  });

  it('distinguishes missing schedules and active shop time from confirmation', async () => {
    await db.query('INSERT INTO public.apprentices VALUES ($1,$1)', [learner]);
    await db.query("INSERT INTO public.progress_entries VALUES ($1,'2026-12-03','2026-12-03 23:00Z',NULL,NULL)", [learner]);
    expect(await access()).toMatchObject({ allowed: false, reason: 'OJL_OVERLAP' });
    await db.exec('UPDATE public.apprenticeship_theory_schedules SET active = false');
    expect(await access()).toMatchObject({ allowed: false, scheduled: false, reason: 'SCHEDULE_REQUIRED' });
  });

  it('retains restricted execution and rejects another learner identity', async () => {
    const permissions = await db.query(
      'SELECT has_function_privilege($1,$3,\'execute\') AS learner, has_function_privilege($2,$3,\'execute\') AS service',
      ['authenticated', 'service_role', signature],
    );
    expect(permissions.rows[0]).toEqual({ learner: false, service: true });
    await db.exec("SET LOCAL request.jwt.claim.role = 'authenticated'");
    await expect(access()).rejects.toThrow('AUTHENTICATION_REQUIRED');
  });
});
