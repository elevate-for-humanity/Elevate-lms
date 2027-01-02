import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12,'0');

test('approval transaction rolls back on audit failure and does not replay', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table studio_runs(id uuid primary key,status text,active_step_id uuid,started_at timestamptz,updated_at timestamptz);
      create table studio_run_steps(id uuid primary key,run_id uuid,status text,name text,input jsonb,output jsonb default '{}',started_at timestamptz,updated_at timestamptz);
      create table studio_run_step_dependencies(step_id uuid,depends_on_step_id uuid);
      create table studio_run_events(run_id uuid,step_id uuid,event_type text,level text,message text,payload jsonb,
        constraint fixture_event_failure check (event_type <> 'step.started'));
      insert into studio_runs(id,status) values ('${id(11)}','planning');
      insert into studio_run_steps(id,run_id,status,name,input) values ('${id(12)}','${id(11)}','pending','Synthetic step','{"plan_step_id":"step-1"}');
      create table ai_tasks(id uuid primary key,status text,approval_status text,
        tool_name text,tool_input jsonb,correlation_id text,trace_id text,requires_approval bool,updated_at timestamptz);
      create table ai_task_steps(task_id uuid,status text);
      create table ai_approvals(task_id uuid,status text,approved_by uuid,decided_at timestamptz,reviewed_by uuid,reviewed_at timestamptz);
      create table dev_audit_logs(actor_id uuid,action text,resource_type text,resource_id text,trace_id text,metadata jsonb,
        constraint fixture_failure check (action <> 'task.approve'));
      insert into ai_tasks values
        ('${id(1)}','awaiting_approval','pending','testing','{}','corr-1',null,true,now()),
        ('${id(2)}','awaiting_approval','pending','openhands.execute','{}','paris-repair:2',null,true,now()),
        ('${id(3)}','awaiting_approval','pending','testing','{"__executionMode":"interactive"}','corr-3','trace-3',true,now()),
        ('${id(4)}','awaiting_approval','pending','testing','{}','corr-4',null,true,now());
      insert into ai_task_steps select id,'awaiting_approval' from ai_tasks;
      insert into ai_approvals select id,'pending' from ai_tasks;
      insert into ai_approvals(task_id,status) values ('${id(4)}','pending');
    `);
    await db.exec(await readFile(new URL('../../supabase/migrations/20261204112000_atomic_studio_task_approval.sql',import.meta.url),'utf8'));
    // The own-engine provider-confirmation error name arrives through
    // successor 20270103160000, never by editing the applied Dec 4 file.
    await db.exec(await readFile(new URL('../../supabase/migrations/20270103160000_rename_approval_provider_error_own_engine.sql',import.meta.url),'utf8'));
    const approve = async (task) => (await db.query('select public.approve_studio_task_atomic_v1($1,$2) as mode',[id(task),id(99)])).rows[0].mode;
    await assert.rejects(approve(1), /fixture_failure/);
    const rollback = (await db.query('select a.status as task,b.status as receipt,c.status as step from ai_tasks a join ai_approvals b on a.id=b.task_id join ai_task_steps c on a.id=c.task_id where a.id=$1',[id(1)])).rows[0];
    assert.deepEqual(rollback,{task:'awaiting_approval',receipt:'pending',step:'awaiting_approval'});
    await db.exec('alter table dev_audit_logs drop constraint fixture_failure');
    assert.deepEqual((await Promise.all([approve(1),approve(1)])),['planning',null]);
    await assert.rejects(approve(2), /OWN_ENGINE_PROVIDER_CONFIRMATION_REQUIRED/);
    assert.equal(await approve(3),'queued');
    await assert.rejects(approve(4), /STUDIO_TASK_APPROVAL_RECEIPT_AMBIGUOUS/);
    const audit=(await db.query('select trace_id,action from dev_audit_logs order by resource_id')).rows;
    assert.deepEqual(audit,[{trace_id:'corr-1',action:'task.approve'},{trace_id:'trace-3',action:'task.approve'}]);
    const claim = async () => (await db.query('select public.claim_studio_run_step_atomic_v1($1,$2,0) as id',[id(11),id(12)])).rows[0].id;
    await assert.rejects(claim(), /fixture_event_failure/);
    assert.deepEqual((await db.query('select status,active_step_id from studio_runs')).rows,[{status:'planning',active_step_id:null}]);
    assert.equal((await db.query('select status from studio_run_steps')).rows[0].status,'pending');
    await db.exec('alter table studio_run_events drop constraint fixture_event_failure');
    assert.deepEqual(await Promise.all([claim(),claim()]),[id(12),null]);
    await db.query(`insert into studio_run_steps(id,run_id,status,name,input) values ($1,$2,'pending','Second','{}')`,[id(13),id(11)]);
    const claimSecond=async()=>(await db.query('select public.claim_studio_run_step_atomic_v1($1,$2,0) as id',[id(11),id(13)])).rows[0].id;
    assert.equal(await claimSecond(),null);
    await db.query('insert into studio_run_step_dependencies values ($1,$2)',[id(13),id(12)]);
    await db.query("update studio_run_steps set status='failed' where id=$1",[id(12)]);
    assert.equal(await claimSecond(),null);
    assert.deepEqual((await db.query('select event_type,payload from studio_run_events')).rows,
      [{event_type:'step.started',payload:{plan_step_id:'step-1'}}]);
    await db.exec('set role authenticated');
    await assert.rejects(approve(3), /permission denied/);
    await assert.rejects(claim(), /permission denied/);
  } finally {
    await db.close();
  }
});
