// Public curriculum identifiers only. No enrollment, credentials or learner data.
export const QA_DATABASE = 'https://isdgjcdabhxxozarmxta.supabase.co';
export const TARGETS = Object.freeze({
  accounting: Object.freeze({ workbook: 'intuit-bookkeeping-guided-practice', course: '2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285', section: 'd2097683-43e7-4644-b95f-7ba7fbd03696', lesson: '1ad624e3-956b-41d1-b577-67a46f4fc886', lessonSlug: 'saved-lesson-605' }),
  payroll: Object.freeze({ workbook: 'intuit-bookkeeping-guided-practice', course: '2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285', section: 'e1426cda-62cd-403e-946d-b5b0757e3891', lesson: '904e6a8d-dd97-4919-bbc7-20262a646c99', lessonSlug: 'saved-lesson-701' }),
  retail: Object.freeze({ workbook: 'business-esb-retail-projects', course: 'e9a2547c-ae03-418e-97fc-51377d438f8c', section: '9fabc046-6fb3-4cc8-85cf-c5658937e926', lesson: '31483a14-8965-42c2-98b5-2ee7afc7fc7e', lessonSlug: 'esb-v2-selling-price-unit-economics' }),
  business: Object.freeze({ workbook: 'business-esb-retail-projects', course: 'e9a2547c-ae03-418e-97fc-51377d438f8c', section: 'e7bac4eb-d539-4f49-8fdb-fea8f5a3ba7e', lesson: 'ccbb06ed-a235-4959-8d2f-be15eca9687c', lessonSlug: 'esb-v2-fixed-variable-breakeven' }),
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = /^[0-9a-f]{40}$/;
function requireCheck(value, message) {
  if (!value) throw new Error('Immersive QA preflight: ' + message);
}

// A release owner supplies a fresh, disposable run receipt; no fixture creation
// or account/enrollment changes are performed by this test.
export function validateFixture(receipt, env) {
  requireCheck(env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') === QA_DATABASE, 'isolated QA database required');
  const base = new URL(env.PLAYWRIGHT_LMS_URL || 'http://localhost:3002');
  requireCheck(base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)
    && !base.username && !base.password && base.pathname === '/' && !base.search && !base.hash, 'loopback LMS only');
  requireCheck(sha.test(env.EXPECTED_LMS_SHA || '') && receipt?.commit === env.EXPECTED_LMS_SHA, 'exact deployed source SHA required');
  requireCheck(/^[0-9]+(?:-[a-z0-9]+)*$/.test(receipt?.runId || '') && receipt.runId === env.QA_PORTAL_E2E_RUN_ID, 'run binding missing');
  const email = 'qa-portal-e2e-' + receipt.runId + '-learner@qa.invalid';
  requireCheck(receipt.email === email && env.E2E_LEARNER_EMAIL === email && uuid.test(receipt.learnerId || ''), 'disposable learner binding missing');
  requireCheck(receipt.database === QA_DATABASE && receipt.disposable === true, 'isolated fixture receipt required');
  requireCheck(typeof receipt.accountingInteractionId === 'string' && receipt.accountingInteractionId.length > 0 && receipt.accountingInteractionId.length <= 240, 'authored interaction binding missing');
  requireCheck(env.E2E_LEARNER_PASSWORD && env.SUPABASE_SERVICE_ROLE_KEY, 'runner credentials missing');
  return { base: base.origin, email, runId: receipt.runId, learner: receipt.learnerId, interaction: receipt.accountingInteractionId, commit: receipt.commit };
}

export function verifyIdentity(identity, auth, fixture) {
  requireCheck(identity?.id === fixture.learner && identity.email === fixture.email, 'LMS session does not match receipt');
  requireCheck(auth?.id === fixture.learner && auth.email === fixture.email
    && auth.app_metadata?.qa_e2e === true && auth.app_metadata?.qa_run_id === fixture.runId
    && auth.app_metadata?.role === 'student', 'QA auth metadata does not match receipt');
}

export function verifyCatalogue(target, section, lesson, workbook) {
  requireCheck(section?.id === target.section && section.lesson_id === target.lesson, 'workbook section is not mirrored');
  requireCheck(lesson?.id === target.lesson && lesson.course_id === target.course && lesson.slug === target.lessonSlug && lesson.is_published === true, 'published lesson is not mirrored');
  requireCheck(workbook?.id === section.workbook_id && workbook.slug === target.workbook && workbook.is_active === true, 'active workbook is not mirrored');
}
