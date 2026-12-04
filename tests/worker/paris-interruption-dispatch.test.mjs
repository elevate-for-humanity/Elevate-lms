import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { hasOriginalDispatchProof } from '../../lib/platform/orchestration/planner-task-state.ts';

const original = { status:'planning', attempts:0, approval_status:'not_required', tool_input:{__studioBoundBeforeDispatch:true} };
for (const [label, change, allowed] of [
  ['bound before dispatch',{},true],
  ['approved original before dispatch',{approval_status:'approved'},true],
  ['awaiting approval',{status:'awaiting_approval',approval_status:'pending'},false],
  ['claimed but interruption before provider reply',{status:'running',attempts:1},false],
  ['stale planning projection after an attempt',{attempts:1},false],
  ['provider accepted and queued',{status:'queued'},false],
  ['after terminal provider completion',{status:'completed',attempts:1},false],
  ['after failed or ambiguous provider result',{status:'failed',attempts:1},false],
  ['legacy task with no binding receipt',{tool_input:{}},false],
  ['missing attempt counter',{attempts:null},false],
  ['pending approval with stale planning status',{approval_status:'pending'},false],
  ['malformed marker',{tool_input:{__studioBoundBeforeDispatch:'true'}},false],
]) test(label,()=>assert.equal(hasOriginalDispatchProof({...original,...change}),allowed));

const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
test('database interruption and duplicate-run fixture preserves the original operation',async(t)=>{
 const db=new PGlite();
 try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table studio_runs(id uuid primary key,user_id uuid,organization_id uuid,status text,active_step_id uuid,context jsonb);
    create table studio_run_steps(id uuid primary key,run_id uuid,status text,input jsonb,output jsonb,tool_name text,updated_at timestamptz);
    create table ai_tasks(id uuid primary key default gen_random_uuid(),title text,description text,command text,status text,priority text,agent_id uuid,agent_type text,requested_by uuid,created_by uuid,user_id uuid,tenant_id uuid,trace_id text,correlation_id text unique,conversation_id uuid,studio_run_id uuid,studio_run_step_id uuid,plan jsonb,plan_json jsonb,requires_approval boolean,approval_status text,approval_reason text,risk_tags text[],tool_name text,tool_input jsonb,attempts int default 0);
    create table ai_task_steps(task_id uuid,step_order int,action text,name text,action_type text,status text,input_json jsonb,tenant_id uuid,user_id uuid,
      constraint injected_interruption check (action_type <> 'fixture'));
    create table ai_approvals(task_id uuid,status text,requested_by uuid,reason text,risk_tags text[],tenant_id uuid);
    insert into studio_runs values ('${id(1)}','${id(3)}',null,'executing','${id(2)}','{"plan_id":"plan"}');
    insert into studio_run_steps (id,run_id,status,input,output) values ('${id(2)}','${id(1)}','running','{"plan_step_id":"step"}','{"dispatch_state":"reserved"}');
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261204112500_bind_original_studio_task_before_dispatch.sql',import.meta.url),'utf8'));
  const task={studio_run_id:id(1),studio_run_step_id:id(2),user_id:id(3),requested_by:id(3),created_by:id(3),
    correlation_id:'plan:step',trace_id:'plan:step',status:'planning',requires_approval:false,approval_status:'not_required',
    tool_input:{},tool_name:'fixture'};
  const bind=async(payload=task)=>(await db.query('select public.bind_original_studio_task_v1($1,$2) as result',[JSON.stringify(payload),JSON.stringify([{name:'fixture',action_type:'fixture'}])])).rows[0].result;
  await t.test('rolls back an interruption between task insert and operation binding',async()=>{
    await assert.rejects(bind(),/injected_interruption/);
    assert.equal((await db.query('select count(*)::int n from ai_tasks')).rows[0].n,0);
    assert.deepEqual((await db.query('select output from studio_run_steps')).rows[0].output,{dispatch_state:'reserved'});
    await db.exec('alter table ai_task_steps drop constraint injected_interruption');
  });
  await t.test('two resumes after a lost binding reply return one durable original',async()=>{
    // Two independent HTTP clients exercise the real local binding SQL.
    // A provider is deliberately not contacted in this isolation suite.
    const server = createServer(async (_request, response) => {
      try { response.end(JSON.stringify(await bind())); }
      catch { response.statusCode=500; response.end('{}'); }
    });
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    let one,two;
    try {
      const url = `http://127.0.0.1:${server.address().port}/resume`;
      const request = async (session) => {
        const r=await fetch(url,{method:'POST',headers:{'x-fixture-session':session}});
        assert.equal(r.status,200);
        return r.json();
      };
      [one,two]=await Promise.all([request('device-one'),request('device-two')]);
    } finally { await new Promise(resolve=>server.close(resolve)); }
    assert.equal(one.id,two.id);
    assert.equal(hasOriginalDispatchProof(one),true);
    assert.deepEqual((await db.query('select output from studio_run_steps')).rows[0].output,{task_id:one.id,dispatch_state:'ready'});
  });
  await t.test('parallel simulated request produces only one task, PR, and deployment receipt',async()=>{
    const emitted=[];
    async function resume(){
      const row=await bind();
      if (!hasOriginalDispatchProof(row)) return;
      const claim=await db.query("update ai_tasks set status='running',attempts=attempts+1 where id=$1 and status='planning' and attempts=0 returning id",[row.id]);
      if(claim.rows.length) emitted.push('PR','deployment');
    }
    await Promise.all([resume(),resume()]);
    await resume();
    assert.deepEqual(emitted,['PR','deployment']);
    assert.equal((await db.query('select count(*)::int n from ai_tasks')).rows[0].n,1);
    await assert.rejects(bind({...task,correlation_id:'another:step'}),/STUDIO_ORIGINAL_STEP_MISMATCH/);
  });
 }finally{await db.close();}
});
