import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paidProgramCoverage, repairCoverage, trainingLinkCoverage } from './production-receipts.mjs';

test('zero blocked or a verified label cannot certify the repair queue', () => {
  assert.equal(repairCoverage([]).ok, false);
  assert.deepEqual(repairCoverage([{status:'verified'}, {status:'queued'}, {status:'blocked'}]),
    {total:3,certified:0,blocked:1,uncertified:1,outstanding:1,ok:false});
});

test('require a completed delivery, matching ledger, eligible access and the right student', () => {
  const invoice = {id:'i',customer_external_key:'user:u',paid_at:'2026-12-12',provider_invoice_id:'inv',total_cents:60000,
    fulfillment_payload:{enrollment_id:'e',student_id:'u',program_id:'p',amount_cents:60000}};
  const job = {billing_invoice_id:'i',fulfillment_type:'program_enrollment',status:'completed'};
  const enrollment = {id:'e',student_id:'u',program_id:'p',payment_reference:'i',status:'active',funding_source:'self_pay',
    payment_status:'paid',access_granted_at:'2026-12-12',access_status:'active',self_pay_application_verified_at:'2026-12-12'};
  const coverage = (patch, jobs=[job]) => paidProgramCoverage([invoice],jobs,[{...enrollment,...patch}],[]);
  assert.equal(coverage({}).ok,true);
  assert.equal(coverage({},[]).missingDelivery,1);
  assert.equal(coverage({student_id:'another'}).unmatched,1);
  assert.equal(coverage({payment_reference:'wrong'}).unmatched,1);
  assert.equal(coverage({paused_at:'2026-12-13'}).unconfirmedAccess,1);
  assert.equal(coverage({revoked_at:'2026-12-13'}).unconfirmedAccess,1);
  invoice.fulfillment_payload.program_holder_id='school';
  assert.equal(coverage({}).ok,false);
  assert.equal(paidProgramCoverage([invoice],[job],[{...enrollment,status:'pending'}],
    [{...invoice.fulfillment_payload,billing_invoice_id:'i'}]).ok,true);
});

test('production acceptance catches stale program links, empty lesson catalogs and reactivated training', () => {
  const active = [{id:'p'}];
  const links = [{program_id:'p', course_id:'c',is_required:true},{program_id:'archived',course_id:'gone'}];
  const courses = [{id:'c'}];
  const lessons = [{course_id:'c',is_published:true}];
  const permitted = {partner_name:'Cisco Networking Academy',is_active:true};
  const retired = {partner_name:'Google / Coursera',is_active:false};
  const verify = (catalog, content, partners) => trainingLinkCoverage(active, links, catalog, content, partners);
  assert.equal(verify(courses,lessons,[permitted,retired]).ok,true);
  assert.equal(verify([],lessons,[permitted]).requiredUnresolved,1);
  assert.equal(verify(courses,[],[permitted]).ok,false);
  assert.equal(verify(courses,lessons,[]).ok,false);
  assert.equal(verify(courses,lessons,[{...retired,is_active:true}]).restrictedActive,1);
});

test('retirement alone, unrelated optional links and changed costs cannot certify an equivalent course', async()=>{
  const {checkTrainingReplacements:check}=await import('../supabase/training-replacements.mjs');
  const source={id:'src',program_id:'p',partner_name:'Coursera',title:'Original',is_active:false,
    is_required:true,cost_cents:19900,payer_rule:'always_student',elevate_fee_cents:0};
  const target={...source,id:'dst',is_active:true,partner_name:'Approved partner',title:'Approved course',external_url:'https://example.org/course'};
  const approval={sourceId:'src',targetId:'dst',reference:'QA-01',sourceTitle:source.title,targetTitle:target.title,
    provider:target.partner_name,url:target.external_url};
  assert.equal(check([source,target]).requiredMissing,1);
  assert.equal(check([source,target],[approval]).ok,true);
  assert.equal(check([target],[approval]).ok,false);
  for (const change of [{is_required:false},{cost_cents:999},{is_active:false},{program_id:'other'},
    {external_url:'https://example.org/other'},{payer_rule:'sponsored'},{partner_name:'Unapproved'}])
    assert.equal(check([source,{...target,...change}],[approval]).ok,false);
});
