// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { HVAC_COURSE_ID as course } from "@/lib/lms/hvac-workbook-contract";
import { INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES } from "@/lib/legal/instructorCurriculumLicense";

const previous = readFileSync(
  "supabase/migrations/20261118220143_assigned_educator_server_reads_and_pacing.sql",
  "utf8",
);
const change = readFileSync(
  "supabase/migrations/20261210160500_protect_hvac_workbook_attempts.sql",
  "utf8",
);
const guard = change
  .split("-- BEGIN HVAC educator lesson gate")[1]
  ?.split("-- END HVAC educator lesson gate")[0];
const hash = INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES["2.0"];

it("protects lesson and pacing reads for the signed actor and the service checking that actor", async () => {
  const db = new PGlite();
  const actor = randomUUID(),
    another = randomUUID(),
    receipt = randomUUID();
  const lesson = randomUUID(),
    differentCourse = randomUUID(),
    differentLesson = randomUUID();
  const check = async (
    actorId: string,
    target: string,
    asService = false,
    asUser = actor,
  ) => {
    const role = asService ? "service_role" : "authenticated";
    await db.exec(`select set_config('test.user', '${asService ? "" : asUser}',false);
      set role ${role};`);
    try {
      return (
        await db.query(
          `select
        rpc_private.assigned_educator_lesson_for_user_read($1,$2) teacher,
        public.can_access_lesson($1,$2) allowed`,
          [actorId, target],
        )
      ).rows[0];
    } finally {
      await db.exec("reset role");
    }
  };
  const yes = { teacher: true, allowed: true },
    no = { teacher: false, allowed: false };
  try {
    await db.exec(`
      create schema auth; create schema rpc_private;
      create role service_role bypassrls; create role authenticated; create role anon;
      grant usage on schema rpc_private,auth to authenticated,service_role,anon;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('test.user',true),'')::uuid $$;
      create function auth.role() returns text language sql as $$
        select current_setting('role',true) $$;
      create table public.profiles(id uuid primary key,role text,is_active boolean,suspended boolean);
      create table public.courses(id uuid primary key,is_active boolean,status text);
      create table public.course_lessons(id uuid primary key,course_id uuid,is_published boolean,status text);
      create table public.instructor_assignments(instructor_id uuid,course_id uuid,active boolean);
      create table public.agreement_versions(agreement_type text,version text,current_version text,document_hash text,is_current boolean);
      create table public.license_agreement_acceptances(id uuid,user_id uuid,agreement_type text,document_version text);
      create table public.instructor_curriculum_licenses(user_id uuid,agreement_type text,agreement_version text,agreement_hash text,status text,revoked_at timestamptz,signature_receipt jsonb);
      insert into profiles values('${actor}','program_holder',true,false);
      insert into courses values ('${course}',true,'published'),('${differentCourse}',true,'published');
      insert into course_lessons values ('${lesson}','${course}',true,'published'),('${differentLesson}','${differentCourse}',true,'published');
      insert into instructor_assignments values ('${actor}','${course}',true),('${actor}','${differentCourse}',true);
      insert into agreement_versions values ('instructor_curriculum_ip','2.0','2.0','${hash}',true);
      -- Model independent enrollment and pacing predicates. Preserve the
      -- actual public dispatcher and its separate teacher branch.
      create function rpc_private.can_access_lesson(uuid,uuid) returns boolean language sql as $$
        select $1=auth.uid() and coalesce(current_setting('test.enrolled',true)='yes',false) $$;
      create function rpc_private.paced_lesson_access(uuid,uuid) returns boolean language sql as $$
        select coalesce(current_setting('test.released',true)='yes',false) $$;
    `);
    await db.exec(
      previous.slice(
        0,
        previous.indexOf(
          "CREATE OR REPLACE FUNCTION public.get_my_course_pacing",
        ),
      ),
    );
    expect(await check(actor, lesson)).toEqual(yes);
    expect(guard).toBeTruthy();
    await db.exec(guard!);
    await db.exec(guard!);
    expect(
      (
        await db.query(`select has_function_privilege('anon',
      'rpc_private.assigned_educator_lesson_for_user_read(uuid,uuid)','EXECUTE') granted`)
      ).rows[0],
    ).toEqual({ granted: false });
    expect(await check(actor, differentLesson)).toEqual(yes);
    expect(await check(actor, lesson)).toEqual(no);
    expect(await check(actor, lesson, true)).toEqual(no);
    await db.exec(`
      insert into license_agreement_acceptances values ('${receipt}','${actor}','instructor_curriculum_ip','2.0');
      insert into instructor_curriculum_licenses values
        ('${actor}','instructor_curriculum_ip','2.0','${hash}','active',null,'{"acceptanceId":"${receipt}"}');
    `);
    expect(await check(actor, lesson)).toEqual(yes);
    expect(await check(actor, lesson, true)).toEqual(yes);
    expect(await check(actor, lesson, false, another)).toEqual(no);
    expect(await check(another, lesson, true)).toEqual(no);
    await db.exec("update profiles set role='instructor'");
    expect(await check(actor, lesson)).toEqual(yes);
    for (const invalid of [
      "update profiles set is_active=false",
      "update profiles set suspended=true",
      "update profiles set role='student'",
      "update course_lessons set is_published=false",
      "update course_lessons set status='draft'",
      "update courses set is_active=false",
      "update instructor_assignments set active=false",
      "update instructor_curriculum_licenses set agreement_hash='wrong'",
      "update instructor_curriculum_licenses set status='revoked'",
      "update instructor_curriculum_licenses set revoked_at=now()",
      "update instructor_curriculum_licenses set signature_receipt='{}'",
      "update agreement_versions set current_version='1.0'",
      "update agreement_versions set is_current=false",
      "insert into agreement_versions select * from agreement_versions",
      "update license_agreement_acceptances set agreement_type='instructor_services'",
      `update license_agreement_acceptances set user_id='${another}'`,
    ]) {
      await db.exec("begin; " + invalid);
      expect(await check(actor, lesson), invalid).toEqual(no);
      expect(await check(actor, lesson, true), invalid).toEqual(no);
      await db.exec("rollback");
    }
    await db.exec(
      "update instructor_curriculum_licenses set status='revoked'; set test.enrolled='yes'",
    );
    expect(await check(actor, lesson)).toEqual(no);
    await db.exec("set test.released='yes'");
    expect(await check(actor, lesson)).toEqual({
      teacher: false,
      allowed: true,
    });
  } finally {
    await db.close();
  }
});
