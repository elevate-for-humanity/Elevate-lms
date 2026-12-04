import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

test('canonical graph is atomic and both callers recover the same existing plan',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create table studio_runs(id uuid default gen_random_uuid() primary key, conversation_id uuid,user_id uuid,organization_id uuid,course_id uuid,command text,goal text,status text,context jsonb,idempotency_key text,unique(user_id,idempotency_key));
   create table studio_run_steps(id uuid default gen_random_uuid() primary key,run_id uuid,ordinal int,name text,specialist text,status text,required boolean,input jsonb,output jsonb,evidence jsonb,max_attempts int,unique(run_id,ordinal));
   create table studio_run_step_dependencies(step_id uuid,depends_on_step_id uuid,primary key(step_id,depends_on_step_id));
   create table studio_run_events(run_id uuid,event_type text,level text,message text,payload jsonb,constraint injected_loss check (event_type<>'run.created'));
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261204114000_create_studio_plan_graph_atomically.sql',import.meta.url),'utf8'));
  const run={user_id:id(1),organization_id:id(2),idempotency_key:'plan:fixture',context:{plan_id:'fixture'},goal:'fixture'};
  const steps=['first','second'].map((k,ordinal)=>({ordinal,name:k,status:'pending',required:true,input:{plan_step_id:k},output:{},evidence:[],max_attempts:2}));
  const deps=[{step_key:'second',depends_on_key:'first'}];
  const ensure=async (r=run,ss=steps,dd=deps)=>(await db.query('select public.ensure_studio_plan_graph_v1($1,$2,$3) as graph', [JSON.stringify(r),JSON.stringify(ss),JSON.stringify(dd)])).rows[0].graph;
  await assert.rejects(ensure(),/injected_loss/);
  assert.equal((await db.query('select count(*)::int n from studio_runs')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from studio_run_steps')).rows[0].n,0);
  await db.exec('alter table studio_run_events drop constraint injected_loss');
  const [a,b]=await Promise.all([ensure(),ensure()]);
  assert.deepEqual(a,b);
  assert.equal((await db.query('select count(*)::int n from studio_runs')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from studio_run_events')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from studio_run_step_dependencies')).rows[0].n,1);
  await assert.rejects(ensure({...run,organization_id:id(8)}),/STUDIO_ORIGINAL_GRAPH_MISMATCH/);
  await assert.rejects(ensure(run,steps,[{step_key:'second',depends_on_key:'missing'}]),/STUDIO_ORIGINAL_GRAPH_INCOMPLETE/);
  assert.deepEqual(await ensure(),a);
 }finally{await db.close();}
});
