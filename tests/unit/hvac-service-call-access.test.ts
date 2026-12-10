// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { serviceLesson } from '@/lib/lms/hvac-service-call';
import { HVAC_COURSE_ID as course } from '@/lib/lms/hvac-workbook-contract';
import { getHvacSimulationDefinition } from '@/lib/lms/hvac-course-simulations';
import workbook from '@/lib/lms/hvac-workbook-content.json';

const sql = (s: string) => readFileSync('supabase/migrations/' + s + '.sql', 'utf8');

it('keeps service seeds behind the learner API, grants only scoped simulation review, and fails closed on policy drift', async () => {
  const db = new PGlite();
  const student = randomUUID(),
    teacher = randomUUID(),
    outsider = randomUUID(),
    cohort = randomUUID(),
    acceptance = randomUUID();
  const full = sql('20261210160500_protect_hvac_workbook_attempts');
  const start = full.indexOf('DROP POLICY IF EXISTS hvac_service_call_private');
  expect(start).toBeGreaterThan(0);
  const instructor = sql('20261125080000_instructor_curriculum_ip_license');
  const licensing = sql('20261210151333_align_hvac_instructor_workbook_license');
  const hash = 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926';
  expect(workbook.chapters.find((c) => c.number === 14)?.lesson_id).toBe(serviceLesson);
  expect(getHvacSimulationDefinition(serviceLesson)).toBeTruthy();
  async function as(id: string, admin = false, mfa = true) {
    await db.exec('reset role');
    await db.query(
      "select set_config('test.uid',$1,false),set_config('test.admin',$2,false),set_config('test.mfa',$3,false)",
      [id, String(admin), String(mfa)],
    );
    await db.exec('set role authenticated');
  }
  async function rows() {
    return (
      await db.query('select interaction_id from interaction_progress order by interaction_id')
    ).rows;
  }
  async function subject() {
    return (
      await db.query<{ subject: string | null }>(
        'select public.hvac_service_call_owner() as subject',
      )
    ).rows[0].subject;
  }
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role bypassrls;
      create schema auth; create schema rpc_private; create schema security_private;
      grant usage on schema auth,rpc_private,security_private to authenticated;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${student}'),('${teacher}'),('${outsider}');
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create function public.is_admin() returns boolean language sql stable as $$select current_setting('test.admin',true)='true'$$;
      create function security_private.privileged_session_mfa_satisfied() returns boolean language sql stable as $$select current_setting('test.mfa',true)='true'$$;
      create table courses(id uuid primary key);
      create table course_lessons(id uuid primary key,course_id uuid references courses);
      insert into courses values('${course}');
      insert into course_lessons values('${serviceLesson}','${course}');
      create table profiles(id uuid primary key,role text,is_active boolean,suspended boolean);
      insert into profiles values('${teacher}','instructor',true,false),('${outsider}','instructor',true,false);
      create table instructor_assignments(instructor_id uuid,course_id uuid,cohort_id uuid,active boolean);
      insert into instructor_assignments values('${teacher}','${course}','${cohort}',true),('${outsider}','${course}','${cohort}',true);
      create table program_enrollments(user_id uuid,student_id uuid,cohort_id uuid,revoked_at timestamptz,status text);
      insert into program_enrollments values('${student}',null,'${cohort}',null,'active');
      create table instructor_curriculum_licenses(user_id uuid,agreement_type text,agreement_version text,agreement_hash text,status text,revoked_at timestamptz,signature_receipt jsonb);
      insert into instructor_curriculum_licenses values('${teacher}','instructor_curriculum_ip','2.0','${hash}','active',null,'{"acceptanceId":"${acceptance}"}');
      create table agreement_versions(agreement_type text,version text,current_version text,document_hash text,is_current boolean);
      insert into agreement_versions values('instructor_curriculum_ip','2.0','2.0','${hash}',true);
      create table license_agreement_acceptances(id uuid,user_id uuid,agreement_type text,document_version text);
      insert into license_agreement_acceptances values('${acceptance}','${teacher}','instructor_curriculum_ip','2.0');
    `);
    await db.exec(sql('20260817101500_course_interaction_progress'));
    await db.exec(sql('20260817102500_optimize_interaction_progress'));
    await db.exec(sql('20261125014012_protect_hvac_simulation_progress'));
    await db.exec(licensing.slice(0, licensing.indexOf('-- Teaching assignments')));
    await db.exec(
      instructor.slice(
        instructor.indexOf('CREATE OR REPLACE FUNCTION rpc_private.can_review_hvac_simulation'),
      ),
    );
    await db.exec(`
       create policy require_privileged_aal2 on interaction_progress as restrictive for all to authenticated
       using (security_private.privileged_session_mfa_satisfied()) with check (security_private.privileged_session_mfa_satisfied());
    `);
    await db.exec(full.slice(start));
    const write = `insert into public.interaction_progress(learner_id,course_id,lesson_id,lesson_slug,interaction_id,interaction_type,answers)
      values('${student}','${course}','${serviceLesson}','service','hvac-sim:service-call:v1:split','simulation','{"calls":[{"seed":"private"}]}')`;
    await as(student);
    expect(await subject()).toBe(student);
    await expect(db.exec(write)).rejects.toThrow();
    await db.exec('reset role; set role service_role');
    await db.exec(write);
    await db.exec(write.replace('service-call:v1:split', 'chapter-14:v1'));
    const guided = [{ interaction_id: 'hvac-sim:chapter-14:v1' }];
    await as(student, true);
    expect(await rows()).toEqual(guided);
    expect((await db.query('update interaction_progress set score=100 returning id')).rows).toEqual(
      [],
    );
    expect((await db.query('delete from interaction_progress returning id')).rows).toEqual([]);
    await as(outsider);
    expect(await rows()).toEqual([]);
    await as(outsider, true);
    expect(await rows()).toEqual(guided);
    await as(teacher);
    expect(await rows()).toEqual([...guided, { interaction_id: 'hvac-sim:service-call:v1:split' }]);
    await as(teacher, false, false);
    expect(await rows()).toEqual([]);
    expect(await subject()).toBeNull();
    await db.exec('reset role; update instructor_assignments set cohort_id=gen_random_uuid()');
    await as(teacher);
    expect(await rows()).toEqual([]);
    await db.exec(
      `reset role; update instructor_assignments set cohort_id='${cohort}';update instructor_curriculum_licenses set revoked_at=now()`,
    );
    await as(teacher);
    expect(await rows()).toEqual([]);
    await db.exec(
      'reset role; alter policy hvac_service_call_private on public.interaction_progress using (true)',
    );
    await as(student);
    expect(await subject()).toBeNull();
    await db.exec('reset role; set role anon');
    await expect(subject()).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 60000);
