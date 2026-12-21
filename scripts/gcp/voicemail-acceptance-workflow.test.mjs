import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {load} from 'js-yaml';
test('automatic voicemail acceptance requires the actual successful Admin deployment job, never its dispatcher',()=>{
 const deployment=load(readFileSync('.github/workflows/deploy-admin.yml','utf8'));
 const workflow=load(readFileSync('.github/workflows/verify-owned-voicemail-speech.yml','utf8'));
 const job=workflow.jobs['dispatch-after-deployment'];
 const guard=job.steps.find(step=>step.name==='Require successful real Admin deployment for automatic acceptance').run;
 assert.ok(guard.includes(`.name == "${deployment.jobs['deploy-admin'].name}"`));
 assert.ok(guard.includes('.conclusion == "success"'));
 assert.ok(!guard.includes('.name == "dispatch"'));
 assert.ok(job.if.includes("github.event.workflow_run.event == 'workflow_dispatch'"));
 assert.ok(job.if.includes("github.event.workflow_run.head_branch == 'main'"));
 assert.ok(job.if.includes("github.event.workflow_run.conclusion == 'success'"));
 assert.ok(job.if.includes('github.event.workflow_run.head_repository.full_name == github.repository'));
});

test('Google speech authentication executes only through the permitted dispatch identity',()=>{
 const workflow=load(readFileSync('.github/workflows/verify-owned-voicemail-speech.yml','utf8'));
 assert.equal(workflow.jobs.verify.if, "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
 const relay=workflow.jobs['dispatch-after-deployment'];
 assert.ok(relay.steps.some(s=>s.run?.includes('gh workflow run verify-owned-voicemail-speech.yml --ref main --repo "$GITHUB_REPOSITORY"')));
 assert.ok(!relay.steps.some(s=>s.uses?.includes('google-github-actions/auth')));
});

test('the speech probe validates only against the assigned operator mailbox 0, not raw keypad input',()=>{
 const workflow=load(readFileSync('.github/workflows/verify-owned-voicemail-speech.yml','utf8'));
 const probe=workflow.jobs.verify.steps.find(s=>s.name==='Prove live speech without storing calls or sending messages').run;
 assert.match(probe,/const ownedOperatorExtension='0';/);
 assert.doesNotMatch(probe,/const ownedOperatorExtension='100'/);
 assert.match(probe,/Keypad 0 routes to the assigned operator extension; it is not a mailbox\./);
 assert.ok(probe.includes('extension:ownedOperatorExtension'));
 assert.ok(!probe.includes("extension:'0'"));
 assert.ok(probe.includes('validateOnly:true'));
 assert.ok(probe.includes("includes('body.validateOnly===true')"));
});

test('Ubuntu decoder preparation reuses a working binary and fails closed on installation errors',()=>{
 const workflow=load(readFileSync('.github/workflows/verify-owned-voicemail-speech.yml','utf8'));
 const job=workflow.jobs.verify;
 assert.equal(job['runs-on'],'ubuntu-24.04');
 assert.equal(job['timeout-minutes'],10);
 assert.equal(job.concurrency.group,'google-live-voicemail-speech-main');
 assert.equal(job.concurrency['cancel-in-progress'],false);
 const step=job.steps.find(s=>s.name==="Install audio decoder from the runner's official Ubuntu repository");
 assert.equal(step['timeout-minutes'],6);
 assert.match(step.run,/timeout --kill-after=10s 120s sudo -n apt-get/);
 assert.match(step.run,/timeout --kill-after=10s 180s sudo -n apt-get/);
 for(const mode of ['present','install','failure']) {
  const dir=mkdtempSync(join(tmpdir(),'voicemail-decoder-'));
  try {
   const ready=join(dir,'ready'), log=join(dir,'apt.log');
   writeFileSync(join(dir,'ffmpeg'),'#!/bin/bash\n[[ -f "$DECODER_READY" ]]\n',{mode:0o755});
   // No real package manager, privilege elevation or network is used.
   writeFileSync(join(dir,'sudo'),'#!/bin/bash\necho "$*" >> "$DECODER_LOG"\n[[ "$DECODER_MODE" != failure ]] || exit 42\nif [[ " $* " == *" install "* ]]; then /usr/bin/touch "$DECODER_READY"; fi\n',{mode:0o755});
   if(mode==='present') writeFileSync(ready,'');
   const result=spawnSync('/bin/bash',['-c',step.run],{
    encoding:'utf8',timeout:3000,
    env:{...process.env,PATH:dir+':/usr/bin:/bin',DECODER_READY:ready,DECODER_LOG:log,DECODER_MODE:mode},
   });
   if(mode==='present') {
    assert.equal(result.status,0,result.stderr);
    assert.equal(existsSync(log),false,'installed decoder must not invoke apt');
   } else if(mode==='install') {
    assert.equal(result.status,0,result.stderr);
    const calls=readFileSync(log,'utf8').trim().split('\n');
    assert.equal(calls.length,2);
    assert.match(calls[0],/Acquire::Retries=1.*Acquire::http::Timeout=15.*Acquire::https::Timeout=15.*DPkg::Lock::Timeout=30 update/);
    assert.match(calls[1],/install -y --no-install-recommends ffmpeg/);
    assert.equal(existsSync(ready),true);
   } else {
    assert.equal(result.status,42);
    assert.equal(readFileSync(log,'utf8').trim().split('\n').length,1,'failed update must not continue to install or acceptance');
    assert.equal(existsSync(ready),false);
   }
  } finally {rmSync(dir,{recursive:true,force:true});}
 }
});

test('voicemail configuration grants Speech to the Cloud Run runtime identities, not only the PBX VM',()=>{
 const workflow=load(readFileSync('.github/workflows/configure-owned-voicemail.yml','utf8'));
 const step=workflow.jobs.configure.steps.find(s=>s.name==='Grant Speech to the Admin and LMS runtime identities that transcribe voicemail');
 assert.ok(step,'runtime Speech IAM step is required');
 assert.match(step.run,/elevate-admin-runtime/);
 assert.match(step.run,/elevate-lms-runtime/);
 assert.match(step.run,/roles\/speech\.client/);
 assert.match(step.run,/roles\/serviceusage\.serviceUsageConsumer/);
});
