import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const sql=readFileSync(new URL('./migrations/20261129172559_qa_intake_application_progress_parity.sql',import.meta.url),'utf8');
const app='11111111-1111-4111-8111-111111111111';
const user='22222222-2222-4222-8222-222222222222';
const lesson='33333333-3333-4333-8333-333333333333';
const course='44444444-4444-4444-8444-444444444444';
const enrollment='55555555-5555-4555-8555-555555555555';
async function fixture(ref='isdgjcdabhxxozarmxta') {
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema private; create table private.qa_environment_identity(project_ref text);
 create table public.applications(id uuid primary key,first_name text,last_name text,email text,phone text,normalized_email text,normalized_phone text,status text,source text,program_id uuid,program_slug text,program_interest text,funding_type text,payment_status text,reference_number text);
 create table public.program_enrollments(id uuid primary key);
 create table public.lesson_progress(id uuid primary key default gen_random_uuid(),user_id uuid not null,lesson_id uuid not null,course_id uuid not null,completed boolean not null default false,completed_at timestamptz,created_at timestamptz default now(),unique(user_id,lesson_id));
 alter table public.applications enable row level security; alter table public.lesson_progress enable row level security;
 revoke all on public.applications,public.lesson_progress from public,anon,authenticated;
 grant all on public.applications,public.lesson_progress,public.program_enrollments to service_role;`);
 await db.query('insert into private.qa_environment_identity values ($1)',[ref]);
 await db.query("insert into public.applications(id,email,status) values($1,'old@example.test','submitted')",[app]);
 await db.query('insert into public.lesson_progress(user_id,lesson_id,course_id,completed) values($1,$2,$3,true)',[user,lesson,course]);
 return db;
}
async function access(db) {
 return (await db.query("select relname,relrowsecurity,relacl::text as acl from pg_class where oid in ('public.applications'::regclass,'public.lesson_progress'::regclass) order by relname")).rows;
}
test('QA parity restores intake payload and completion columns without rewriting records or access',async()=>{
 const db=await fixture();try{
  const before=await access(db); await db.exec(sql);
  assert.deepEqual(await access(db),before);
  const apps=(await db.query('select id,email,status,metadata,transfer_hours_claimed from public.applications')).rows;
  assert.deepEqual(apps,[{id:app,email:'old@example.test',status:'submitted',metadata:null,transfer_hours_claimed:null}]);
  const progress=(await db.query('select user_id,lesson_id,course_id,completed,enrollment_id from public.lesson_progress')).rows;
  assert.deepEqual(progress,[{user_id:user,lesson_id:lesson,course_id:course,completed:true,enrollment_id:null}]);
  await db.query('select id,reference_number,status,program_id,program_slug,program_interest,funding_type,payment_status,normalized_phone,phone,metadata from public.applications where normalized_email=$1',['none@example.test']);
  await db.query(`insert into public.applications(id,first_name,last_name,email,phone,status,source,metadata,transfer_hours_claimed,intake_stage,county_of_residence,household_income,family_size,modality_preference)
    values(gen_random_uuid(),'QA','Applicant','new@example.test','3175550100','submitted','intake-form',$1,0,'inquiry','Marion',24000,2,'virtual')`,[JSON.stringify({full_application_submitted_at:null})]);
  const saved=(await db.query("select metadata,intake_stage,modality_preference from public.applications where email='new@example.test'")).rows[0];
  assert.deepEqual(saved,{metadata:{full_application_submitted_at:null},intake_stage:'inquiry',modality_preference:'virtual'});
  await db.query('insert into public.program_enrollments values($1)',[enrollment]);
  await db.query(`insert into public.lesson_progress(user_id,lesson_id,course_id,enrollment_id,completed,completed_at,time_spent_seconds,updated_at)
    values($1,$2,$3,$4,true,now(),125,now()) on conflict(user_id,lesson_id) do update set enrollment_id=excluded.enrollment_id,time_spent_seconds=excluded.time_spent_seconds,updated_at=excluded.updated_at`,[user,lesson,course,enrollment]);
  assert.deepEqual((await db.query('select enrollment_id,time_spent_seconds from public.lesson_progress')).rows,[{enrollment_id:enrollment,time_spent_seconds:125}]);
  await assert.rejects(db.query("insert into public.applications(id,transfer_hours_claimed) values(gen_random_uuid(),-1)"),/check constraint/);
  await assert.rejects(db.query("insert into public.applications(id,modality_preference) values(gen_random_uuid(),'invented')"),/check constraint/);
  await assert.rejects(db.query("update public.lesson_progress set enrollment_id='66666666-6666-4666-8666-666666666666'"),/foreign key constraint/);
 }finally{await db.close();}
});
test('QA parity refuses another project before adding any columns',async()=>{
 const db=await fixture('cuxzzpsyufcewtmicszk');try{
  await assert.rejects(db.exec(sql),/isolated QA identity/);await db.exec('rollback');
  assert.equal((await db.query("select count(*)::int as count from information_schema.columns where table_schema='public' and table_name='applications' and column_name='metadata'")).rows[0].count,0);
 }finally{await db.close();}
});
