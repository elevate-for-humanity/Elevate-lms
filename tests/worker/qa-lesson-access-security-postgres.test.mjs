import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const bootstrap = readFileSync(new URL('../../scripts/qa/qa-portal-e2e-schema-contract.sql', import.meta.url), 'utf8');
const repair = readFileSync(new URL('../../scripts/qa/qa-lesson-access-security.sql', import.meta.url), 'utf8');
const functionStart = 'CREATE OR REPLACE FUNCTION public.can_access_lesson(';
const functionEnd = 'GRANT EXECUTE ON FUNCTION public.can_access_lesson(uuid,uuid) TO authenticated,service_role;';
const functionSql = sql => sql.slice(sql.indexOf(functionStart), sql.indexOf(functionEnd) + functionEnd.length);
const learnerA = '00000000-0000-4000-8000-000000000001';
const learnerB = '00000000-0000-4000-8000-000000000002';
const course = '00000000-0000-4000-8000-000000000010';
const program = '00000000-0000-4000-8000-000000000011';
const lesson = '00000000-0000-4000-8000-000000000020';
const unpublished = '00000000-0000-4000-8000-000000000021';

test('QA lesson access preserves eligible self/service reads under PostgreSQL RLS', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE SCHEMA private;
      CREATE TABLE private.qa_environment_identity(project_ref text PRIMARY KEY);
      INSERT INTO private.qa_environment_identity VALUES ('isdgjcdabhxxozarmxta');
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
      CREATE TABLE public.courses(id uuid PRIMARY KEY, program_id uuid, status text, is_active boolean);
      CREATE TABLE public.course_lessons(id uuid PRIMARY KEY, course_id uuid, is_published boolean);
      CREATE TABLE public.program_enrollments(
        user_id uuid, student_id uuid, course_id uuid, program_id uuid,
        status text, payment_status text, approved_at timestamptz, approved_by uuid,
        access_granted_at timestamptz, access_status text, revoked_at timestamptz,
        cancelled_at timestamptz, suspended_at timestamptz, refunded_at timestamptz
      );
      INSERT INTO public.courses VALUES ('${course}','${program}','published',true);
      INSERT INTO public.course_lessons VALUES ('${lesson}','${course}',true), ('${unpublished}','${course}',false);
      INSERT INTO public.program_enrollments(user_id,course_id,status,payment_status,approved_at,approved_by,access_granted_at,access_status)
        VALUES ('${learnerA}','${course}','active','paid',now(),'${learnerA}',now(),'active'),
               ('${learnerB}','${course}','active','paid',now(),'${learnerB}',now(),'active');
      ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.program_enrollments ENABLE ROW LEVEL SECURITY;
      CREATE POLICY courses_authenticated_read ON public.courses FOR SELECT TO authenticated
        USING (status='published' AND is_active=true);
      CREATE POLICY program_enrollments_owner_read ON public.program_enrollments FOR SELECT TO authenticated
        USING ((SELECT auth.uid())=COALESCE(user_id,student_id));
      GRANT SELECT ON public.courses,public.program_enrollments TO authenticated,service_role;
    `);
    // Exercise the real QA lesson policy and its real private helper. Its
    // definer lookup prevents recursion when the invoker RPC re-enters lesson RLS.
    const helperStart = bootstrap.indexOf('CREATE OR REPLACE FUNCTION private.can_access_course_lesson(');
    const policyEnd = 'GRANT ALL ON public.course_lessons TO service_role;';
    await db.exec(bootstrap.slice(helperStart, bootstrap.indexOf(policyEnd, helperStart) + policyEnd.length));
    await db.exec(repair);
    await db.exec(repair);

    async function transaction(run) {
      await db.exec('BEGIN');
      try { await run(); } finally { await db.exec('ROLLBACK'); }
    }
    async function asRole(role, user = '') {
      await db.exec(`SET LOCAL ROLE ${role}`);
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
    }
    async function allowed(user, lessonId = lesson) {
      return (await db.query('SELECT public.can_access_lesson($1::uuid,$2::uuid) AS allowed', [user,lessonId])).rows[0].allowed;
    }

    await t.test('bootstrap and deployed repair use the identical function and ACL contract', () => {
      assert.equal(functionSql(bootstrap), functionSql(repair));
    });
    await t.test('the public function remains an invoker, with client and service permissions', async () => {
      const { rows } = await db.query(`SELECT p.prosecdef,p.proconfig,
        has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
        has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
        has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
        FROM pg_proc p WHERE p.oid='public.can_access_lesson(uuid,uuid)'::regprocedure`);
      assert.equal(rows[0].prosecdef,false);
      assert.ok(rows[0].proconfig.includes('search_path=""'));
      assert.equal(rows[0].anon_execute,false);
      assert.equal(rows[0].authenticated_execute,true);
      assert.equal(rows[0].service_execute,true);
    });
    await t.test('eligible self reads succeed through the existing helper without policy recursion', () => transaction(async () => {
      await asRole('authenticated',learnerA);
      assert.equal(await allowed(learnerA),true);
      assert.equal(await allowed(learnerB),false);
      assert.equal((await db.query('SELECT count(*)::int n FROM public.course_lessons')).rows[0].n,1);
    }));
    await t.test('the caller guard denies another learner even with broad authenticated enrollment visibility', () => transaction(async () => {
      await db.exec('CREATE POLICY privileged_fixture ON public.program_enrollments FOR SELECT TO authenticated USING (true)');
      await asRole('authenticated',learnerA);
      assert.equal((await db.query('SELECT count(*)::int n FROM public.program_enrollments')).rows[0].n,2);
      assert.equal(await allowed(learnerB),false);
    }));
    await t.test('service-role checks preserve explicit target users without a user JWT', () => transaction(async () => {
      await asRole('service_role');
      assert.equal(await allowed(learnerA),true);
      assert.equal(await allowed(learnerB),true);
      assert.equal(await allowed(null),false);
    }));
    await t.test('anonymous callers cannot invoke the RPC', () => transaction(async () => {
      await asRole('anon');
      await assert.rejects(allowed(learnerA), error => error.code === '42501');
    }));
    await t.test('authenticated role without a subject has no access', () => transaction(async () => {
      await asRole('authenticated');
      assert.equal(await allowed(learnerA),false);
      assert.equal(await allowed(null),false);
    }));
    for (const role of ['authenticated','service_role']) {
      await t.test(`${role} cannot access an unpublished or missing lesson`, () => transaction(async () => {
        await asRole(role,role === 'authenticated' ? learnerA : '');
        assert.equal(await allowed(learnerA,unpublished),false);
        assert.equal(await allowed(learnerA,'00000000-0000-4000-8000-000000000099'),false);
      }));
      for (const blocked of [
        "status='pending'", "payment_status='unpaid'", 'approved_at=NULL', 'approved_by=NULL',
        'access_granted_at=NULL', "access_status='pending'", 'revoked_at=now()',
        'cancelled_at=now()', 'suspended_at=now()', 'refunded_at=now()',
      ]) {
        await t.test(`${role} preserves the enrollment denial for ${blocked}`, () => transaction(async () => {
          await db.exec(`UPDATE public.program_enrollments SET ${blocked} WHERE user_id='${learnerA}'`);
          await asRole(role,role === 'authenticated' ? learnerA : '');
          assert.equal(await allowed(learnerA),false);
        }));
      }
    }
    await t.test('student_id fallback and program-level paid enrollment retain access', () => transaction(async () => {
      await db.exec(`UPDATE public.program_enrollments
        SET user_id=NULL, student_id='${learnerA}', course_id=NULL, program_id='${program}',
            status='confirmed', payment_status='paid_in_full', access_status='granted'
        WHERE user_id='${learnerA}'`);
      await asRole('authenticated',learnerA);
      assert.equal(await allowed(learnerA),true);
    }));
    await t.test('an additional restrictive table policy cannot be bypassed by the RPC', () => transaction(async () => {
      await db.exec('CREATE POLICY restrictive_session_fixture ON public.courses AS RESTRICTIVE FOR SELECT TO authenticated USING (false)');
      await asRole('authenticated',learnerA);
      assert.equal(await allowed(learnerA),false);
    }));
    await t.test('the patch refuses a different project identity before replacing the function', () => transaction(async () => {
      await db.exec("UPDATE private.qa_environment_identity SET project_ref='different-project'");
      await assert.rejects(db.exec(repair), /refused outside the isolated project/);
    }));
    await t.test('repair and verification never change the enrollment or lesson rows', async () => {
      assert.equal((await db.query('SELECT count(*)::int n FROM public.program_enrollments')).rows[0].n,2);
      assert.equal((await db.query('SELECT count(*)::int n FROM public.course_lessons')).rows[0].n,2);
      assert.equal((await db.query("SELECT count(*)::int n FROM public.program_enrollments WHERE status='active' AND payment_status='paid' AND revoked_at IS NULL")).rows[0].n,2);
    });
  } finally {
    await db.close();
  }
});
