import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../../lib/ai/runtime/code-repair.ts',import.meta.url),'utf8');
test('PARIS reads historical deployment intents only for the exact target SHA and does not dispatch web releases',()=>{
 assert.match(code,/deploymentIntentBySha\?\.\[targetSha\]/);
 for(const [field, legacy] of [
   ['requestedDeployments','requestedDeployments'],
   ['requestedDeploymentAt','requestedDeploymentAt'],
 ]){
   assert.ok(code.includes(`deploymentIntent?.${field}??(targetSha===repair.release_sha?repair.verification?.${legacy}`),
     `unscoped historical ${legacy} must never bleed onto a successor target`);
 }
 assert.match(code,/resolveParisReleaseOwner\(\{sha:targetSha,runs:runs\.workflow_runs,token:(?:workflowToken|releaseEvidenceToken),gh\}\)/);
 assert.match(code,/inspectNativeWebJobs\(\{\s*sha:targetSha,parentRunId:controller\.id/);
 assert.doesNotMatch(code,/\bdeploymentIntentBySha\s*:/,'the repair ledger no longer owns new deployment intents');
 const start=code.indexOf('const active={data:await readActiveRepairInventory(db)};');
 const end=code.indexOf('const base=await gh(\'/git/ref/heads/main\')',start);
 assert.ok(start>=0&&end>start,'active controller section must be found');
 const activeSection=code.slice(start,end);
 const destinations=[...activeSection.matchAll(/\/workflows\/([^\x60\n]+)\/dispatches/g)].map(match=>match[1]);
 assert.deepEqual([...new Set(destinations)],['paris-protected-merge.yml'],'the existing controller alone dispatches deployments');
 // The protected-merge workflow is dispatched from exactly two sites in
 // this section — the initial intent dispatch and the bounded
 // recorded-refusal redrive (Jan 2, 2027) — and never a web release.
 assert.equal(destinations.length,2,'exactly the initial dispatch and the bounded redrive dispatch the protected merge');
});
