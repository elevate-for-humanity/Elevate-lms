import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DISCOVERABLE_REPAIR_SOURCE,rememberSourcePaths,rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {recoverRepeatedInspection,checkInspectionBudget} from '../../lib/devstudio/paris-inspection-budget.mjs';
import {repairCompletionTokens,budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';
import {hasApplicationSourceCorrection,nextRepairActionConstraint,assertCommittedWriteReadback} from '../../lib/devstudio/paris-action-loop.mjs';

test('source discovery retains actual authorized workflow and GCP script paths',()=>{
 const workflow='.github/workflows/deploy-google-store-runtime.yml',script='scripts/gcp/repair-studio-browser-cloud-run.mjs';
 assert.deepEqual(rememberSourcePaths([], [workflow,script,'lib/ultimate-course-builder/core/production-handlers.ts']),
  [workflow,script,'lib/ultimate-course-builder/core/production-handlers.ts']);
 assert.deepEqual(recoverRepeatedInspection(['search:deploy'],{type:'search',query:'deploy'},[],[workflow,script]),{type:'read',path:workflow});
 assert.deepEqual(rankSourcePaths('Failed check: '+workflow,[{path:workflow,type:'blob'},{path:'tests/e2e/generic.spec.ts',type:'blob'}])[0],workflow);
 for(const unsafe of ['.github/workflows/../token.yml','scripts/gcp/.env','scripts/gcp/secret.json','lib/../credentials']) {
  assert.equal(DISCOVERABLE_REPAIR_SOURCE.test(unsafe)&&!unsafe.includes('..')&&!unsafe.includes('/.'),false);
 }
});
test('rank real course producer ahead of unrelated test files',()=>{
 const files=['tests/e2e/course-builder.spec.ts','lib/ultimate-course-builder/core/production-handlers.ts'].map(path=>({path,type:'blob'}));
 assert.equal(rankSourcePaths('REPAIR_PRODUCER_UNCHANGED:synchronization',files)[0],'lib/ultimate-course-builder/core/production-handlers.ts');
});
test('CPU inference receives a meaningful edit budget after source inspection',()=>{
 assert.equal(repairCompletionTokens('cpu',[]),384);
 assert.equal(repairCompletionTokens('cpu',['READ lib/ultimate-course-builder/core/production-handlers.ts: exact source']),1536);
 assert.equal(repairCompletionTokens('gpu',['READ lib/x.ts']),2400);
 const messages=budgetRepairMessages([
  {role:'system',content:'Authorize only reviewed changes. '.repeat(75)},
  {role:'user',content:JSON.stringify({task:'Fix narrow producer',observations:['READ lib/x.ts: '+ 'function broken() {}'.repeat(10)]})}
 ],8192,repairCompletionTokens('cpu',['READ lib/x.ts']),'cpu');
 assert.ok(JSON.parse(messages[1].content).observations.join(' ').includes('broken'));
});
const verifiedExcerpt = path => ({path,sha:'a'.repeat(40),excerpt:'verified source'});
test('model gets action-specific progression after one or two verified reads',()=>{
 assert.match(nextRepairActionConstraint(true,0),/NEXT JSON action should be replace/);
 assert.match(nextRepairActionConstraint(true,0,[],new Set(),[verifiedExcerpt('lib/foo.ts'),verifiedExcerpt('lib/bar.ts')]),/already read source files/);
 assert.match(nextRepairActionConstraint(false,1,['tests/regression.test.ts']),/Only non-application changes/);
 assert.match(nextRepairActionConstraint(false,1,['lib/ultimate-course-builder/core/producer.ts']),/source correction was committed/);
});
test('rejected read attempts cannot trigger edit guidance',()=>{
 for (const attempts of [['read:lib/missing.ts'],['read:lib/missing.ts','read:lib/other.ts']]) {
  assert.match(nextRepairActionConstraint(attempts,0),/Discover the most relevant application source file/);
 }
 assert.match(nextRepairActionConstraint(false,0),/Discover the most relevant application source file/);
 assert.match(nextRepairActionConstraint(false,0,[],new Set(),[verifiedExcerpt('lib/foo.ts')]),/Discover the most relevant application source file/);
});
test('duplicate or malformed excerpts do not manufacture independent reads',()=>{
 const foo=verifiedExcerpt('lib/foo.ts'), bar=verifiedExcerpt('lib/bar.ts');
 assert.match(nextRepairActionConstraint(true,0,[],new Set(),[foo,foo,null,{path:'lib/missing.ts'}]),/NEXT JSON action should be replace/);
 assert.match(nextRepairActionConstraint(true,0,[],new Set(),[foo,foo,bar]),/already read source files/);
});
test('GitHub write only counts when committed file, blob, branch ref and bytes all match',()=>{
 const sha='a'.repeat(40),blob='b'.repeat(40);
 const receipt={expectedContent:'export const fixed=true;',observedContent:'export const fixed=true;',commitSha:sha,branchSha:sha,expectedBlobSha:blob,observedBlobSha:blob};
 assert.deepEqual(assertCommittedWriteReadback(receipt),{verified:true,commitSha:sha,contentSha:blob});
 for(const variant of [{observedContent:'old'},{branchSha:'c'.repeat(40)},{observedBlobSha:'d'.repeat(40)},{commitSha:'not-a-sha'}]) {
  assert.throws(()=>assertCommittedWriteReadback({...receipt,...variant}),/PARIS_SOURCE_WRITE_READBACK_MISMATCH/);
 }
});
test('live planner wires edit-specific guidance and exact committed readback without weakening security',()=>{
 const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
 assert.match(source,/nextRepairActionConstraint\(verifiedSourceRead,writes,\[\.\.\.changedFiles\],newRegressionTests,verifiedSourceExcerpts,actionState\)/);
 assert.match(source,/const actionState = repairPlannerActionState\(\{writes,verifiedSourceExcerpts,verifiedReadPaths,forcedWriteTurns\}\)/);
 assert.match(source,/actionState,\s*observations: repairPlannerObservations\(observations,verifiedSourceExcerpts,actionState\)/);
 assert.match(source,/assertCommittedWriteReadback\(/);
 assert.match(source,/if\(next===file\.content\)/);
 assert.match(source,/if\s*\(blockedPath\(normalized\)\)/);
 assert.match(source,/getGitHubAppToken\(\{requireWorkflowWrite:true\}\)/);
 assert.match(source,/newRegressionTests\.add\(action\.path\)/);
});

test('source-first admission separates real application edits from test-only or fixture writes',()=>{
 assert.equal(hasApplicationSourceCorrection([]),false);
 assert.equal(hasApplicationSourceCorrection(['tests/9-integrity-gate-regression.test.ts']),false);
 assert.equal(hasApplicationSourceCorrection(['lib/example.spec.ts']),false);
 assert.equal(hasApplicationSourceCorrection(['tests/9-integrity-gate-regression.test.ts','lib/course-builder/producer.ts']),true);
 // A defect in a shared test helper is application code that cannot be fixed by
 // editing an existing assertion suite, so a new helper is a valid correction.
 assert.equal(hasApplicationSourceCorrection(['tests/e2e/helpers/browser-runtime-errors.ts']),true);
 assert.equal(hasApplicationSourceCorrection(['tests/helpers/guard.ts']),true);
 assert.equal(hasApplicationSourceCorrection(['tests/e2e/helpers/guard.spec.ts']),false);
 assert.match(nextRepairActionConstraint(true,1,['tests/regression.test.ts']),/NEXT action must correct/);
 const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
 // The create gate and the final completion gate must agree, and both must use
 // the single shared predicate so a helper-file repair cannot be accepted by one
 // check and rejected by another.
 assert.match(source,/action\.path\.startsWith\('tests\/'\) && !isApplicationSourceCorrection\(action\.path\)/);
 // The completion gate delegates to the shared deliverables predicate, which
 // itself applies the single shared correction definition to the changed
 // files — so the create gate and the completion gate cannot drift apart.
 assert.match(source,/missingRepairDeliverables\(changedFiles, newRegressionTests\)/);
 const deliverables=readFileSync(new URL('../../lib/devstudio/paris-repair-deliverables.mjs',import.meta.url),'utf8');
 assert.match(deliverables,/files\.some\(isApplicationSourceCorrection\)/);
 assert.match(source,/hasApplicationSourceCorrection\(\[\.\.\.changedFiles\]\)/);
 assert.ok(!/!\^tests\\\/\(\?:e2e\\\/\)\?helpers/.test(source), 'no inline duplicate of the helper rule');
 assert.match(source,/nextRepairActionConstraint\(verifiedSourceRead,writes,\[\.\.\.changedFiles\],newRegressionTests,verifiedSourceExcerpts,actionState\)/);
});
