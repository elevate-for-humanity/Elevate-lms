import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const migration=readFileSync(new URL('../../supabase/migrations/20261221175108_enrollment_exam_safeguards.sql',import.meta.url),'utf8');
const u='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
const course='00000000-0000-4000-8000-000000000003', program='00000000-0000-4000-8000-000000000004';
const credential='00000000-0000-4000-8000-000000000005', enrollment='00000000-0000-4000-8000-000000000006';
let db;
async function setup(){
 db=new PGlite();
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz);
 CREATE TABLE public.courses(id uuid PRIMARY KEY,title text,program_id uuid,status text,metadata jsonb);
 CREATE TABLE public.credential_registry(id uuid PRIMARY KEY,is_active boolean,requires_exam boolean,metadata jsonb DEFAULT '{}');
 CREATE TABLE public.program_enrollments(id uuid PRIMARY KEY,user_id uuid,student_id uuid,program_id uuid,program_slug text,course_id uuid,status text,funding_source text);
 CREATE TABLE public.program_credentials(program_id uuid,credential_id uuid);
 CREATE TABLE public.billing_invoices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fulfillment_type text,fulfillment_payload jsonb,status text,total_cents bigint,customer_external_key text,customer_email text,provider_invoice_id text,paid_at timestamptz,currency text DEFAULT 'USD',created_at timestamptz DEFAULT now());
 CREATE TABLE public.exam_funding_authorizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),learner_id uuid,credential_id uuid,credential_attempt_id uuid,program_id uuid,funded_amount_cents bigint,funding_source text,funding_status text,funding_approved_by uuid,funding_approved_at timestamptz,updated_at timestamptz DEFAULT now());
 CREATE TABLE public.exam_bookings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),provider_invoice_id uuid,exam_type text,exam_name text,participant_count integer,fee_cents bigint);
 CREATE TABLE public.certiport_exam_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,exam_code text,course_id uuid,status text,voucher_code text);
 CREATE TABLE public.exam_authorizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,enrollment_id uuid,program_id uuid,credential_id uuid,status text,authorized_at timestamptz DEFAULT now(),expires_at timestamptz,updated_at timestamptz);
 CREATE TABLE public.exam_scheduling(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),authorization_id uuid,user_id uuid,program_id uuid,scheduled_date date,scheduled_time time,testing_center text,confirmation_number text);
 INSERT INTO auth.users VALUES('${u}','one@example.invalid',now()),('${other}','two@example.invalid',now());
 INSERT INTO public.courses VALUES('${course}','ICBP fixture','${program}','published','{"sourceVersion":"fixture-v1"}');
 INSERT INTO public.credential_registry VALUES('${credential}',true,true,'{"exam_identities":[{"provider":"certiport","code":"ICBP","version":"OD0123","language":"en-US","name":"ICBP"}]}');
 INSERT INTO public.program_enrollments VALUES('${enrollment}','${u}',NULL,'${program}','bookkeeping','${course}','active','SELF_PAY');
 INSERT INTO public.program_credentials VALUES('${program}','${credential}');`);
 await db.exec(migration);
 await db.exec('UPDATE exam_security.installation SET enforcement_enabled=true');
 const target=(await db.query(`INSERT INTO public.exam_course_targets(program_id,course_id,credential_id,source_version,provider,exam_code,exam_version,language,exam_name,official_source,reviewed_at,active)
 VALUES('${program}','${course}','${credential}','fixture-v1','certiport','ICBP','OD0123','en-US','ICBP','https://example.invalid/issuer',now(),true) RETURNING id`)).rows[0].id;
 const product=(await db.query(`INSERT INTO public.exam_voucher_products(provider,vendor_sku,exam_keys,delivery_channel,country,product_kind,retail_amount_cents,official_source,reviewed_at,valid_until,active)
 VALUES('certiport','NONBILLABLE-FIXTURE',ARRAY['ICBP:OD0123:en-US'],'CATC','US','exam_only',7600,'https://example.invalid/issuer',now(),now()+interval '1 day',true) RETURNING id`)).rows[0].id;
 return {target,product};
}
async function prepare(target,product,owner=u,entitlement=enrollment){return (await db.query('SELECT public.prepare_exam_selection($1,$2,$3,$4) AS s',[owner,target,entitlement,product])).rows[0].s;}
async function pay(s){
 const payload={selection_ids:[s.id],payer_id:u,exam_type:'certiport',exam_name:'ICBP',participant_count:1,add_on:false};
 const id=(await db.query("INSERT INTO public.billing_invoices(fulfillment_type,fulfillment_payload,status,total_cents,customer_external_key,customer_email) VALUES('testing_booking',$1,'draft',7600,$2,'one@example.invalid') RETURNING id",[JSON.stringify(payload),'user:'+u])).rows[0].id;
 await db.query("UPDATE public.billing_invoices SET status='paid',paid_at=now(),provider_invoice_id=$2 WHERE id=$1",[id,'fixture-'+id]);
 return id;
}
const evidence=()=>({recipient_user_id:u,unused:true,source:'nonbillable-fixture',expires_at:'2099-01-01T00:00:00Z',verified_by:other,verified_at:new Date().toISOString()});
test('PostgreSQL enforces exam entitlement, purchasing, scheduling and role boundaries',async t=>{
 const {target,product}=await setup();
 try{
 await t.test('staged installation blocks new proof issuance before activation',async()=>{
   await db.exec('BEGIN');
   try{await db.exec('UPDATE exam_security.installation SET enforcement_enabled=false');
     await assert.rejects(prepare(target,product),/EXAM_VALIDATION_NOT_ACTIVE/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('funded candidates can request the right exam without being charged again',async()=>{
   await db.exec('BEGIN');
   try{await db.query("UPDATE public.program_enrollments SET funding_source='WIOA' WHERE id=$1",[enrollment]);
     const choice=await prepare(target,product);assert.equal(choice.payment_path,'funded_review');
     await assert.rejects(db.query('SELECT public.validate_exam_checkout(ARRAY[$1::uuid],$2)',[choice.id,u]),/EXAM_FUNDED_PAYMENT_REQUIRES_REVIEW/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('voucher RPC is fail closed before activation and requires current funded approval',async()=>{
   await db.exec('BEGIN');
   try {
     await db.query("UPDATE public.program_enrollments SET funding_source='WIOA' WHERE id=$1",[enrollment]);
     const s=await prepare(target,product);
     const r=(await db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status) VALUES($1,'ICBP',$2,$3,$4,'pending') RETURNING id",[u,course,enrollment,s.id])).rows[0].id;
     const assign=()=>db.query("SELECT public.assign_verified_exam_voucher($1,'funded-fixture','nonbillable-fixture','2099-01-01',$2)",[r,other]);
     async function denied(pattern){await db.exec('SAVEPOINT voucher_denied');try{await assert.rejects(assign(),pattern);}finally{await db.exec('ROLLBACK TO SAVEPOINT voucher_denied; RELEASE SAVEPOINT voucher_denied');}}
     await db.exec('UPDATE exam_security.installation SET enforcement_enabled=false');
     await denied(/EXAM_VALIDATION_NOT_ACTIVE/);
     await db.exec('UPDATE exam_security.installation SET enforcement_enabled=true');
     const f=(await db.query("INSERT INTO public.exam_funding_authorizations(learner_id,credential_id,program_id,funding_source,funding_status,funded_amount_cents) VALUES($1,$2,$3,'grant','pending',7600) RETURNING id",[u,credential,program])).rows[0].id;
     await denied(/EXAM_FUNDING_APPROVAL_REQUIRED/);
     await db.query("UPDATE public.exam_funding_authorizations SET funding_status='approved',funding_approved_by=$2,funding_approved_at=now() WHERE id=$1",[f,other]);
     await assign();
     await db.exec('SAVEPOINT reuse_scenario');
     await db.query("UPDATE public.certiport_exam_requests SET status='completed' WHERE id=$1",[r]);
     const s2=await prepare(target,product);
     const r2=(await db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status) VALUES($1,'ICBP',$2,$3,$4,'pending') RETURNING id",[u,course,enrollment,s2.id])).rows[0].id;
     await db.exec('SAVEPOINT reuse');
     try { await assert.rejects(db.query("SELECT public.assign_verified_exam_voucher($1,'second-funded-fixture','nonbillable-fixture','2099-01-01',$2)",[r2,other]),/one_exam_funding_authorization_voucher/); } finally { await db.exec('ROLLBACK TO SAVEPOINT reuse; RELEASE SAVEPOINT reuse'); }
     await db.query("UPDATE public.certiport_exam_requests SET status='cancelled' WHERE id=$1",[r2]);
     await db.exec('SAVEPOINT terminal');
     try { await assert.rejects(db.query("UPDATE public.certiport_exam_requests SET status='pending' WHERE id=$1",[r2]),/EXAM_VOUCHER_STATUS_INVALID/); } finally { await db.exec('ROLLBACK TO SAVEPOINT terminal; RELEASE SAVEPOINT terminal'); }
     await db.exec('ROLLBACK TO SAVEPOINT reuse_scenario; RELEASE SAVEPOINT reuse_scenario');
     const a=(await db.query("INSERT INTO public.exam_authorizations(user_id,enrollment_id,program_id,credential_id,selection_id,status,expires_at) VALUES($1,$2,$3,$4,$5,'authorized',now()+interval '1 day') RETURNING id",[u,enrollment,program,credential,s.id])).rows[0].id;
     await db.query("UPDATE public.exam_funding_authorizations SET funding_status='denied' WHERE id=$1",[f]);
     await db.exec('SAVEPOINT revoked');
     try { await assert.rejects(db.query("SELECT public.schedule_verified_exam($1,'2027-01-05')",[a]),/EXAM_FUNDING_APPROVAL_REQUIRED/); } finally { await db.exec('ROLLBACK TO SAVEPOINT revoked; RELEASE SAVEPOINT revoked'); }
     assert.equal((await db.query('SELECT funding_authorization_id FROM public.certiport_exam_requests WHERE id=$1',[r])).rows[0].funding_authorization_id,f);
   } finally {await db.exec('ROLLBACK');}
 });
 await t.test('null enrollment status cannot bypass eligibility',async()=>{
   await db.exec('BEGIN');
   try{await db.query('UPDATE public.program_enrollments SET status=NULL WHERE id=$1',[enrollment]);
     await assert.rejects(prepare(target,product),/EXAM_ENROLLMENT_MISMATCH/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('an enrolled learner cannot omit enrollment to use external-candidate access',async()=>{
   await assert.rejects(prepare(target,product,u,null),/EXAM_ENROLLMENT_REQUIRED/);
 });
 await t.test('valid exact entitlement and product can prepare; wrong student cannot',async()=>{
   assert.equal((await prepare(target,product)).exam_code,'ICBP');
   await assert.rejects(prepare(target,product,other),/EXAM_ENROLLMENT_MISMATCH/);
 });
 await t.test('retired, stale, or incompatible product cannot prepare',async()=>{
   await db.exec('BEGIN');
   try {await assert.rejects(db.query("UPDATE public.exam_voucher_products SET exam_keys=ARRAY['ESB:v2:en-US'] WHERE id=$1",[product]),/EXAM_APPROVED_CATALOG_IMMUTABLE/);
   } finally {await db.exec('ROLLBACK');}
   await db.exec('BEGIN');
   try {await db.query('UPDATE public.exam_voucher_products SET active=false WHERE id=$1',[product]);
     await assert.rejects(prepare(target,product),/EXAM_PRODUCT_UNVERIFIED/);
   } finally {await db.exec('ROLLBACK');}
 });
 await t.test('course source change and withdrawn enrollment deny even existing choices',async()=>{
   const s=await prepare(target,product);
   await db.exec('BEGIN');
   try{await db.query("UPDATE public.program_enrollments SET status='withdrawn' WHERE id=$1",[enrollment]);
     await assert.rejects(db.query('SELECT public.validate_exam_checkout(ARRAY[$1::uuid],$2)',[s.id,u]),/EXAM_ENROLLMENT_MISMATCH/);
   }finally{await db.exec('ROLLBACK');}
   await db.exec('BEGIN');
   try{await db.query("UPDATE public.courses SET metadata='{}' WHERE id=$1",[course]);
     await assert.rejects(db.query('SELECT public.validate_exam_checkout(ARRAY[$1::uuid],$2)',[s.id,u]),/EXAM_COURSE_CHANGED/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('direct invoice bypass with no roster is rejected',async()=>{
   await assert.rejects(db.exec("INSERT INTO public.billing_invoices(fulfillment_type,fulfillment_payload,status,total_cents) VALUES('testing_booking','{}','draft',7600)"),/EXAM_ROSTER_REQUIRED/);
 });
 await t.test('selection binding and invoice reservation commit together and cannot be reused',async()=>{
   const s=await prepare(target,product); const payload={selection_ids:[s.id],payer_id:u,exam_type:'certiport',exam_name:'ICBP',participant_count:1,add_on:false};
   const invoice=await db.query("INSERT INTO public.billing_invoices(fulfillment_type,fulfillment_payload,status,total_cents,customer_external_key,customer_email) VALUES('testing_booking',$1,'draft',7600,$2,'one@example.invalid') RETURNING id",[JSON.stringify(payload),'user:'+u]);
   assert.equal((await db.query('SELECT billing_invoice_id FROM public.exam_selections WHERE id=$1',[s.id])).rows[0].billing_invoice_id,invoice.rows[0].id);
   await assert.rejects(db.query("INSERT INTO public.billing_invoices(fulfillment_type,fulfillment_payload,status,total_cents,customer_external_key,customer_email) VALUES('testing_booking',$1,'draft',7600,$2,'one@example.invalid')",[JSON.stringify(payload),'user:'+u]),/EXAM_SELECTION_ALREADY_BILLED/);
 });
 await t.test('immutable selections cannot be redirected to another learner',async()=>{
   const s=await prepare(target,product);
   await assert.rejects(db.query('UPDATE public.exam_selections SET student_id=$1 WHERE id=$2',[other,s.id]),/EXAM_SELECTION_IMMUTABLE/);
 });
 await t.test('direct voucher assignment requires recipient and unused evidence; reassignment forbidden',async()=>{
   const s=await prepare(target,product);
   await assert.rejects(db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status,voucher_code) VALUES($1,'ICBP',$2,$3,$4,'voucher_assigned','fixture-code')",[u,course,enrollment,s.id]),/EXAM_VOUCHER_EVIDENCE_REQUIRED/);
   const e=evidence();
   const request=(await db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status) VALUES($1,'ICBP',$2,$3,$4,'pending') RETURNING id",[u,course,enrollment,s.id])).rows[0].id;
   const assign=()=>db.query("SELECT public.assign_verified_exam_voucher($1,'fixture-code','nonbillable-fixture','2099-01-01',$2)",[request,other]);
   await assert.rejects(assign(),/EXAM_PAYMENT_EVIDENCE_REQUIRED/);
   await pay(s);
   await assign();
   await assert.rejects(db.query("UPDATE public.certiport_exam_requests SET voucher_evidence=jsonb_set(voucher_evidence,'{expires_at}','\"2098-01-01\"') WHERE id=$1",[request]),/EXAM_VOUCHER_REASSIGNMENT_FORBIDDEN/);
   await assert.rejects(db.query("UPDATE public.certiport_exam_requests SET status='pending' WHERE id=$1",[request]),/EXAM_VOUCHER_STATUS_INVALID/);
   await assert.rejects(db.query('DELETE FROM public.certiport_exam_requests WHERE id=$1',[request]),/EXAM_VOUCHER_REASSIGNMENT_FORBIDDEN/);
   await assert.rejects(db.query('UPDATE public.certiport_exam_requests SET user_id=$1 WHERE id=$2',[other,request]),/EXAM_VOUCHER_REASSIGNMENT_FORBIDDEN/);
   await assert.rejects(db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status,voucher_code,voucher_evidence) VALUES($1,'ICBP',$2,$3,$4,'voucher_assigned','other-fixture',$5)",[u,course,enrollment,s.id,e]),/duplicate key/);
 });
 await t.test('scheduling and authorization status update are atomic and retry-safe',async()=>{
   await db.exec("UPDATE public.certiport_exam_requests SET status='completed'");
   const s=await prepare(target,product);
   const auth=(await db.query("INSERT INTO public.exam_authorizations(user_id,enrollment_id,program_id,credential_id,selection_id,status,expires_at) VALUES($1,$2,$3,$4,$5,'authorized',now()+interval '1 day') RETURNING id",[u,enrollment,program,credential,s.id])).rows[0].id;
   await assert.rejects(db.query("SELECT public.schedule_verified_exam($1,'2027-01-05')",[auth]),/EXAM_VOUCHER_NOT_ASSIGNED/);
   assert.equal((await db.query('SELECT count(*) AS n FROM public.exam_scheduling WHERE authorization_id=$1',[auth])).rows[0].n,0);
   await pay(s);
   await db.query("INSERT INTO public.certiport_exam_requests(user_id,exam_code,course_id,enrollment_id,selection_id,status,voucher_code,voucher_evidence) VALUES($1,'ICBP',$2,$3,$4,'voucher_assigned','schedule-fixture',$5)",[u,course,enrollment,s.id,evidence()]);
   await db.query('UPDATE public.exam_voucher_products SET active=false WHERE id=$1',[product]);
   const first=(await db.query("SELECT public.schedule_verified_exam($1,'2027-01-05') AS id",[auth])).rows[0].id;
   const retry=(await db.query("SELECT public.schedule_verified_exam($1,'2027-01-05') AS id",[auth])).rows[0].id;
   assert.equal(first,retry);
   assert.equal((await db.query('SELECT status FROM public.exam_authorizations WHERE id=$1',[auth])).rows[0].status,'scheduled');
 });
 await t.test('wrong subject or payer, duplicate roster and extra participants fail closed',async()=>{
   await db.query('UPDATE public.exam_voucher_products SET active=true WHERE id=$1',[product]);
   const s=await prepare(target,product);
   await assert.rejects(db.query('SELECT public.verify_exam_selection($1,$2)',[s.id,other]),/EXAM_SELECTION_OWNER_MISMATCH/);
   await assert.rejects(db.query('SELECT public.validate_exam_checkout(ARRAY[$1::uuid],$2)',[s.id,other]),/EXAM_PAYER_MISMATCH/);
   await assert.rejects(db.query('SELECT public.validate_exam_checkout(ARRAY[$1::uuid,$1::uuid],$2)',[s.id,u]),/EXAM_ROSTER_REQUIRED/);
 });
 await t.test('a wrong exam cannot be attached to an enrolled credential, even if a product claims support',async()=>{
   await db.exec('BEGIN');
   try{
     await db.query("UPDATE public.exam_course_targets SET active=false WHERE id=$1",[target]);
     await assert.rejects(db.query("UPDATE public.exam_course_targets SET exam_code='ESB' WHERE id=$1",[target]),/EXAM_APPROVED_CATALOG_IMMUTABLE/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('existing exam identity history cannot be silently removed',async()=>{
   await assert.rejects(db.query("UPDATE public.credential_registry SET metadata='{}' WHERE id=$1",[credential]),/EXAM_IDENTITY_HISTORY_IMMUTABLE/);
 });
 await t.test('paid evidence is retained after enrollment revocation, while new fulfillment is denied',async()=>{
   const s=await prepare(target,product);const payload={selection_ids:[s.id],payer_id:u,exam_type:'certiport',exam_name:'ICBP',participant_count:1,add_on:false};
   const invoice=(await db.query("INSERT INTO public.billing_invoices(fulfillment_type,fulfillment_payload,status,total_cents,customer_external_key,customer_email) VALUES('testing_booking',$1,'draft',7600,$2,'one@example.invalid') RETURNING id",[JSON.stringify(payload),'user:'+u])).rows[0].id;
   await db.exec('BEGIN');
   try{
     await db.query("UPDATE public.program_enrollments SET status='withdrawn' WHERE id=$1",[enrollment]);
     await db.query("UPDATE public.billing_invoices SET status='paid' WHERE id=$1",[invoice]);
     assert.equal((await db.query('SELECT status FROM public.billing_invoices WHERE id=$1',[invoice])).rows[0].status,'paid');
     await assert.rejects(db.query("INSERT INTO public.exam_bookings(provider_invoice_id,exam_type,exam_name,participant_count,fee_cents) VALUES($1,'certiport','ICBP',1,7600)",[invoice]),/EXAM_ENROLLMENT_MISMATCH/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('historical examination outcomes can still be recorded after withdrawal',async()=>{
   const authorization=(await db.query("SELECT id FROM public.exam_authorizations WHERE status='scheduled' LIMIT 1")).rows[0].id;
   await db.exec('BEGIN');
   try{await db.query("UPDATE public.program_enrollments SET status='withdrawn' WHERE id=$1",[enrollment]);
     await db.query("UPDATE public.exam_authorizations SET status='passed' WHERE id=$1",[authorization]);
     assert.equal((await db.query('SELECT status FROM public.exam_authorizations WHERE id=$1',[authorization])).rows[0].status,'passed');
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('expired and unverified students cannot prepare another selection',async()=>{
   await db.exec('BEGIN');
   try{await db.query('UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1',[u]);
     await assert.rejects(prepare(target,product),/EXAM_IDENTITY_UNVERIFIED/);
   }finally{await db.exec('ROLLBACK');}
 });
 await t.test('anonymous/authenticated roles cannot call privileged selection functions or write catalogs',async()=>{
   for(const role of ['anon','authenticated']){
    await db.exec('BEGIN;SET LOCAL ROLE '+role);
    try{await assert.rejects(db.query('SELECT public.prepare_exam_selection($1,$2,$3,$4)',[u,target,enrollment,product]),/permission denied/);}finally{await db.exec('ROLLBACK');}
    await db.exec('BEGIN;SET LOCAL ROLE '+role);
    try{await assert.rejects(db.query('SELECT public.assign_verified_exam_voucher($1,$2,$3,$4,$5)',[u,'x','fixture','2099-01-01',other]),/permission denied/);}finally{await db.exec('ROLLBACK');}
   }
 });
 }finally{await db.close();}
});
