import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QA_DATABASE, TARGETS, validateFixture, verifyIdentity, verifyCatalogue } from './immersive-qa-fixture.mjs';
const learnerId = '00000000-0000-4000-8000-000000000001';
const commit = 'a'.repeat(40);
const email = 'qa-portal-e2e-123-immersive-learner@qa.invalid';
const receipt = { commit, runId: '123-immersive', database: QA_DATABASE, disposable: true, email, learnerId, accountingInteractionId: 'saved-lesson-605-simulation' };
const env = { NEXT_PUBLIC_SUPABASE_URL: QA_DATABASE, EXPECTED_LMS_SHA: commit, QA_PORTAL_E2E_RUN_ID: receipt.runId, E2E_LEARNER_EMAIL: email, E2E_LEARNER_PASSWORD: 'synthetic-placeholder', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-placeholder' };
test('exact isolated receipt permits a loopback test only', () => {
  assert.equal(validateFixture(receipt, env).learner, learnerId);
  for (const url of ['https://elevateforhumanity.org', 'http://localhost.evil.invalid', 'http://localhost:3002/path', 'http://user@localhost:3002', 'http://localhost:3002/?redirect=x']) {
    assert.throws(() => validateFixture(receipt, {...env, PLAYWRIGHT_LMS_URL:url}), /loopback/);
  }
  assert.throws(() => validateFixture(receipt, {...env, NEXT_PUBLIC_SUPABASE_URL:'https://production.supabase.co'}), /isolated QA/);
});
test('stale receipts, real learners and missing authorization fail closed', () => {
  for (const patch of [{commit:'b'.repeat(40)}, {runId:'123-other'}, {email:'student@example.com'}, {disposable:false}, {learnerId:'not-a-uuid'}, {accountingInteractionId:''}]) {
    assert.throws(() => validateFixture({...receipt,...patch},env));
  }
  assert.throws(() => validateFixture(receipt,{...env,SUPABASE_SERVICE_ROLE_KEY:''}), /credentials/);
});
test('session identity and independently retrieved QA auth metadata must match', () => {
  const f=validateFixture(receipt,env);
  const identity={id:learnerId,email};
  const auth={...identity,app_metadata:{qa_e2e:true,qa_run_id:receipt.runId,role:'student'}};
  verifyIdentity(identity,auth,f);
  assert.throws(()=>verifyIdentity({...identity,id:'other'},auth,f),/session/);
  for (const patch of [{qa_e2e:false},{qa_run_id:'wrong'},{role:'admin'}]) {
    assert.throws(()=>verifyIdentity(identity,{...auth,app_metadata:{...auth.app_metadata,...patch}},f),/metadata/);
  }
});
test('exact published lesson and active workbook section are required for each lab', () => {
  for (const t of Object.values(TARGETS)) {
    const w={id:'book',slug:t.workbook,is_active:true};
    const s={id:t.section,lesson_id:t.lesson,workbook_id:w.id};
    const l={id:t.lesson,course_id:t.course,slug:t.lessonSlug,is_published:true};
    verifyCatalogue(t,s,l,w);
    assert.throws(()=>verifyCatalogue(t,null,l,w),/section/);
    assert.throws(()=>verifyCatalogue(t,s,{...l,is_published:false},w),/published lesson/);
    assert.throws(()=>verifyCatalogue(t,s,l,{...w,is_active:false}),/active workbook/);
  }
});
