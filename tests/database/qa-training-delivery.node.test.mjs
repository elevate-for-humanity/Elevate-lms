import test from 'node:test';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';

test('isolated training and delivery dependencies reject a wrong project, enforce grants and accept both migrations', async () => {
  const db=new PGlite();
  const sql=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const dependency=sql('scripts/qa/migrations/20261213120952_qa_training_and_delivery_dependencies.sql');
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema private; create schema auth; create schema rpc_private; create schema security_private;
      create table private.qa_environment_identity(project_ref text);
      insert into private.qa_environment_identity values('another-project');
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function rpc_private.is_admin() returns boolean language sql as 'select false';
      create function security_private.privileged_session_mfa_satisfied() returns boolean language sql as 'select false';
      create table auth.users(id uuid primary key); create table profiles(id uuid primary key,role text);
      create table programs(id uuid primary key); create table applications(id uuid primary key);
      create table program_enrollments(id uuid primary key); create table program_holders(id uuid primary key);
      create table billing_invoices(id uuid primary key default gen_random_uuid(),provider text,status text,
        paid_at timestamptz,total_cents int,provider_invoice_id text,fulfillment_type text,fulfillment_payload jsonb);
    `);
    await assert.rejects(db.exec(dependency),/QA_WRONG_PROJECT/);
    await db.exec("rollback; update private.qa_environment_identity set project_ref='isdgjcdabhxxozarmxta';");
    await db.exec(dependency);
    await db.exec(sql('supabase/migrations/20261213113053_atomic_paid_program_outbox.sql'));
    await db.exec(sql('supabase/migrations/20261213115438_restrict_external_training.sql'));
    const grants=await db.query(`select
      has_table_privilege('authenticated','program_external_courses','select') can_read,
      has_table_privilege('authenticated','program_external_courses','update') can_edit,
      has_column_privilege('authenticated','external_course_access','temp_password','select') can_see_secret,
      has_table_privilege('authenticated','billing_fulfillment_jobs','select') can_see_jobs,
      has_table_privilege('service_role','billing_fulfillment_jobs','insert') can_queue`);
    assert.deepEqual(grants.rows,[{can_read:true,can_edit:false,can_see_secret:false,can_see_jobs:false,can_queue:true}]);
    await db.exec(`insert into programs values(gen_random_uuid());
      insert into billing_invoices(provider,status,paid_at,total_cents,provider_invoice_id,fulfillment_type,fulfillment_payload)
      values ('quickbooks','paid',now(),60000,'fixture','program_enrollment','{}');`);
    assert.equal((await db.query('select * from billing_fulfillment_jobs')).rows.length,1);
    await assert.rejects(db.exec(`insert into program_external_courses(program_id,partner_name,title,external_url)
      select id,'Coursera','Fixture','https://example.invalid' from programs`), /Restricted external training source/);
  } finally {await db.close();}
});
