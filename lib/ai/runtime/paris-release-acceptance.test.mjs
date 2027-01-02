import test from 'node:test';
import assert from 'node:assert/strict';
import {readReleaseAcceptance,hasReleaseAcceptance} from './paris-release-acceptance.mjs';

const sha='a'.repeat(40);
const repo='test/repo';
function github(change) {
  return async path=>{
    const browser=path.includes('e2e-desktop-chrome')||path.includes('/runs/1/');
    const id=browser?1:2;
    if(path.endsWith('/jobs?per_page=100')){
      const names=browser?['E2E desktop-chrome',...[1,2,3,4].map(n=>'E2E desktop-chrome shard '+n+'/4'),
        'E2E apprenticeship authenticated','E2E authenticated acceptance','Public Host Shop navigation and application (five devices)','Email device browsers']:
        ['Production WCAG 2.2 Regression'];
      const jobs=names.map((name,i)=>({name,id:id*100+i,run_id:id,head_sha:sha,status:'completed',conclusion:'success'}));
      change?.(jobs,browser);
      return {total_count:jobs.length,jobs};
    }
    return {workflow_runs:[{id,head_repository:{full_name:repo},head_branch:'main',head_sha:sha,
      path:'.github/workflows/'+path.split('/')[3],event:'workflow_dispatch',run_attempt:1,status:'completed',conclusion:'success'}]};
  };
}
test('acceptance binds each independent job to the exact release',async()=>{
  const receipts=await readReleaseAcceptance(github(),repo,sha);
  assert.equal(hasReleaseAcceptance(receipts,sha),true);
  assert.equal(hasReleaseAcceptance(receipts,'b'.repeat(40)),false);
});
test('a green run cannot obscure skipped, absent, duplicated, or mismatched jobs',async()=>{
  for(const browser of [true,false]){
    for(const change of [jobs=>jobs.pop(),jobs=>jobs.push(jobs[0]),jobs=>jobs[0].conclusion='skipped',
      jobs=>jobs[0].head_sha='b'.repeat(40),jobs=>jobs[0].run_id=555]){
      assert.equal(await readReleaseAcceptance(github((jobs,b)=>{if(browser===b)change(jobs);}),repo,sha),null);
    }
  }
});
