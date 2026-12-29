// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const db = new PGlite();
const migration = readFileSync('supabase/migrations/20261206055151_schedule_paid_store_subscription.sql','utf8');
const coverageMigration = readFileSync('supabase/migrations/20261206212100_preserve_paid_store_renewal_coverage.sql','utf8');
type Offer = { type: string; key: string; product: string; terms: Record<string, unknown> };
const offers: Offer[] = [
  {type:'platform_subscription', key:'organization:org', product:'platform-subscription', terms:{organization_id:'org',tenant_id:'tenant',billing_interval:'annual',plan_id:'professional'}},
  {type:'individual_app_subscription', key:'user:buyer', product:'individual-app-grants', terms:{user_id:'buyer',app_slug:'grants',plan_id:'starter'}},
  {type:'course_builder_subscription', key:'user:buyer', product:'individual-app-course-builder', terms:{user_id:'buyer',plan_id:'starter'}},
];
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const settle = (key=id(1)) => db.query<{id:string}>('select schedule_paid_store_subscription($1) as id',[key]);
const row = async () => (await db.query<Record<string, unknown>>('select *, next_invoice_date::text as due from billing_schedules')).rows[0];
async function invoice(offer=offers[0], seq=1, amount=49900) {
  await db.query(`insert into billing_invoices(id,provider,provider_invoice_id,status,paid_at,total_cents,fulfillment_type,
    fulfillment_payload,customer_external_key,customer_email,created_at,idempotency_key) values($1,'quickbooks',$2,'paid',
    '2028-02-29T23:59:00Z',$3,$4,$5,$6,'buyer@example.test','2028-02-20'::timestamptz + $7 * interval '1 hour',$2)`,
    [id(seq),'checkout-'+seq,amount,offer.type,JSON.stringify({...offer.terms,amount_cents:amount,renewal_name:'Selected product'}),offer.key,seq]);
}
// PGlite's cold WASM startup shares CPU with other suites on CI. Bound
// initialization separately, keeping the per-test billing assertions intact.
beforeAll(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create table billing_invoices(id uuid primary key,provider text,provider_invoice_id text,status text,paid_at timestamptz,
      total_cents bigint,fulfillment_type text,fulfillment_payload jsonb,customer_external_key text,customer_email text,
      created_at timestamptz,idempotency_key text,billing_schedule_id uuid);
    create table subscription_plans(id uuid primary key,slug text,active boolean,limits jsonb);
    create table organization_subscriptions(organization_id text,billing_provider text,provider_subscription_id text,status text,current_period_end timestamptz);
    create table licenses(organization_id text,tenant_id text,billing_provider text,provider_subscription_id text,status text,current_period_end timestamptz,expires_at timestamptz,ends_at timestamptz);
    create table billing_fulfillment_jobs(billing_invoice_id uuid,status text);
    create table billing_schedules(id uuid primary key default gen_random_uuid(),provider text,customer_external_key text,
      customer_name text,customer_email text,canonical_product_key text,product_name text,product_description text,
      cadence text,next_invoice_date date,status text,amount_cents bigint, collection_mode text default 'automatic',
      collection_provider text default 'paypal',provider_subscription_id text, provider_approval_url text,
      provider_status text default 'not_configured',fulfillment_type text,fulfillment_payload jsonb,updated_at timestamptz,
      unique(provider,customer_external_key,canonical_product_key));
    grant select,update,insert on all tables in schema public to service_role;`);
  await db.exec(migration);
  await db.exec(coverageMigration);
}, 30_000);
beforeEach(async () => { await db.exec('truncate billing_schedules,billing_invoices,billing_fulfillment_jobs,organization_subscriptions,licenses'); });
afterAll(async () => { await db.close(); });

it.each(offers)('starts one manual schedule for a paid $type and uses the original paid day',async offer=>{
  await invoice(offer);
  await db.exec('set role service_role');
  try { await settle(); await settle(); } finally { await db.exec('reset role'); }
  expect(await row()).toMatchObject({customer_external_key:offer.key,canonical_product_key:offer.product,collection_mode:'manual_invoice',
    collection_provider:'none',amount_cents:49900,due:offer===offers[0]?'2029-02-28':'2028-03-29',status:'active',
    store_checkout_invoice_id:id(1),fulfillment_type:offer.type,fulfillment_payload:expect.objectContaining(offer.terms)});
  expect((await db.query('select id from billing_schedules')).rows).toHaveLength(1);
});

it('rejects unpaid or mismatched invoices and grants no public execution',async()=>{
  await invoice();
  await db.exec("update billing_invoices set status='open'");
  await expect(settle()).rejects.toThrow('verified paid');
  await db.exec("update billing_invoices set status='paid',customer_external_key='another-org'");
  await expect(settle()).rejects.toThrow('terms are inconsistent');
  expect(await row()).toBeUndefined();
  expect((await db.query("select has_function_privilege('authenticated','schedule_paid_store_subscription(uuid)','execute') allowed")).rows[0]).toEqual({allowed:false});
});

it('preserves cancellations and billing dates on both linked renewals and historical renewal receipts',async()=>{
  await invoice();
  const schedule=(await settle()).rows[0].id;
  await db.exec("update billing_schedules set status='canceled',next_invoice_date='2029-07-14'");
  for (const seq of [2,3]) {
    await invoice(offers[0],seq);
    await db.query('update billing_invoices set idempotency_key=$1,billing_schedule_id=$2 where id=$3',[
      'schedule:'+schedule+':2029-07-14',seq===2?schedule:null,id(seq)]);
    await settle(id(seq));
  }
  await settle();
  expect(await row()).toMatchObject({status:'canceled',due:'2029-07-14',store_checkout_invoice_id:id(1)});
});

it('anchors an independently paid plan change and ignores replays and older checkouts',async()=>{
  await invoice(offers[1],1);await invoice(offers[1],2,99000);
  await settle(id(2));
  await db.exec("update billing_schedules set next_invoice_date='2028-06-01'");
  await settle(id(1));
  expect(await row()).toMatchObject({amount_cents:99000,store_checkout_invoice_id:id(2),due:'2028-06-01'});
  await invoice(offers[1],3,49999);
  await settle(id(3));
  expect(await row()).toMatchObject({amount_cents:49999,store_checkout_invoice_id:id(3),due:'2028-06-01'});
  await db.exec("update billing_schedules set next_invoice_date='2028-06-29'");
  await settle(id(3));
  expect(await row()).toMatchObject({due:'2028-06-29'});
});

it('does not bill last month\'s cadence after a paid switch to annual billing',async()=>{
  await invoice({...offers[0], terms:{...offers[0].terms,billing_interval:'monthly'}});
  await settle();
  await db.exec("update billing_schedules set next_invoice_date='2028-02-01'");
  await invoice(offers[0],2,99000);
  await settle(id(2));
  expect(await row()).toMatchObject({cadence:'annual',amount_cents:99000,due:'2029-02-28',store_checkout_invoice_id:id(2)});
  await invoice({...offers[0], terms:{...offers[0].terms,billing_interval:'monthly'}},3,9000);
  await db.exec(`insert into organization_subscriptions values ('org','quickbooks','schedule:org:platform-subscription','active','2028-03-29');
    insert into licenses values ('org','tenant','quickbooks','schedule:org:platform-subscription','active','2028-03-29','2028-03-29','2028-03-29');`);
  await settle(id(3));
  const expiry = (await db.query(`select to_char(s.current_period_end AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') as subscription,
    l.current_period_end::date::text as license,l.expires_at::date::text as expiration,l.ends_at::date::text as ends
    from organization_subscriptions s join licenses l using (organization_id)`)).rows[0];
  expect(expiry).toEqual({subscription:'2029-02-28 23:59', license:'2029-02-28', expiration:'2029-02-28', ends:'2029-02-28'});
  expect(await row()).toMatchObject({cadence:'monthly',amount_cents:9000,due:'2029-02-28',store_checkout_invoice_id:id(3)});
});

async function installPlatformAccess(end: string) {
  await db.query("insert into organization_subscriptions values ('org','quickbooks','schedule:org:platform-subscription','active',$1)", [end]);
  await db.query("insert into licenses values ('org','tenant','quickbooks','schedule:org:platform-subscription','active',$1,$1,$1)", [end]);
}

async function expectPlatformCoverage(end: string) {
  const { rows } = await db.query(`select s.current_period_end = $1::timestamptz as subscription,
    l.current_period_end = $1::timestamptz as license, l.expires_at = $1::timestamptz as expires, l.ends_at = $1::timestamptz as ends
    from organization_subscriptions s join licenses l using (organization_id)`, [end]);
  expect(rows).toEqual([{subscription:true,license:true,expires:true,ends:true}]);
  expect((await row()).due).toBe(end.slice(0,10));
}

it.each(['open','paid'])('uses the verified annual renewal payment and never the next invoice date (%s renewal)', async status => {
  const annual = offers[0];
  await invoice(annual);
  const scheduleId = (await settle()).rows[0].id;
  await invoice(annual,2);
  await db.query("update billing_invoices set billing_schedule_id=$1, status=$2, paid_at=case when $2='paid' then '2029-02-28 16:30Z'::timestamptz end where id=$3",
    [scheduleId, status, id(2)]);
  await db.exec("update billing_schedules set next_invoice_date='2030-03-05'");
  await invoice({...annual, terms:{...annual.terms,billing_interval:'monthly'}},3);
  await db.query("update billing_invoices set paid_at='2029-03-02 08:15Z' where id=$1", [id(3)]);
  await installPlatformAccess('2029-04-02T08:15:00Z');
  await settle(id(3));
  await expectPlatformCoverage(status === 'paid' ? '2030-02-28T16:30:00Z' : '2029-04-02T08:15:00Z');
});

it.each([
  ['changing plan', 'solo', ['courses'], 'professional', ['courses']],
  ['adding a paid feature', 'professional', ['courses'], 'professional', ['courses','analytics']],
  ['reordering unchanged add-ons', 'professional', ['analytics','courses'], 'professional', ['courses','analytics']],
] as const)('platform checkout carries forward only the purchased entitlement when %s', async (change, oldPlan, oldAddons, newPlan, newAddons) => {
  const annual = offers[0];
  await invoice({...annual, terms:{...annual.terms,plan_id:oldPlan,addon_codes:oldAddons}});
  await settle();
  await invoice({...annual, terms:{...annual.terms,plan_id:newPlan,addon_codes:newAddons,billing_interval:'monthly'}},2);
  await installPlatformAccess('2028-03-29T23:59:00Z');
  await settle(id(2));
  await expectPlatformCoverage(change === 'reordering unchanged add-ons' ? '2029-02-28T23:59:00Z' : '2028-03-29T23:59:00Z');
});

it('ignores paid renewal evidence for another tenant and never extends a suspended license', async () => {
  const annual = offers[0];
  await invoice(annual);
  const scheduleId = (await settle()).rows[0].id;
  await invoice({...annual,terms:{...annual.terms,tenant_id:'other-tenant'}},2);
  await db.query("update billing_invoices set billing_schedule_id=$1, paid_at='2029-03-01 16:30Z' where id=$2",[scheduleId,id(2)]);
  await invoice({...annual,terms:{...annual.terms,billing_interval:'monthly'}},3);
  await db.query("update billing_invoices set paid_at='2029-03-02 08:15Z' where id=$1",[id(3)]);
  await installPlatformAccess('2029-04-02T08:15:00Z');
  await db.exec("update licenses set status='suspended', expires_at='2029-01-01'");
  await settle(id(3));
  expect((await row()).due).toBe('2029-04-02');
  const {rows} = await db.query("select status, expires_at::date::text as expires from licenses");
  expect(rows).toEqual([{status:'suspended',expires:'2029-01-01'}]);
});

it('restarts canceled billing only for a checkout created after cancellation, and honors staff holds',async()=>{
  await invoice();await settle();
  await db.exec("update billing_schedules set status='canceled',updated_at='2028-02-20 02:30Z'");
  await invoice(offers[0],2);await settle(id(2));
  expect(await row()).toMatchObject({status:'canceled',store_checkout_invoice_id:id(1)});
  await invoice(offers[0],3);await settle(id(3));
  expect(await row()).toMatchObject({status:'active',due:'2029-02-28',store_checkout_invoice_id:id(3)});
  await db.exec("update billing_schedules set status='paused'");
  await invoice(offers[0],4);await settle(id(4));
  expect(await row()).toMatchObject({status:'paused',store_checkout_invoice_id:id(3)});
});

it('reconciles an existing delivered manual subscription without activating prior unpaid or automatic agreements',async()=>{
  await invoice();
  await db.exec(`insert into billing_fulfillment_jobs select id,'completed' from billing_invoices;
    insert into billing_schedules(provider,canonical_product_key,customer_external_key,fulfillment_type,status,next_invoice_date)
    values ('quickbooks','platform-subscription','organization:org','platform_subscription','active','2030-09-11'),
           ('quickbooks','individual-app-grants','user:unpaid','individual_app_subscription','paused',current_date+10);`);
  await db.exec(migration);
  await db.exec(coverageMigration);
  expect((await db.query("select store_checkout_invoice_id,collection_mode,next_invoice_date::text as due from billing_schedules where status='active'")).rows[0])
    .toEqual({store_checkout_invoice_id:id(1),collection_mode:'manual_invoice',due:'2030-09-11'});
  expect((await db.query("select store_checkout_invoice_id,status from billing_schedules where customer_external_key='user:unpaid'")).rows[0])
    .toEqual({store_checkout_invoice_id:null,status:'paused'});
  await invoice(offers[0],2);
  await db.exec("update billing_schedules set provider_subscription_id='existing-agreement' where status='active'");
  await expect(settle(id(2))).rejects.toThrow('collection agreement requires review');
});

it.each(['linked', 'historical'])('delays the next monthly bill after an outstanding annual renewal is paid (%s)', async link => {
  const annual = offers[0];
  await invoice(annual);
  const schedule = (await settle()).rows[0].id;
  await invoice(annual, 2);
  await db.query("update billing_invoices set billing_schedule_id=$1,idempotency_key=$2,status='open',paid_at=null where id=$3",
    [link === 'linked' ? schedule : null, 'schedule:'+schedule+':2029-02-28', id(2)]);
  await invoice({...annual, terms:{...annual.terms, billing_interval:'monthly'}}, 3, 9000);
  await db.query("update billing_invoices set paid_at='2029-03-02 08:15Z' where id=$1", [id(3)]);
  await settle(id(3));
  expect((await row()).due).toBe('2029-04-02');
  await db.query("update billing_invoices set status='paid',paid_at='2029-03-03 16:30Z' where id=$1", [id(2)]);
  await settle(id(2));
  await settle(id(2));
  expect(await row()).toMatchObject({due:'2030-03-03', cadence:'monthly', amount_cents:9000, store_checkout_invoice_id:id(3)});
});

it('keeps paid annual coverage on an independently purchased monthly restart after cancellation', async () => {
  const annual = offers[0];
  await invoice(annual);
  await settle();
  await db.exec("update billing_schedules set status='canceled',updated_at='2028-03-01'");
  await invoice({...annual, terms:{...annual.terms,billing_interval:'monthly'}}, 2, 9000);
  await db.query("update billing_invoices set created_at='2028-03-02 07:00Z',paid_at='2028-03-02 08:00Z' where id=$1", [id(2)]);
  await installPlatformAccess('2028-04-02T08:00:00Z');
  await settle(id(2));
  await expectPlatformCoverage('2029-02-28T23:59:00Z');
  expect(await row()).toMatchObject({status:'active',cadence:'monthly',amount_cents:9000,store_checkout_invoice_id:id(2)});
});

it.each([
  {variation:'changed plan', terms:{plan_id:'solo'}},
  {variation:'added feature', terms:{addon_codes:['analytics']}},
  {variation:'different tenant', terms:{tenant_id:'tenant-two'}},
])('keeps the current invoice date for an old renewal with $variation', async ({terms}) => {
  await invoice(offers[0]);
  const schedule = (await settle()).rows[0].id;
  await invoice({...offers[0],terms:{...offers[0].terms,...terms}}, 2);
  await db.query("update billing_invoices set billing_schedule_id=$1,paid_at='2030-01-02' where id=$2", [schedule,id(2)]);
  await settle(id(2));
  expect((await row()).due).toBe('2029-02-28');
});
