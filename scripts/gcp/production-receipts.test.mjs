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
