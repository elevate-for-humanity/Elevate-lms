import { councilReservationQuery } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { after, before, beforeEach, it } from 'node:test';

let db;
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key);
    create table public.video_jobs (id uuid primary key, video_url text, status text,
      lease_expires_at timestamptz, started_at timestamptz);`);
  for (const filename of [
    '20260913130000_paid_inference_control_plane.sql',
    '20260913133000_platform_scope_paid_inference.sql',
    '20260913143000_nullable_paid_inference_budgets.sql',
    '20260913150000_paid_inference_approval_dispatch.sql',
    '20260922021235_recover_course_media_paid_inference.sql',
    '20261207112200_reserve_studio_inference_commitments.sql',
  ]) await db.exec(readFileSync('supabase/migrations/' + filename, 'utf8'));
});
beforeEach(async () => {
  await db.exec(`truncate paid_inference_requests, paid_inference_artifacts, provider_usage_ledger;
    delete from paid_inference_policies;
    insert into paid_inference_policies (scope_key, daily_limit_micros, monthly_limit_micros,
      per_request_limit_micros, max_active_requests, approval_threshold_micros)
    values ('studio-chat',100,100,100,10,100);`);
});
after(async () => { await db?.close(); });

async function reserve(key, cost, operation = 'studio-council-advice') {
  const result = await db.query(`
    select * from reserve_paid_inference_v1('studio-chat',null,null,null,null,null,null,
      $1,$1,'openai','test-model',$3,$2)`, [key, cost, operation]);
  return result.rows[0];
}

for (const limit of ['daily_limit_micros', 'monthly_limit_micros']) {
  it('includes unbilled commitments in the ' + limit + ' cap', async () => {
    await db.exec(`update paid_inference_policies set ${limit}=100, ${limit === 'daily_limit_micros' ? 'monthly_limit_micros' : 'daily_limit_micros'}=null`);
    assert.equal((await reserve('first', 60)).decision, 'approved');
    assert.equal((await reserve('second', 41)).decision, 'budget_exceeded');
    assert.equal((await reserve('third', 40)).decision, 'approved');
  });
}

it('releases timed-out Council capacity while preserving the duplicate fence and one charge', async () => {
  await db.exec('update paid_inference_policies set max_active_requests=1');
  const first = await reserve('first', 60);
  assert.equal((await reserve('other', 40)).decision, 'provider_unavailable');
  await db.query('select claim_paid_inference_dispatch_v1($1)', [first.request_id]);
  await db.query("select finish_paid_inference_v1($1,'uncertain',16000)", [first.request_id]);
  assert.deepEqual(await reserve('first', 60), {decision: 'duplicate', request_id: first.request_id});
  assert.equal((await reserve('other', 41)).decision, 'budget_exceeded');
  assert.equal((await reserve('other', 40)).decision, 'approved');
  assert.deepEqual((await db.query('select status from provider_usage_ledger')).rows, [{status: 'uncertain'}]);
});

it('keeps unresolved non-Council transports under the existing concurrency limit', async () => {
  await db.exec('update paid_inference_policies set max_active_requests=1');
  const first = await reserve('ordinary', 20, 'other-studio-operation');
  await db.query('select claim_paid_inference_dispatch_v1($1)', [first.request_id]);
  await db.query("select finish_paid_inference_v1($1,'uncertain',16000)", [first.request_id]);
  assert.equal((await reserve('other', 10)).decision, 'provider_unavailable');
});

it('recognizes the reviewed reservation RPC only with the intended body and privileges', async () => {
  assert.equal((await db.query(councilReservationQuery)).rows[0].council_reservation_ready, true);
  await db.exec('grant execute on function public.reserve_paid_inference_v1(text,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,bigint) to authenticated');
  try {
    assert.equal((await db.query(councilReservationQuery)).rows[0].council_reservation_ready, false);
  } finally {
    await db.exec('revoke execute on function public.reserve_paid_inference_v1(text,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,bigint) from authenticated');
  }
});
