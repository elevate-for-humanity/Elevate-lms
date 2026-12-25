// @vitest-environment node
import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {prepareCustomerCandidate,publishCustomerCandidate,assertCandidatePath} from '@/lib/invicta/customer-coding-candidate';

const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
function fixture(t) {
 const root=mkdtempSync(join(tmpdir(),'invicta-git-fixture-')); onTestFinished(()=>rmSync(root,{recursive:true,force:true}));
 function git(dir,args,input,moreEnv){return execFileSync('git',['-C',dir,...args],{input,env:{...process.env,...moreEnv},encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim()}
 const owners={};
 for(const [name,n] of [['alice',1],['bob',2]]){
   const dir=join(root,name);mkdirSync(dir);git(dir,['init','-b','main']);git(dir,['config','user.name','Fictional QA']);git(dir,['config','user.email','qa@example.invalid']);
   mkdirSync(join(dir,'src'));writeFileSync(join(dir,'src/index.ts'),'export const value = 1;\n');writeFileSync(join(dir,'src/other.ts'),'export const untouched = true;\n');git(dir,['add','.']);git(dir,['commit','-m','synthetic base']);
   const base=git(dir,['rev-parse','HEAD']);owners[name]={dir,n,base,ownerId:uid(n),projectRef:name[0].repeat(20),repo:name+'/invicta-workspace'};
 }
 const jobs=new Map(), checkpoints=new Map(), receipts=new Map();
 const stats={model:0,blob:0,put:0,branch:0,calls:[],lastModel:null};let loseWrite=false,failModel=false,wrongModel=false,hugeUsage=false,wrongAdapter=false,missingBilling=false,actionsEnabled=false,creditOk=true,modelName='elevate-admin-runtime',provider='elevate';
 const read=(owner,ref,p)=>{const sha=git(owner.dir,['rev-parse',ref+':'+p]);const content=execFileSync('git',['-C',owner.dir,'cat-file','blob',sha]);return {type:'file',path:p,sha,encoding:'base64',content:content.toString('base64')}};
 const ref=(o,branch)=>{try{return git(o.dir,['rev-parse','--verify','refs/heads/'+branch])}catch{return null}};
 const meta=(o,sha)=>{const parents=git(o.dir,['rev-list','--parents','-n','1',sha]).split(' ').slice(1).map(sha=>({sha}));const message=git(o.dir,['show','-s','--format=%B',sha]);const files=git(o.dir,['diff-tree','--no-commit-id','--name-status','-r',sha]).split('\n').filter(Boolean).map(x=>{const [status,filename]=x.split('\t');return {filename,status:status==='M'?'modified':'added',sha:git(o.dir,['rev-parse',sha+':'+filename])}});return {sha,parents,commit:{message},files}};
 function makeJob(name,extra={}){const o=owners[name],runId=uid(10+o.n);const job={runId,ownerId:o.ownerId,scope:{user_id:o.ownerId,workspace_id:uid(100+o.n),repo:o.repo,project_ref:o.projectRef},path:'src/index.ts',baseSha:o.base,goal:'Change value from 1 to 2',modelId:'elevate',intensity:'standard',creditReceiptId:uid(1000+o.n),creditCost:2,state:'reserved',...extra};jobs.set(job.runId,job);return job}
 const store={
   async load(run,owner){const j=jobs.get(run);return j?.ownerId===owner?structuredClone(j):null},
   async verifyCredit(job){return creditOk&&jobs.get(job.runId)?.creditReceiptId===job.creditReceiptId},
   async beginInference(job){const j=jobs.get(job.runId);if(j.state!=='reserved')return null;j.state='inference_started';j.dispatchId=uid(3000+j.scope.user_id.endsWith('1'));return j.dispatchId},
   async recordInference(job,receipt){const j=jobs.get(job.runId);if(j.dispatchId!==receipt.dispatchId)return false;receipts.set(job.runId,receipt);return true},
   async saveCheckpoint(job,c){const j=jobs.get(job.runId);if(j.state!=='inference_started'||!receipts.has(job.runId))return false;checkpoints.set(job.runId,structuredClone(c));j.state='checkpointed';return true},
   async loadCheckpoint(run,owner){const c=checkpoints.get(run);return c?.ownerId===owner?structuredClone(c):null},
   async recordStaged(job,result){const j=jobs.get(job.runId);if(!['checkpointed','staged'].includes(j.state))return false;j.state='staged';j.result=result;return true},
 };
 const deps={store,
   credential:async(id)=>{let o=Object.values(owners).find(x=>x.ownerId===id);return {token:o.repo.split('/')[0]+'-token',externalAccountLogin:o.repo.split('/')[0],externalAccountId:String(o.n)}},
   verifyWorkspace:async(scope)=>{const o=Object.values(owners).find(x=>x.ownerId===scope.user_id);return {repo:o.repo,project_ref:o.projectRef,commit:ref(o,'main')}},
   adapter:async(profile)=>({provider:wrongAdapter?'gemini':profile.provider,model:profile.model,tier:'cpu',available:async()=>true,
      invoke:async(input)=>{stats.model++;stats.lastModel=input;if(failModel)throw Error('fictional timeout');const prompt=JSON.parse(input.prompt);return {provider:profile.provider,model:wrongModel?'wrong-model':profile.model,content:JSON.stringify({path:prompt.path,baseBlobSha:prompt.baseBlobSha,newContent:prompt.source.replace('= 1','= 2')}),usage:{promptTokens:50,completionTokens:hugeUsage?9999:20,totalTokens:hugeUsage?10049:70},...(profile.provider!=='elevate'&&!missingBilling?{billingRequestId:uid(5000)}:{})}}}),
   fetch:async(url,init)=>{const u=new URL(url),parts=u.pathname.split('/').filter(Boolean),name=parts[1],o=owners[name],token=new Headers(init.headers).get('Authorization');stats.calls.push({url,method:init.method,token});if(!o||token!=='Bearer '+name+'-token'||parts[2]!=='invicta-workspace')return Response.json({}, {status:403});const p='/'+parts.slice(3).join('/'),body=init.body?JSON.parse(init.body):null;
     if(p==='/')return Response.json({full_name:o.repo,owner:{id:o.n,login:name},default_branch:'main',permissions:{push:true},private:true,archived:false});
     if(p==='/actions/permissions')return Response.json({enabled:actionsEnabled});
     if(p==='/hooks')return Response.json([]);
     if(p.startsWith('/git/ref/heads/')){const branch=p.slice('/git/ref/heads/'.length),head=ref(o,branch);return head?Response.json({ref:'refs/heads/'+branch,object:{sha:head,type:'commit'}}):Response.json({}, {status:404})}
     if(p==='/git/refs'&&init.method==='POST'){stats.branch++;const branch=body.ref.slice('refs/heads/'.length);if(ref(o,branch))return Response.json({}, {status:422});git(o.dir,['update-ref',body.ref,body.sha,'0'.repeat(40)]);return Response.json({ref:body.ref,object:{sha:body.sha,type:'commit'}},{status:201})}
     if(p==='/git/blobs'&&init.method==='POST'){stats.blob++;const sha=git(o.dir,['hash-object','-w','--stdin'],Buffer.from(body.content,'base64'));return Response.json({sha},{status:201})}
     if(p.startsWith('/git/blobs/')){const sha=p.slice('/git/blobs/'.length),bytes=execFileSync('git',['-C',o.dir,'cat-file','blob',sha]);return Response.json({sha,encoding:'base64',content:bytes.toString('base64')})}
     if(p.startsWith('/contents/')){const path=p.slice('/contents/'.length);if(init.method==='GET')return Response.json(read(o,u.searchParams.get('ref'),path));
       if(init.method==='PUT'){stats.put++;const head=ref(o,body.branch),old=read(o,head,path).sha;if(old!==body.sha)return Response.json({}, {status:409});const sha=git(o.dir,['hash-object','-w','--stdin'],Buffer.from(body.content,'base64'));const index=join(root,name+'-index-'+stats.put);const env={GIT_INDEX_FILE:index};git(o.dir,['read-tree',head],undefined,env);git(o.dir,['update-index','--add','--cacheinfo','100644,'+sha+','+path],undefined,env);const tree=git(o.dir,['write-tree'],undefined,env);const commit=git(o.dir,['commit-tree',tree,'-p',head,'-m',body.message]);git(o.dir,['update-ref','refs/heads/'+body.branch,commit,head]);if(loseWrite){loseWrite=false;throw Error('simulated lost HTTP response after committed change')}return Response.json({commit:{sha:commit}})}
     }
     if(p.startsWith('/commits/'))return Response.json(meta(o,p.slice('/commits/'.length)));
     throw Error('unexpected endpoint '+p);
   }
 };
 return {owners,makeJob,jobs,deps,stats,checkpoints,receipts,git,ref,flags:{lost:()=>loseWrite=true,failModel:()=>failModel=true,wrongModel:()=>wrongModel=true,wrongAdapter:()=>wrongAdapter=true,hugeUsage:()=>hugeUsage=true,missingBilling:()=>missingBilling=true,creditDenied:()=>creditOk=false,enableActions:()=>actionsEnabled=true}};
}
test('two actual disposable Git repos: own branch/commit/change only, exact model and credits, no main or code persistence',async t=>{
 const f=fixture(t),a=f.makeJob('alice'),b=f.makeJob('bob');
 const ca=await prepareCustomerCandidate(f.deps,a.runId,a.ownerId),cb=await prepareCustomerCandidate(f.deps,b.runId,b.ownerId);
 assert.equal(ca.inference.model,'elevate-admin-runtime');assert.equal(cb.creditReceiptId,b.creditReceiptId);assert.equal(f.stats.model,2);
 const ra=await publishCustomerCandidate(f.deps,a.runId,a.ownerId),rb=await publishCustomerCandidate(f.deps,b.runId,b.ownerId);
 for(const [r,o] of [[ra,f.owners.alice],[rb,f.owners.bob]]){assert.equal(r.status,'candidate_staged');assert.equal(r.testsVerified,false);assert.equal(r.deploymentVerified,false);assert.equal(f.ref(o,'main'),o.base);assert.equal(f.git(o.dir,['show',r.commit+':src/index.ts']),'export const value = 2;');assert.equal(f.git(o.dir,['show',r.commit+':src/other.ts']),'export const untouched = true;');assert.equal(f.git(o.dir,['rev-parse',r.commit+'^']),o.base)}
 assert.ok(!JSON.stringify([...f.checkpoints.values()]).includes('export const'));assert.ok(f.stats.calls.every(c=>c.token.includes(c.url.includes('/alice/')?'alice':'bob')));
});
test('lost response after actual Git commit recovers immutable receipt without second model or PUT',async t=>{
 const f=fixture(t),a=f.makeJob('alice');await prepareCustomerCandidate(f.deps,a.runId,a.ownerId);f.flags.lost();const first=await publishCustomerCandidate(f.deps,a.runId,a.ownerId);const second=await publishCustomerCandidate(f.deps,a.runId,a.ownerId);assert.equal(first.commit,second.commit);assert.equal(f.stats.model,1);assert.equal(f.stats.put,1);assert.equal(f.stats.branch,1);
});
test('wrong model response fences replay, no blob or branch',async t=>{
 const f=fixture(t),a=f.makeJob('alice');f.flags.wrongModel();await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/MODEL_RECEIPT_UNVERIFIED/);await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/RECONCILIATION_REQUIRED/);assert.equal(f.stats.model,1);assert.equal(f.stats.blob,0);
});
test('wrong configured provider and deep CPU selection fail before provider and Git write',async t=>{
 const f=fixture(t),a=f.makeJob('alice');f.flags.wrongAdapter();await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/SELECTED_MODEL_UNAVAILABLE/);assert.equal(f.stats.model,0);assert.equal(f.stats.calls.length,0);
 const g=fixture(t),b=g.makeJob('bob',{intensity:'deep'});await assert.rejects(prepareCustomerCandidate(g.deps,b.runId,b.ownerId),/SELECTED_MODEL_UNAVAILABLE/);assert.equal(g.stats.model,0);
});
test('missing paid billing receipt, over-budget usage, and denied wallet block blob write',async t=>{
 const f=fixture(t),a=f.makeJob('alice',{modelId:'openai-gpt-4-1-mini'});f.flags.missingBilling();await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/MODEL_RECEIPT_UNVERIFIED/);assert.equal(f.stats.blob,0);
 const g=fixture(t),b=g.makeJob('bob');g.flags.hugeUsage();await assert.rejects(prepareCustomerCandidate(g.deps,b.runId,b.ownerId),/MODEL_RECEIPT_UNVERIFIED/);assert.equal(g.stats.blob,0);
 const h=fixture(t),c=h.makeJob('bob');h.flags.creditDenied();await assert.rejects(prepareCustomerCandidate(h.deps,c.runId,c.ownerId),/CREDIT_RECEIPT_UNVERIFIED/);assert.equal(h.stats.calls.length,0);assert.equal(h.stats.model,0)
});
test('foreign job, path traversal, credentials, or target substitution rejected',async t=>{
 const f=fixture(t),a=f.makeJob('alice');await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,f.owners.bob.ownerId),/JOB_MISSING/);assert.throws(()=>assertCandidatePath('src/../secret.ts'),/FILE_SCOPE_DENIED/);assert.throws(()=>assertCandidatePath('.github/workflows/ci.ts'),/FILE_SCOPE_DENIED/);
 f.jobs.get(a.runId).scope.repo=f.owners.bob.repo;await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/WORKSPACE_PROOF_MISMATCH/);assert.equal(f.stats.calls.length,0)
});
test('base movement after durable blob blocks candidate branch (no stale migration or deploy)',async t=>{
 const f=fixture(t),a=f.makeJob('alice');await prepareCustomerCandidate(f.deps,a.runId,a.ownerId);writeFileSync(join(f.owners.alice.dir,'src/other.ts'),'export const untouched = false;\n');f.git(f.owners.alice.dir,['add','.']);f.git(f.owners.alice.dir,['commit','-m','unrelated update']);await assert.rejects(publishCustomerCandidate(f.deps,a.runId,a.ownerId),/BASE_MOVED/);assert.equal(f.stats.branch,0);assert.equal(f.stats.put,0)
});
test('paid provider fixture requires and records explicit model+governor receipt',async t=>{
 const f=fixture(t),a=f.makeJob('alice',{modelId:'openai-gpt-4-1-mini',intensity:'light'});const c=await prepareCustomerCandidate(f.deps,a.runId,a.ownerId);assert.equal(c.inference.provider,'openai');assert.equal(c.inference.model,'gpt-4.1-mini');assert.equal(c.inference.billingRequestId,uid(5000));assert.equal(f.stats.lastModel.maxTokens,512);const r=await publishCustomerCandidate(f.deps,a.runId,a.ownerId);assert.equal(r.model,'gpt-4.1-mini');assert.equal(r.provider,'openai')
});

test('automatic workflow execution is not authorized; candidate staging fails before model or write',async t=>{
 const f=fixture(t),a=f.makeJob('alice');f.flags.enableActions();
 await assert.rejects(prepareCustomerCandidate(f.deps,a.runId,a.ownerId),/AUTOMATIC_EXECUTION_UNVERIFIED/);
 assert.equal(f.stats.model,0);assert.equal(f.stats.blob,0);assert.equal(f.stats.branch,0);
});
test('already-written branch may be reconciled read-only even if repository Actions settings changed',async t=>{
 const f=fixture(t),a=f.makeJob('alice');await prepareCustomerCandidate(f.deps,a.runId,a.ownerId);
 const first=await publishCustomerCandidate(f.deps,a.runId,a.ownerId);f.flags.enableActions();
 const second=await publishCustomerCandidate(f.deps,a.runId,a.ownerId);assert.equal(first.commit,second.commit);assert.equal(f.stats.put,1)
});
