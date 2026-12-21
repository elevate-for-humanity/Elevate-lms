import test from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groups, openReceipts, qaOrigin, repository, requireQaEnvironment, sealReceipts } from './interrupted-shard-receipt.mjs';
import { recoveryPlan } from './recover-interrupted-shard.mjs';

const runId = '1234567', attempt = '2', owner = runId + '-' + attempt + '-4';
const secret = 'isolated-synthetic-receipt-test-key'.repeat(2);
const uuid = 'f734d31e-1564-425c-9451-e9fca10aed9d';
const source = {id:Number(runId),run_attempt:Number(attempt),path:'.github/workflows/e2e-desktop-chrome.yml',
  repository:{full_name:repository},head_repository:{full_name:repository},status:'completed',event:'pull_request'};
const step = (name,conclusion) => ({name,status:'completed',conclusion});
function shard(cleanup) {
  return {name:'E2E desktop-chrome shard 4/4',run_id:Number(runId),run_attempt:Number(attempt),status:'completed',conclusion:'failure',steps:[
    ...Object.values(groups).map(g=>step('Provision disposable ' + g.label,'success')),
    step('Save sealed QA teardown receipt before browser execution','success'),
    ...Object.entries(groups).map(([name,g])=>step('Clean up disposable ' + g.label,cleanup[name] || 'skipped')),
  ]};
}
function receipts() {
  const remaining={runId:owner,users:[{id:uuid,kind:'employer',role:'employer',email:'qa-portal-e2e-' + owner + '-employer@qa.invalid',
    password:randomUUID(),employerId:uuid,documentId:uuid,objectPath:uuid + '/qa/' + owner + '.pdf'}]};
  for (const kind of ['admin','instructor','staff','case-manager']) remaining.users.push({id:uuid,
    email:'qa-portal-e2e-' + owner + '-' + kind + '@qa.invalid',kind,role:kind.replace('-','_')});
  const learner={runId:owner,marker:'qa-portal-e2e-' + owner,
    holderRoster:['holder-active-student','holder-completed-student'].map(kind=>({kind,id:uuid,enrollmentId:uuid}))};
  for(const key of ['learner','programHolder','holderStudent','apprentice']) learner[key]={id:uuid};
  for(const key of ['qaProgramId','holderId','holderProgramId','hvacEnrollmentId','holderEnrollmentId','apprenticeEnrollmentId'])
    learner[key]=uuid;
  const apprenticeship={runId:owner,marker:'qa-e2e-' + owner,host:{id:uuid},apprentice:{id:uuid},approver:null};
  for(const key of ['shopId','hostShopId','enrollmentId','placementId','partnerId']) apprenticeship[key]=uuid;
  return {remaining,learner,apprenticeship};
}

test('a dead host with completed provisioning recovers only unfinished cleanup groups', () => {
  const job = shard({apprenticeship:'success'});
  assert.deepEqual(recoveryPlan(source,[job],{runId,attempt}),[{owner,names:['learner','remaining'],hasReceipt:true}]);
  job.steps=job.steps.filter(s=>!s.name.startsWith('Save sealed'));
  assert.equal(recoveryPlan(source,[job],{runId,attempt})[0].hasReceipt,false);
  const active={...job,status:'in_progress'};
  for(const bad of [[source,[active]],[{...source,status:'in_progress'},[job]],[{...source,path:'another.yml'},[job]],
    [{...source,head_repository:{full_name:'another/repo'}},[job]], [source,[{...job,run_attempt:3}]], [source,[job,job]]])
    assert.throws(()=>recoveryPlan(...bad,{runId,attempt}));
  assert.deepEqual(recoveryPlan(source,[shard({remaining:'success',learner:'success',apprenticeship:'success'})],{runId,attempt}),[]);
  assert.deepEqual(recoveryPlan(source,[{...job,steps:[{name:job.steps[0].name,status:'pending',conclusion:null}]}],{runId,attempt}),[]);
});

test('the encrypted receipt binds repository, exact owner and project and omits fixture passwords', () => {
  const states=receipts(), sealed=sealReceipts(owner,states,secret);
  assert.ok(!sealed.includes(Buffer.from(uuid)));
  const recovered=openReceipts(owner,sealed,secret);
  const {password,...expected}=states.remaining.users[0];
  assert.deepEqual(recovered.remaining.users[0],expected);
  assert.ok(!JSON.stringify(recovered).includes(password));
  const bad=Buffer.from(sealed); bad[bad.length-1]^=1;
  for(const args of [[owner,bad,secret],['1234567-2-3',sealed,secret],[owner,sealed,secret+'x']])
    assert.throws(()=>openReceipts(...args));
  for(const state of [{runId:'1234567-2-1'},{runId:owner,access_token:secret},{runId:owner,id:secret},
    {runId:owner,users:[{email:'real-person@private.example'}]}]) assert.throws(()=>sealReceipts(owner,{remaining:state},secret));
  const env={GITHUB_REPOSITORY:repository,NEXT_PUBLIC_SUPABASE_URL:qaOrigin};
  requireQaEnvironment(env);
  for(const change of [{GITHUB_REPOSITORY:'different/repo'},{NEXT_PUBLIC_SUPABASE_URL:'https://production.example'},
    {QA_E2E_ALLOW_PRODUCTION_DISPOSABLES:'1'}]) assert.throws(()=>requireQaEnvironment({...env,...change}));
});

test('a clean replacement runner reads an immutable receipt and supplies only owner-bound state to existing cleanup entrypoints',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'qa-recovery-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'scripts/qa'),{recursive:true});
  const env={...process.env,RUNNER_TEMP:dir,GITHUB_REPOSITORY:repository,NEXT_PUBLIC_SUPABASE_URL:qaOrigin,
    SOURCE_RUN_ID:runId,SOURCE_ATTEMPT:attempt,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:attempt,QA_PORTAL_E2E_RUN_ID:owner,
    SUPABASE_SERVICE_ROLE_KEY:secret,GH_TOKEN:'synthetic-api-key',GITHUB_OUTPUT:join(dir,'output'),PATH:dir+delimiter+process.env.PATH};
  const states=receipts();
  for(const [name,value] of Object.entries(states)) await writeFile(join(dir,groups[name].file),JSON.stringify(value));
  const call=(file,args=[])=>execFileSync(process.execPath,[fileURLToPath(new URL(file,import.meta.url)),...args],{cwd:dir,env,stdio:'pipe'});
  call('./interrupted-shard-receipt.mjs');
  for(const g of Object.values(groups)) await rm(join(dir,g.file));
  execFileSync('python3',['-c','import zipfile; z=zipfile.ZipFile("source.zip","w"); z.write("qa-cleanup-receipt.bin"); z.close()'],{cwd:dir});
  await rm(join(dir,'qa-cleanup-receipt.bin'));
  await writeFile(join(dir,'gh'),'#!/usr/bin/env node\n' + [
    "const fs = require('node:fs'), ep=process.argv[3];",
    "require('node:assert/strict').deepEqual(process.argv.slice(4), ['--method', 'GET']);",
    "const key = ep.endsWith('/zip') ? 'zip' : ep.endsWith('/attempts/2') ? 'attempt' : null;",
    "if (key) {",
    "  const calls = fs.existsSync(key) ? Number(fs.readFileSync(key, 'utf8')) + 1 : 1;",
    "  fs.writeFileSync(key, String(calls));",
    "  if (process.env.MOCK_GH_HARD_FAILURE) {",
    "    console.error('gh: Not Found (HTTP 404)'); process.exit(1);",
    "  }",
    "  if (process.env.MOCK_GH_PERSISTENT_FAILURE || calls === 1) {",
    "    console.error(key === 'zip' ? 'gh: Bad Gateway (HTTP 502)' : 'Get \"https://example.invalid/?signed=synthetic-marker\": unexpected EOF');",
    "    process.exit(1);",
    "  }",
    "  if (key === 'zip' && calls === 2) {",
    "    console.error('gh: Internal Server Error (HTTP 500)'); process.exit(1);",
    "  }",
    "}",
    "if(ep.endsWith('/zip')) process.stdout.write(fs.readFileSync('source.zip'));",
    "else if(ep.includes('/jobs?')) console.log(JSON.stringify(" + JSON.stringify({total_count:1,jobs:[shard({apprenticeship:'success'})]}) + "));",
    "else if(ep.includes('/artifacts?')) console.log(JSON.stringify(" + JSON.stringify({total_count:1,artifacts:[{name:'qa-cleanup-'+owner,id:42,size_in_bytes:1000,expired:false}]}) + "));",
    "else console.log(JSON.stringify(" + JSON.stringify(source) + "));",
  ].join('\n'));
  await chmod(join(dir,'gh'),0o700);
  for(const [name,variable] of [['learner','QA_PORTAL_E2E_STATE_PATH'],['remaining','QA_REMAINING_PORTAL_E2E_STATE_PATH']]) {
    await writeFile(join(dir,'scripts/qa',groups[name].script),[
      "import fs from 'node:fs'; import assert from 'node:assert/strict';",
      "assert.equal(process.argv[2],'cleanup'); assert.equal(process.env.GH_TOKEN,undefined);",
      "const raw=fs.readFileSync(process.env."+variable+",'utf8'); assert.equal(JSON.parse(raw).runId,process.env.QA_PORTAL_E2E_RUN_ID);",
      "assert.ok(!raw.includes('password')); assert.equal(fs.statSync(process.env."+variable+").mode&0o777,0o600);",
      "fs.appendFileSync('called','"+name+"\\n');",
    ].join('\n'));
  }
  call('./recover-interrupted-shard.mjs',['plan']);
  assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'needed=true\n');
  call('./recover-interrupted-shard.mjs',['recover']);
  assert.equal(await readFile(join(dir,'called'),'utf8'),'learner\nremaining\n');
  assert.equal(await readFile(join(dir,'attempt'),'utf8'),'3');
  assert.equal(await readFile(join(dir,'zip'),'utf8'),'3');

  env.MOCK_GH_HARD_FAILURE='1';
  assert.throws(()=>call('./recover-interrupted-shard.mjs',['plan']), error=>/HTTP 404/.test(error.stderr));
  assert.equal(await readFile(join(dir,'attempt'),'utf8'),'4');
  delete env.MOCK_GH_HARD_FAILURE;

  env.MOCK_GH_PERSISTENT_FAILURE='1';
  assert.throws(()=>call('./recover-interrupted-shard.mjs',['recover']), error=>
    /after 3 attempts/.test(error.stderr) && !/synthetic-marker/.test(error.stderr));
  assert.equal(await readFile(join(dir,'attempt'),'utf8'),'7');
  assert.equal(await readFile(join(dir,'zip'),'utf8'),'3');
  assert.equal(await readFile(join(dir,'called'),'utf8'),'learner\nremaining\n');
});

test('synthetic acceptance seals precisely its two provisioned groups without requiring desktop-only identities', async t => {
  const dir = await mkdtemp(join(tmpdir(),'qa-snags-receipt-test-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const syntheticOwner = runId + '-' + attempt + '-snags';
  const states = JSON.parse(JSON.stringify(receipts()).split(owner).join(syntheticOwner));
  for (const name of ['apprenticeship','learner'])
    await writeFile(join(dir,groups[name].file),JSON.stringify(states[name]));
  const env = {...process.env,RUNNER_TEMP:dir,GITHUB_REPOSITORY:repository,NEXT_PUBLIC_SUPABASE_URL:qaOrigin,
    GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:attempt,QA_PORTAL_E2E_RUN_ID:syntheticOwner,
    SUPABASE_SERVICE_ROLE_KEY:secret};
  execFileSync(process.execPath,[fileURLToPath(new URL('./interrupted-shard-receipt.mjs',import.meta.url))],{cwd:dir,env,stdio:'pipe'});
  const sealed = await readFile(join(dir,'qa-cleanup-receipt.bin'));
  const opened = openReceipts(syntheticOwner,sealed,secret);
  assert.deepEqual(Object.keys(opened).sort(),['apprenticeship','learner']);
  assert.throws(() => openReceipts(owner,sealed,secret));
  assert.throws(() => sealReceipts(syntheticOwner,{remaining:states.remaining},secret),/Unexpected QA group/);
  assert.throws(() => sealReceipts(runId+'-'+attempt+'-arbitrary',{},secret),/Invalid browser shard owner/);
});

test('isolated synthetic dispatch can prove cleanup but never request privileged recovery', () => {
  const isolated = {...source, path:'.github/workflows/application-snags-synthetic.yml',
    event:'workflow_dispatch', head_branch:'stabilization/six-systems-20261213'};
  const job = {...shard({apprenticeship:'success',learner:'success'}), name:'Per-role synthetic acceptance'};
  assert.deepEqual(recoveryPlan(isolated,[job],{runId,attempt}),[]);
  assert.throws(() => recoveryPlan(isolated,[],{runId,attempt}));
  assert.throws(() => recoveryPlan(isolated,[{...job, steps:shard({}).steps}],{runId,attempt}));
  assert.throws(() => recoveryPlan({...isolated,event:'schedule'},[job],{runId,attempt}));
});

test('trusted main synthetic acceptance recovery selects only incomplete owner-bound fixture groups', () => {
  const syntheticSource = {...source,path:'.github/workflows/application-snags-synthetic.yml',
    event:'schedule',head_branch:'main'};
  const job = {...shard({apprenticeship:'success'}),name:'Per-role synthetic acceptance'};
  assert.deepEqual(recoveryPlan(syntheticSource,[job],{runId,attempt}),[
    {owner:runId+'-'+attempt+'-snags',names:['learner'],hasReceipt:true},
  ]);
  assert.deepEqual(recoveryPlan({...syntheticSource,event:'workflow_dispatch'},[job],{runId,attempt}),[
    {owner:runId+'-'+attempt+'-snags',names:['learner'],hasReceipt:true},
  ]);
  for (const change of [{head_branch:'untrusted-branch'},{event:'pull_request'},
    {head_repository:{full_name:'another/repo'}}])
    assert.throws(() => recoveryPlan({...syntheticSource,...change},[job],{runId,attempt}));
  assert.deepEqual(recoveryPlan(source,[job],{runId,attempt}),[]);
  assert.deepEqual(recoveryPlan(syntheticSource,[{...job,steps:job.steps.filter(s=>!s.name.startsWith('Save sealed'))}],{runId,attempt}),[
    {owner:runId+'-'+attempt+'-snags',names:['learner'],hasReceipt:false},
  ]);
});
