import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyParisPhaseError,describeParisPhaseFailure} from '../../lib/devstudio/paris-phase-error.mjs';

test('planner inspection and source evidence rejection are not mislabeled upstream gateway outages',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION')),
    {errorCode:'PARIS_PLANNER_REPEATED_INSPECTION',status:422});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_WORKFLOW_FAILED_JOB_REQUIRED')),
    {errorCode:'PARIS_WORKFLOW_FAILED_JOB_REQUIRED',status:422});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED')),
    {errorCode:'PARIS_REPAIR_PLANNING_DEADLINE_REACHED',status:422});
});

test('gateway errors remain errors and private provider messages cannot escape',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_GITHUB_HTTP_503')),
    {errorCode:'PARIS_GITHUB_HTTP_503',status:502});
  assert.deepEqual(classifyParisPhaseError(new Error('private provider message token xyz')),
    {errorCode:'PARIS_REPAIR_PHASE_FAILED',status:502});
  assert.deepEqual(classifyParisPhaseError({code:'23514',message:'private SQL details'}),
    {errorCode:'PARIS_DATABASE_23514',status:502});
});

test('authorization failures retain an explicit failed authorization code',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED')),
    {errorCode:'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED',status:403});
});

// The workflow only receives an allow-listed code. The redacted diagnostic is
// the log-only signal that turns an unattributed 502 into a named cause.
test('a provider transport failure is named instead of falling into the 502 bucket',()=>{
  const failure=describeParisPhaseFailure(new Error('Configured AI provider "elevate" failed: HTTP 502 Bad Gateway'));
  assert.equal(failure.errorCode,'PARIS_PROVIDER_TRANSPORT_FAILURE');
  assert.equal(failure.status,503);
});

test('an open provider circuit is reported with its own code',()=>{
  const failure=describeParisPhaseFailure(new Error('Configured AI provider "elevate" failed; Circuit "ai:elevate" is open. Retry after 30s.'));
  assert.equal(failure.errorCode,'PARIS_PROVIDER_CIRCUIT_OPEN');
});

test('the redacted diagnostic never discloses a bearer token, jwt or key',()=>{
  const failure=describeParisPhaseFailure(new Error(
    'fetch failed for Authorization: Bearer sk-live-abcdef1234567890 and api_key=supersecretvalue eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig'));
  assert.ok(!failure.diagnostic.includes('sk-live-abcdef1234567890'));
  assert.ok(!failure.diagnostic.includes('supersecretvalue'));
  assert.ok(!failure.diagnostic.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'));
  assert.ok(failure.diagnostic.includes('<redacted>'));
  assert.ok(failure.diagnostic.length<=401);
});

test('the nested cause is redacted, not just the primary message',()=>{
  const inner=new Error('upstream rejected Authorization: Bearer sk-live-abcdef1234567890');
  const outer=new Error('provider call failed',{cause:inner});
  const failure=describeParisPhaseFailure(outer);
  assert.ok(failure.cause, 'the cause must be preserved for diagnosis');
  assert.ok(!failure.cause.includes('sk-live-abcdef1234567890'),'the cause must not leak the token');
  assert.ok(failure.cause.includes('<redacted>'));
  // A jwt-bearing cause is also redacted and bounded.
  const jwtCause=describeParisPhaseFailure(new Error('outer',{cause:new Error('x eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig')}));
  assert.ok(!jwtCause.cause.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'));
  assert.ok(jwtCause.cause.length<=401);
});


test('an actual GitHub branch-write refusal is distinct from an upstream GitHub 5xx',()=>{
  const branch='GITHUB_APP_403_BRANCH: GitHub App cannot create branches in elevate-for-humanity/Elevate-lms.; provider message: Resource not accessible by integration';
  for(const message of [branch,'PARIS_PATCH_FAILED: '+branch])
    assert.deepEqual(classifyParisPhaseError(new Error(message)),{errorCode:'GITHUB_APP_403_BRANCH',status:403});
  assert.deepEqual(classifyParisPhaseError(new Error('GITHUB_BRANCH_AUTHORITY_UNKNOWN: GitHub did not report repository permissions')),
    {errorCode:'GITHUB_BRANCH_AUTHORITY_UNKNOWN',status:403});
  for(const [message,code] of [
    ['GitHub API 502 for /git/refs: GitHub API error (502); provider message: Bad Gateway','PARIS_GITHUB_HTTP_502'],
    ['PARIS_PATCH_FAILED: GitHub API 503 for /git/ref/heads/main: unavailable','PARIS_GITHUB_HTTP_503'],
    ['GITHUB_BRANCH_AUTHORITY_CHECK_HTTP_502','PARIS_GITHUB_HTTP_502'],
    ['GITHUB_BRANCH_AUTHORITY_CHECK_HTTP_403','PARIS_GITHUB_HTTP_403'],
  ]){
    const classified=classifyParisPhaseError(new Error(message));
    assert.deepEqual(classified,{errorCode:code,status:502});
    assert.notEqual(classified.errorCode,'GITHUB_APP_403_BRANCH');
  }
  assert.deepEqual(classifyParisPhaseError(new Error('GitHub API 404 for /git/refs: not found')),
    {errorCode:'PARIS_REPAIR_PHASE_FAILED',status:502});
});

test('a GitHub transport failure is attributed to the GitHub dependency at 503, never unattributed',()=>{
  const coded=new Error('PARIS_GITHUB_TRANSPORT_FAILURE: GET /repos/elevate-for-humanity/Elevate-lms/git/ref/heads/main');
  coded.code='PARIS_GITHUB_TRANSPORT_FAILURE';
  assert.deepEqual(classifyParisPhaseError(coded),
    {errorCode:'PARIS_GITHUB_TRANSPORT_FAILURE',status:503});
  // The message alone (code lost across a serialization boundary) classifies
  // the same way.
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_GITHUB_TRANSPORT_FAILURE: POST /repos/elevate-for-humanity/Elevate-lms/git/refs')),
    {errorCode:'PARIS_GITHUB_TRANSPORT_FAILURE',status:503});
  const described=describeParisPhaseFailure(coded);
  assert.equal(described.errorCode,'PARIS_GITHUB_TRANSPORT_FAILURE');
  assert.equal(described.status,503);
});

test('a bare timeout outside the GitHub transport keeps its existing unattributed classification',()=>{
  // Non-GitHub fetches (search, workflow-log reads) still surface their own
  // timeouts; this fix attributes only the githubJson dependency and must
  // not reclassify anything else.
  const failure=describeParisPhaseFailure(new Error('The operation was aborted due to timeout'));
  assert.equal(failure.errorCode,'PARIS_UPSTREAM_TRANSPORT_UNATTRIBUTED');
  assert.equal(failure.status,503);
});

test('serialized planner transport exhaustion retains its attribution without matching unrelated text',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_GITHUB_TRANSPORT_FAILURE: GET /repos/example/project')),
    {errorCode:'PARIS_GITHUB_TRANSPORT_FAILURE',status:503});
  assert.deepEqual(classifyParisPhaseError(new Error('untrusted text PARIS_GITHUB_TRANSPORT_FAILURE')),
    {errorCode:'PARIS_REPAIR_PHASE_FAILED',status:502});
});

test('a zero-write planner completion is attributed to its named code, with or without the recorded reason',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE')),
    {errorCode:'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE',status:422});
  // The engine appends the planner's stated reason after the code; the
  // reason is diagnostic text and must not push the failure into the
  // generic PARIS_REPAIR_PHASE_FAILED bucket.
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: Inspected the source again: no change is needed.')),
    {errorCode:'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE',status:422});
  const failure=describeParisPhaseFailure(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE: no change is needed.'));
  assert.equal(failure.errorCode,'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE');
  assert.equal(failure.status,422);
  // A near-miss code is not this settle and keeps the generic bucket.
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_PATCH_FAILED: PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE_EXTRA')),
    {errorCode:'PARIS_REPAIR_PHASE_FAILED',status:502});
});

test('the signed-run authority refusal is a classified 403, not a 502',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('REPAIR_WORKFLOW_AUTHORITY_REQUIRED')),
    {errorCode:'REPAIR_WORKFLOW_AUTHORITY_REQUIRED',status:403});
});

test('bounded-parallelism states classify by name at the route (Dec 24, 2026)',()=>{
  // A full house is backpressure (503), never an error bucket.
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_REPAIR_AT_CAPACITY')),
    {errorCode:'PARIS_REPAIR_AT_CAPACITY',status:503});
  // Same-target conflicts are 409s, bare or carrying the occupier id
  // the admission path appends as a diagnostic suffix.
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED')),
    {errorCode:'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED',status:409});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED: d94c4c8d-25f0-4b59-bd52-d5de2a3c8b6c')),
    {errorCode:'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED',status:409});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED')),
    {errorCode:'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED',status:409});
  // A raw 23505 naming either active-set index classifies by name
  // instead of falling into PARIS_DATABASE_23505 — the exact bucket
  // that hid the Dec 24 slot conflict as a bare SQLSTATE.
  assert.deepEqual(classifyParisPhaseError({code:'23505',message:'duplicate key value violates unique constraint "paris_code_repairs_one_active_per_source"'}),
    {errorCode:'PARIS_ACTIVE_REPAIR_TARGET_OCCUPIED',status:409});
  assert.deepEqual(classifyParisPhaseError({code:'23505',message:'duplicate key value violates unique constraint "paris_code_repairs_one_active"'}),
    {errorCode:'PARIS_ACTIVE_REPAIR_SLOT_OCCUPIED',status:409});
});

test('own-engine codes and their legacy spellings classify identically (dual-read)',()=>{
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_OWN_ENGINE_WAIT_DEADLINE')),
    {errorCode:'PARIS_OWN_ENGINE_WAIT_DEADLINE',status:504});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_OPENHANDS_WAIT_DEADLINE')),
    {errorCode:'PARIS_OPENHANDS_WAIT_DEADLINE',status:504});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_OPENHANDS_EXECUTION_FAILED')),
    {errorCode:'PARIS_OPENHANDS_EXECUTION_FAILED',status:502});
  assert.deepEqual(classifyParisPhaseError(new Error('PARIS_OPENHANDS_PROTECTED_REPAIR_BOUNDARY')),
    {errorCode:'PARIS_OPENHANDS_PROTECTED_REPAIR_BOUNDARY',status:422});
  assert.deepEqual(classifyParisPhaseError(new Error('OpenHands API 503: upstream unavailable')),
    {errorCode:'PARIS_OWN_ENGINE_TRANSPORT_FAILURE',status:503});
});
