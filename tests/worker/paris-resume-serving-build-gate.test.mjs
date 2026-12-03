import test from 'node:test';
import assert from 'node:assert/strict';
import {canResumeZeroWritePlannerRepair,servingBuildCarriesPlannerFix,PLANNER_PROPOSAL_FIX_MERGE_SHA} from '../../lib/ai/runtime/code-repair-policy.mjs';

const sha='a'.repeat(40);
// An otherwise fully eligible zero-write planner repair (mirrors the
// fixture in paris-zero-write-third-attempt.test.mjs): only the serving
// build proof varies across these tests.
const repair={
 status:'blocked',attempt_count:2,source_job_id:null,release_sha:null,
 candidate:{kind:'planner-checkpoint',checkpoint:{
  complete:false,writes:0,commits:[],changedFiles:[],baseSha:sha,headSha:sha,
  branch:'studio/verified-source-free',nextTurn:1
 }},
 attempt_history:[],verification:{},
 error_code:'PARIS_PATCH_FAILED: PARIS_REPAIR_PLANNING_DEADLINE_REACHED'
};

test('the gate pins the planner-proposal fix merge (PR #3064)',()=>{
 assert.equal(PLANNER_PROPOSAL_FIX_MERGE_SHA,'1b8b99348a99bc6b97e38d69d099fff26685ce55');
});

test('resume is refused on a pre-fix serving build',()=>{
 // e12606f9-class build: the fix merge is strictly ahead of it.
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'e'.repeat(40),comparisonStatus:'behind'}),false);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'e'.repeat(40),comparisonStatus:'diverged'}),false);
 assert.equal(servingBuildCarriesPlannerFix({sha:'e'.repeat(40),comparisonStatus:'behind'}),false);
});

test('resume is allowed only on a post-fix serving build',()=>{
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:'b'.repeat(40),comparisonStatus:'ahead'}),true);
 assert.equal(canResumeZeroWritePlannerRepair(repair,{sha:PLANNER_PROPOSAL_FIX_MERGE_SHA,comparisonStatus:'identical'}),true);
 assert.equal(servingBuildCarriesPlannerFix({sha:'b'.repeat(40),comparisonStatus:'ahead'}),true);
});

test('resume is refused when the serving build cannot be established',()=>{
 for(const proof of [
  undefined,null,{},
  {sha:'unknown',comparisonStatus:'ahead'},
  {sha:'b'.repeat(40)},
  {sha:'b'.repeat(40),comparisonStatus:null},
  {sha:'b'.repeat(40),comparisonStatus:'behind'},
  {comparisonStatus:'ahead'}
 ]) assert.equal(canResumeZeroWritePlannerRepair(repair,proof),false,JSON.stringify(proof));
 assert.equal(servingBuildCarriesPlannerFix(undefined),false);
 assert.equal(servingBuildCarriesPlannerFix({sha:'unknown',comparisonStatus:'identical'}),false);
});
