import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {approvalsSatisfied, protectedMergeReadiness} from '../../lib/devstudio/own-engine/protected-merge-decision.mjs';
import {protectedMainPolicyVerified, requiredMainReviewCount, requiredMainChecks} from '../../lib/devstudio/own-engine/acceptance-contract.mjs';

// The generic event-driven auto-merge workflow was retired. Keep this contract
// entry point for existing CI consumers, but exercise the actual signed,
// exact-head protected merge authority rather than resurrecting auto-arming.
const workflow = readFileSync(new URL('../../.github/workflows/paris-protected-merge.yml', import.meta.url), 'utf8');
const driver = readFileSync(new URL('../paris-protected-merge.mjs', import.meta.url), 'utf8');
const head = 'a'.repeat(40);
const other = 'b'.repeat(40);
const check = {name:'CI Required Gate',status:'completed',conclusion:'success',app:{id:123}};
const policy = count => ({
  rules: [{type:'pull_request',parameters:{required_approving_review_count:count}},
    {type:'required_status_checks',parameters:{required_status_checks:[{context:'CI Required Gate',integration_id:123}]}}],
});
const pr = {number:2769,state:'open',merged:false,draft:false,base:{ref:'main'},head:{sha:head},user:{login:'author'}};
const input = {pr,expectedHeadSha:head,checks:[check],requiredChecks:requiredMainChecks(policy(0)),reviews:[],reviewerPermissions:{},requiredApprovalCount:0};
const review = (state,commit_id=head,login='maintainer') => ({state,commit_id,user:{login,type:'User'},submitted_at:'2026-11-28T00:00:00Z'});

test('retired event-driven auto-arming is not restored by the protected merge authority', () => {
  assert.equal(existsSync(new URL('../../.github/workflows/auto-merge-main.yml',import.meta.url)),false);
  assert.match(workflow,/^  workflow_dispatch:/m);
  assert.doesNotMatch(workflow,/^  pull_request(?:_target)?:/m);
  assert.match(workflow,/if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow,/expected_head_sha:\n\s+description:[^\n]+\n\s+required: true/);
  assert.match(workflow,/check_only:\n[\s\S]*?default: false/);
  assert.match(workflow,/group: paris-protected-merge\n\s+cancel-in-progress: false/);
});

test('retargeted, draft, closed and stale-head candidates cannot use protected merge', () => {
  assert.equal(protectedMergeReadiness(input).ready,true);
  for(const patch of [
    {base:{ref:'staging'}},{draft:true},{state:'closed'},{merged:true},{head:{sha:other}},
  ]) assert.equal(protectedMergeReadiness({...input,pr:{...pr,...patch}}).ready,false);
});

test('required status check must succeed for its pinned application on the exact validated head', () => {
  for(const checks of [
    [],[{...check,conclusion:'failure'}],[{...check,conclusion:'skipped'}],
    [{...check,status:'in_progress',conclusion:null}],[{...check,app:{id:456}}],
  ]) assert.equal(protectedMergeReadiness({...input,checks}).ready,false);
  assert.equal(protectedMergeReadiness({...input,expectedHeadSha:other}).ready,false);
});

test('zero-review policy must be explicit; positive policies still require an independent exact-head approval', () => {
  assert.equal(protectedMainPolicyVerified(policy(0)),true);
  assert.equal(requiredMainReviewCount(policy(0)),0);
  assert.equal(requiredMainReviewCount({}),null);
  assert.equal(protectedMainPolicyVerified({}),false);
  assert.equal(protectedMergeReadiness({...input,requiredApprovalCount:null}).ready,false);
  assert.equal(approvalsSatisfied(input).satisfied,true);
  const one={...input,requiredApprovalCount:1,reviewerPermissions:{maintainer:'write',author:'admin'}};
  assert.equal(approvalsSatisfied(one).satisfied,false);
  assert.equal(approvalsSatisfied({...one,reviews:[review('APPROVED',other)]}).satisfied,false);
  assert.equal(approvalsSatisfied({...one,reviews:[review('APPROVED',head,'author')]}).satisfied,false);
  assert.equal(approvalsSatisfied({...one,reviews:[review('APPROVED')]}).satisfied,true);
});

test('zero required reviews never overrides an authorized outstanding change request', () => {
  const blocked={...input,reviews:[review('CHANGES_REQUESTED')],reviewerPermissions:{maintainer:'write'}};
  assert.equal(protectedMergeReadiness(blocked).ready,false);
  assert.equal(approvalsSatisfied(blocked).satisfied,false);
  assert.equal(protectedMergeReadiness({...input,reviews:[review('COMMENTED')]}).ready,true);
});

test('signed driver checks authorization, ancestry, actual browser E2E, final policy and exact head before merge', () => {
  const merge=driver.indexOf('const merged = await gh(');
  const readOnly=driver.indexOf('if (checkOnly) {');
  assert.ok(driver.indexOf('await authorizeMerge();') < readOnly && readOnly > 0);
  assert.ok(driver.indexOf('await verifyExactHeadE2E(mergeToken);') < readOnly);
  assert.ok(driver.lastIndexOf('await verifyCurrentMainAncestor(mergeToken);') < merge);
  assert.ok(driver.lastIndexOf('await verifyExactHeadE2E(mergeToken);') < merge);
  assert.ok(driver.lastIndexOf('await verifyExactHeadE2E(mergeToken);') > readOnly);
  assert.ok(driver.indexOf('PARIS_MERGE_POLICY_CHANGED') < merge);
  assert.ok(driver.indexOf('PARIS_MERGE_HEAD_MOVED') < merge);
  assert.ok(driver.indexOf('PARIS_MERGE_CHECKS_REGRESSED') < merge);
  assert.match(driver.slice(readOnly,driver.indexOf('if (requiredApprovalCount > 0')), /return;/);
  assert.match(driver,/if \(requiredApprovalCount > 0 && !approvalsSatisfied/);
  assert.match(driver.slice(merge),/body: \{ sha: EXPECTED_HEAD_SHA, merge_method: 'squash'/);
  assert.doesNotMatch(driver,/--admin|--force|--bypass/);
});
