import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  parisMigrations, parisPolicyQuery, parisSchemaQuery,
  requireParisPolicyBaseline, requireParisSchema,
} from '../../scripts/supabase/paris-schema-gate.mjs';
import { PGlite } from '@electric-sql/pglite';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const t0='2026-10-10T01:00:00Z',t1='2026-10-10T02:00:00Z';

test('planner and reconciler commit only the current checkpoint and retain receipts',async(t)=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table studio_runs(id uuid primary key,user_id uuid,organization_id uuid,status text,context jsonb,idempotency_key text,result jsonb,failure jsonb,active_step_id uuid,completed_at timestamptz,updated_at timestamptz);
      create table studio_run_steps(id uuid primary key,run_id uuid,ordinal int,required bool,status text,input jsonb,output jsonb,evidence jsonb,error jsonb,started_at timestamptz,completed_at timestamptz,updated_at timestamptz);
      create table ai_tasks(id uuid primary key,studio_run_id uuid,studio_run_step_id uuid,status text,attempts int,execution_token uuid,updated_at timestamptz,started_at timestamptz,result_json jsonb,user_id uuid,tenant_id uuid);
      create table ai_memory(id uuid default gen_random_uuid() primary key,agent_id uuid,scope text,category text,key text,value text,content text,metadata jsonb,user_id uuid,tenant_id uuid,updated_at timestamptz);
      insert into studio_runs values ('${id(1)}','${id(2)}',null,'executing','{"plan_id":"plan"}','plan:plan','{"accepted_sha":"fixture-immutable","deployment_id":"deployment-7"}',null,'${id(3)}',null,'${t0}');
      insert into studio_run_steps values ('${id(3)}','${id(1)}',0,true,'running','{"plan_step_id":"step"}','{"task_id":"${id(4)}","deployment_id":"deployment-7"}','[]',null,'${t0}',null,'${t0}');
      insert into ai_tasks values ('${id(4)}','${id(1)}','${id(3)}','running',1,'${id(5)}','${t0}','${t0}',null,'${id(2)}',null);
    `);
    for(const file of ['20261204114500_project_studio_plan_checkpoint_atomically.sql','20261204115000_reconcile_studio_task_snapshot_atomically.sql']) {
      await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
    }
    const plan=(status,stepStatus,task=id(4))=>({id:'plan',status,steps:[{id:'step',status:stepStatus,task_id:task}]});
    const save=async(version,p,actor=id(2),tenant=null)=>(await db.query(
      'select public.project_studio_plan_checkpoint_v1($1,$2,$3,$4,$5,$6) revision',[id(1),actor,tenant,version,JSON.stringify(p),true])).rows[0].revision;
    const project=async(status,attempt,token,at,step)=>(await db.query(
      'select public.reconcile_studio_task_snapshot_v1($1,$2,$3,$4,$5,$6,$7,$8) changed',
      [id(4),status,attempt,token,at,step,JSON.stringify([{receipt:'verified fixture'}]),null])).rows[0].changed;
    await t.test('a wrong account, tenant, or replacement task cannot write',async()=>{
      assert.equal(await save(0,plan('running','running'),id(9)),null);
      assert.equal(await save(0,plan('running','running'),id(2),id(9)),null);
      assert.equal(await save(0,plan('running','running',id(9))),null);
      assert.equal((await db.query('select count(*)::int n from ai_memory')).rows[0].n,0);
    });
    await t.test('two planners at one revision produce only one checkpoint',async()=>{
      assert.deepEqual(await Promise.all([save(0,plan('running','running')),save(0,plan('running','running'))]),[1,null]);
      assert.equal((await db.query('select count(*)::int n from ai_memory')).rows[0].n,1);
    });
    await t.test('an interrupted transaction rolls back both projections',async()=>{
      await db.exec("alter table studio_runs add constraint fixture_interruption check (checkpoint_version < 2)");
      await assert.rejects(save(1,{...plan('running','running'),goal:'should roll back'}),/fixture_interruption/);
      assert.equal((await db.query('select checkpoint_version from studio_runs')).rows[0].checkpoint_version,1);
      assert.equal(JSON.parse((await db.query('select content from ai_memory')).rows[0].content).status,'running');
      assert.equal(JSON.parse((await db.query('select content from ai_memory')).rows[0].content).goal,undefined);
      await db.exec('alter table studio_runs drop constraint fixture_interruption');
    });
    await t.test('a delayed worker and expired ownership cannot replace current receipt',async()=>{
      await db.query("update ai_tasks set status='completed',attempts=2,execution_token=$1,updated_at=$2,result_json=$3",[id(6),t1,JSON.stringify({status:'completed',receipt:'actual'})]);
      assert.equal(await project('running',1,id(5),t0,'running'),false);
      assert.equal(await project('completed',2,id(5),t1,'verified'),false);
      assert.equal(await project('completed',2,id(6),t1,'verified'),true);
      assert.equal((await db.query('select status from studio_runs')).rows[0].status,'executing');
      assert.equal(await project('running',1,id(5),t0,'running'),false);
    });
    await t.test('a stale planner cannot erase the accepted SHA, deployment or task ID',async()=>{
      const note=async (outcome,status,attempt,token,updatedAt)=>(await db.query(
        'select public.note_studio_planner_step_outcome_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) revision',
        [id(1),id(3),id(2),null,1,id(4),outcome,JSON.stringify({failure:'late fixture'}),status,attempt,token,updatedAt])).rows[0].revision;
      assert.equal(await note('failed','running',1,id(5),t0),null);
      assert.equal((await db.query('select status from studio_run_steps')).rows[0].status,'verifying');
      assert.equal(await save(1,plan('done','done')),null);
      assert.equal(await note('verified','completed',2,id(6),t1),2);
      assert.equal(await note('failed','completed',2,id(6),t1),null);
      assert.equal(await save(2,plan('running','running')),null);
      assert.equal(await save(2,plan('done','done')),3);
      const saved=(await db.query('select public.load_studio_plan_checkpoint_v1($1,$2,$3) as value',[id(2),null,'plan'])).rows[0].value;
      assert.equal(saved.checkpoint_version,3);
      assert.equal(JSON.parse(saved.content).status,'done');
      assert.equal(await save(1,plan('failed','failed')),null);
      const run=(await db.query('select status,result from studio_runs')).rows[0];
      assert.deepEqual(run,{status:'completed',result:{accepted_sha:'fixture-immutable',deployment_id:'deployment-7'}});
      const step=(await db.query('select status,output from studio_run_steps')).rows[0];
      assert.equal(step.status,'verified');assert.equal(step.output.task_id,id(4));assert.equal(step.output.deployment_id,'deployment-7');
      assert.deepEqual(step.output.task_receipt,{status:'completed',receipt:'actual'});
    });
  }finally{await db.close();}
});


test('rehearses the ninth checkpoint migration after the protected synthetic baseline', async () => {
  // A default PGlite instance is disposable in-memory WASM PostgreSQL. This
  // test uses no URL, connection pool, on-disk directory or external credentials.
  const db = new PGlite();
  const read = path => readFile(new URL(path, import.meta.url));
  const applyPinned = async (path, sha256) => {
    const source = await read(path);
    assert.equal(createHash('sha256').update(source).digest('hex'), sha256, path);
    await db.exec(source.toString('utf8'));
  };
  const policies = async () => (await db.query(parisPolicyQuery)).rows[0].paris_policy_state;
  const schema = async () => (await db.query(parisSchemaQuery)).rows[0].paris_schema_state;
  const readback = async () => {
    const acl = await db.query(`
      select p.oid::regprocedure::text as signature, p.proowner, p.prosecdef, p.proconfig,
        coalesce(p.proacl, acldefault('f',p.proowner))::text as acl
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public'
        and p.proname not in ('claim_studio_run_step_atomic_v2',
          'load_studio_plan_checkpoint_v2','project_studio_plan_checkpoint_v2')
      order by signature`);
    const ledger = await db.query(`
      select id,fingerprint,ledger_revision::text
      from public.paris_code_repairs order by id`);
    const ledgerFunctions = await db.query(`
      select p.oid::regprocedure::text as signature, p.prosrc
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public'
        and p.proname in ('advance_paris_repair_ledger_revision_v1','record_exact_paris_merge_receipt_v1')
      order by signature`);
    return { acl: acl.rows, ledger: ledger.rows, ledgerFunctions: ledgerFunctions.rows };
  };
  try {
    assert.deepEqual((await db.query(
      "select table_name from information_schema.tables where table_schema='public'",
    )).rows, []);
    await db.exec((await read('../../scripts/supabase/paris-schema-qa-fixture.sql')).toString('utf8'));
    const baselinePolicies = await policies();
    requireParisPolicyBaseline(baselinePolicies);
    assert.equal(parisMigrations.length, 8);
    for (const { version, name, sha256 } of parisMigrations) {
      await applyPinned(`../../supabase/migrations/${version}_${name}.sql`, sha256);
    }
    requireParisSchema(await schema());
    requireParisPolicyBaseline(baselinePolicies, await policies());
    const baseline = await readback();
    assert.deepEqual(baseline.ledger, [{
      id: '00000000-0000-0000-0000-000000000001', fingerprint: 'existing', ledger_revision: '0',
    }]);

    await db.exec((await read('../fixtures/paris/checkpoint-qa-overlay.sql')).toString('utf8'));
    await applyPinned(
      '../../supabase/migrations/20261204120000_atomic_studio_checkpoint_revisions.sql',
      '3a70dc0d865f3c601b97e8703ea5a8cdd3937e0e531ef6ae523c972f8679484e',
    );
    requireParisPolicyBaseline(baselinePolicies, await policies());
    // The old protected body's hash is expected to change for some RPCs, but
    // the protected columns/trigger and prior ACL and ledger state may not.
    const postMigrationSchema = await schema();
    assert.equal(postMigrationSchema.columns, true);
    assert.equal(postMigrationSchema.ledger_trigger, true);
    assert.deepEqual(await readback(), baseline);

    await db.exec((await read('../fixtures/paris/checkpoint-qa-regression.sql')).toString('utf8'));
    requireParisPolicyBaseline(baselinePolicies, await policies());
    assert.deepEqual(await readback(), baseline);
  } finally {
    await db.close();
  }
});

test('pinned merge-fence phase reads back exact v10 bodies and retains existing policies and ledger', async () => {
  const { parisReviewedMigrations, parisCheckpointSchemaQuery, parisMergeFenceSchemaQuery } =
    await import('../../scripts/supabase/paris-schema-gate.mjs');
  const db = new PGlite();
  const from = path => readFile(new URL(path, import.meta.url), 'utf8');
  const check = async query => (await db.query(query)).rows[0].paris_schema_state;
  const policy = async () => (await db.query(parisPolicyQuery)).rows[0].paris_policy_state;
  const ledger = async () => (await db.query('select id,fingerprint,ledger_revision::text from paris_code_repairs order by id')).rows;
  const apply = async ({ version, name, sha256 }) => {
    const body=await from('../../supabase/migrations/'+version+'_'+name+'.sql');
    assert.equal(createHash('sha256').update(body).digest('hex'),sha256);
    await db.exec(body);
  };
  try {
    await db.exec(await from('../../scripts/supabase/paris-schema-qa-fixture.sql'));
    const beforePolicy=await policy();
    for (const migration of parisMigrations) await apply(migration);
    requireParisSchema(await check(parisSchemaQuery));
    await db.exec(await from('../fixtures/paris/checkpoint-qa-overlay.sql'));
    await apply(parisReviewedMigrations[8]);
    requireParisSchema(await check(parisCheckpointSchemaQuery));
    assert.equal((await check(parisMergeFenceSchemaQuery)).functions,false);
    const beforeLedger=await ledger();
    await db.exec("alter table public.paris_code_repairs add status text, add verification jsonb; create table public.paris_autopilot_policy(id boolean primary key,enabled boolean not null); insert into public.paris_autopilot_policy values(true,true)");
    await assert.rejects(apply(parisReviewedMigrations[9]),/QUIESCENCE_REQUIRED/);
    requireParisSchema(await check(parisCheckpointSchemaQuery));
    await db.exec('update public.paris_autopilot_policy set enabled=false where id=true');
    await apply(parisReviewedMigrations[9]);
    requireParisSchema(await check(parisMergeFenceSchemaQuery));
    assert.equal((await check(parisCheckpointSchemaQuery)).functions,false);
    requireParisPolicyBaseline(beforePolicy,await policy());
    assert.deepEqual(await ledger(),beforeLedger);
  } finally { await db.close(); }
});
