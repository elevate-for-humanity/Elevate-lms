import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const original = read('supabase/migrations/20261010065105_notification_delivery_claims.sql');
const repair = read('supabase/migrations/20261202185840_notification_delivery_claim_budget.sql');
const originalFunction = original.match(/create or replace function public\.claim_notification_outbox[\s\S]*?\n\$\$;/)[0];
const token = '33333333-3333-4333-8333-333333333333';
const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

test('notification claim preserves exact decisions while bounding duplicate comparisons', async t => {
  const db = new PGlite();
  try {
    await db.exec(read('tests/integration/phone-delivery/schema.sql'));
    await db.exec(original);
    await db.exec(originalFunction.replace('public.claim_notification_outbox(', 'public.claim_notification_outbox_baseline('));
    await db.exec(repair);
    await db.exec('delete from public.notification_outbox');

    async function transaction(run) {
      await db.exec('begin');
      try { return await run(); } finally { await db.exec('rollback'); }
    }
    async function insert(number, overrides = {}) {
      const value = {
        email: `fixture-${number}@example.invalid`, data: '{}', status: 'queued',
        template: 'enrollment_welcome', entity: null, entityType: null,
        ageSeconds: 3600, scheduledSeconds: -3600, attempts: 0, review: false,
        dead: false, processedSeconds: null, ...overrides,
      };
      await db.query(`insert into public.notification_outbox
        (id,to_email,template_key,template_data,status,entity_id,entity_type,created_at,
         scheduled_for,attempts,review_required,review_reason,dead_letter,processed_at)
        values ($1,$2,$3,$4::jsonb,$5,$6::uuid,$7,now()-$8*interval '1 second',
         now()+$9*interval '1 second',$10,$11,
         case when $11 then 'explicit_review_hold' end,$12,
         case when $13::integer is not null then now()+$13*interval '1 second' end)`,
      [uuid(number),value.email,value.template,value.data,value.status,value.entity,
        value.entityType,value.ageSeconds,value.scheduledSeconds,value.attempts,
        value.review,value.dead,value.processedSeconds]);
    }
    async function fixtures() {
      await insert(1,{email:'same@example.invalid',data:'{"lesson":"one","amount":1}',ageSeconds:7200});
      await insert(2,{email:'SAME@example.invalid',data:'{"amount":1.0,"lesson":"one"}'});
      await insert(3,{email:'same@example.invalid',data:'{"lesson":"two","amount":1}'});
      await insert(4,{email:'same@example.invalid',data:'{"lesson":"one","amount":1}',entity:uuid(900)});
      await insert(5,{email:'null@example.invalid',data:null,ageSeconds:7200});
      await insert(6,{email:'null@example.invalid',data:null});
      await insert(7,{email:'null@example.invalid',data:'null',ageSeconds:6000});
      await insert(8,{email:'null@example.invalid',data:'null'});
      await insert(9,{email:'sent@example.invalid',status:'sent',ageSeconds:7200});
      await insert(10,{email:'sent@example.invalid'});
      await insert(11,{email:'processing@example.invalid',status:'processing',processedSeconds:-60,ageSeconds:7200});
      await insert(12,{email:'processing@example.invalid'});
      await insert(13,{email:'tie@example.invalid'});
      await insert(14,{email:'tie@example.invalid'});
      await insert(15,{ageSeconds:172800,scheduledSeconds:-172800});
      await insert(16,{template:'portal_completion_reminder'});
      await insert(17,{scheduledSeconds:86400});
      await insert(18,{dead:true});
      await insert(19,{attempts:5});
      await insert(20,{review:true});
      await insert(21,{status:'processing',processedSeconds:-660});
    }
    async function claimAndSnapshot(name) {
      const claim = await db.query(`select id from public.${name}($1,50) order by id`,[token]);
      const snapshot = await db.query(`select id,status,attempts,review_required,review_reason,
        claim_token,processed_at is not null as processed,
        delivery_started_at is not null as delivery_started,provider_message_id
        from public.notification_outbox order by id`);
      return { claimed: claim.rows.map(r=>r.id), rows: snapshot.rows };
    }

    await t.test('matches the original function for NULL, JSON null, numeric equality, ordering and holds', async () => {
      const baseline = await transaction(async () => { await fixtures(); return claimAndSnapshot('claim_notification_outbox_baseline'); });
      const candidate = await transaction(async () => { await fixtures(); return claimAndSnapshot('claim_notification_outbox'); });
      assert.deepEqual(candidate,baseline);
      assert.deepEqual(candidate.claimed,[1,3,4,5,7,13].map(uuid));
      assert.ok(candidate.rows.every(r=>!r.delivery_started && r.provider_message_id === null));
    });

    await t.test('never repeats a claimed item and preserves the caller batch limit', () => transaction(async () => {
      for (let i=1;i<=7;i++) await insert(i);
      const first = (await db.query('select id from public.claim_notification_outbox($1,4)',[token])).rows;
      const second = (await db.query('select id from public.claim_notification_outbox($1,4)',[uuid(800)])).rows;
      assert.equal(first.length,4);
      assert.equal(second.length,3);
      assert.equal(new Set([...first,...second].map(r=>r.id)).size,7);
      assert.equal((await db.query('select id from public.claim_notification_outbox($1,4)',[uuid(801)])).rows.length,0);
    }));

    await t.test('preserves invoker authority and rejects public claim execution', async () => {
      const catalog = (await db.query(`select prosecdef,proconfig,
        has_function_privilege('anon',oid,'execute') as anon,
        has_function_privilege('authenticated',oid,'execute') as authenticated,
        has_function_privilege('service_role',oid,'execute') as service
        from pg_proc where oid='public.claim_notification_outbox(uuid,integer)'::regprocedure`)).rows[0];
      assert.equal(catalog.prosecdef,false);
      assert.deepEqual(catalog.proconfig,['search_path=public, pg_temp']);
      assert.equal(catalog.anon,false);
      assert.equal(catalog.authenticated,false);
      assert.equal(catalog.service,true);
      await transaction(async()=>{
        await db.exec('set local role authenticated');
        await assert.rejects(db.query('select * from public.claim_notification_outbox($1,4)',[token]),e=>e.code==='42501');
      });
    });

    await t.test('rejects invalid claim tokens and limits', async () => {
      for (const [claimToken,limit] of [[null,4],[token,0],[token,51]]) {
        await assert.rejects(db.query('select * from public.claim_notification_outbox($1,$2)',[claimToken,limit]),/Invalid notification claim/);
      }
    });

    await t.test('avoids cross-comparing unrelated content for the same recipient and template', () => transaction(async () => {
      for(let i=1;i<=250;i++) await insert(i,{email:'bulk@example.invalid',data:JSON.stringify({lesson:i}),status:i<=150?'sent':'queued'});
      await db.exec('analyze public.notification_outbox');
      function duplicateSelect(source) {
        const condition = source.match(/where o\.status = 'queued' and not o\.review_required and exists \([\s\S]*?\n  \);/)[0];
        return 'select count(*) from public.notification_outbox o '+condition;
      }
      async function plan(source) {
        return (await db.query('explain (analyze true, format json) '+duplicateSelect(source))).rows[0]['QUERY PLAN'][0];
      }
      const baseline = await plan(originalFunction), candidate = await plan(repair);
      function rejected(node) {
        return Number(node['Rows Removed by Join Filter']||0)+
          (node.Plans||[]).reduce((sum,p)=>sum+rejected(p),0);
      }
      assert.ok(rejected(baseline.Plan)>10000,'fixture must reproduce the quadratic comparison problem');
      assert.ok(rejected(candidate.Plan)<=100,'unrelated JSON content must not reach exact duplicate checks');
    }));
  } finally {
    await db.close();
  }
});
