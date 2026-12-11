import {expect,it} from 'vitest';
import {blockedPath,blockedPathReason} from '@/lib/devstudio/paris-blocked-path';
// @ts-expect-error plain .mjs module without type declarations
import {initialAttemptLedger,recordRefusedAttempt,refusedAttemptDecision} from '@/lib/devstudio/paris-attempt-ledger.mjs';

// No safeguard weakened: every edit the safeguards refused before the
// loop fix must still be refused, with the same reason class, after any
// number of ledger-recorded repeats. Loop-breaking is rotation and
// escalation only — the ledger has no path that turns a refusal into an
// allowance, and recording a refusal never mutates the policy result.
const REFUSED_EDITS = [
  {type:'replace',path:'lib/devstudio/github-token.ts',old:'a',replacement:'b',reason:'DENIED_PROTECTED'},
  {type:'replace',path:'.github/workflows/release.yml',old:'a',replacement:'b',reason:'DENIED_PROTECTED'},
  {type:'replace',path:'scripts/gcp/deploy.sh',old:'a',replacement:'b',reason:'DENIED_PROTECTED'},
  {type:'create',path:'.env.local',content:'SECRET=1',reason:'DENIED_SECRET'},
  {type:'create',path:'certs/id_rsa',content:'x',reason:'DENIED_SECRET'},
  {type:'replace',path:'../outside.ts',old:'a',replacement:'b',reason:'DENIED_INVALID'},
  {type:'replace',path:'package.json',old:'a',replacement:'b',reason:'DENIED_PROTECTED'},
] as const;

it('every previously refused edit is still refused with the same reason after repeated ledger entries',()=>{
  let ledger=initialAttemptLedger();
  for(const edit of REFUSED_EDITS){
    expect(blockedPath(edit.path)).toBe(true);
    expect(blockedPathReason(edit.path)).toBe(edit.reason);
    // Simulate the planner re-proposing the identical prohibited edit:
    // the safeguard verdict is identical on every single repetition.
    for(let attempt=0;attempt<3;attempt++){
      ledger=recordRefusedAttempt(ledger,{action:edit,reason:'Repository path is not allowed.',reasonClass:edit.reason});
      expect(blockedPathReason(edit.path)).toBe(edit.reason);
      expect(blockedPath(edit.path)).toBe(true);
    }
    expect(refusedAttemptDecision(ledger,edit).decision).toBe('escalate');
  }
});

it('the prohibited-edit loop terminates with escalation instead of repeating forever',()=>{
  const edit=REFUSED_EDITS[0];
  let ledger=initialAttemptLedger();
  let executions=0;
  let outcome='looping';
  for(let turn=0;turn<40;turn++){
    const decision=refusedAttemptDecision(ledger,edit);
    if(decision.decision==='escalate'){outcome='escalated';break;}
    // The safeguard runs (and refuses) — that is the only "execution".
    executions++;
    expect(blockedPathReason(edit.path)).toBe('DENIED_PROTECTED');
    ledger=recordRefusedAttempt(ledger,{action:edit,reason:'Repository path is not allowed.',reasonClass:'DENIED_PROTECTED'});
  }
  expect(outcome).toBe('escalated');
  expect(executions).toBe(2);
});

it('allowed application edits are never refused or ledger-escalated',()=>{
  expect(blockedPathReason('apps/lms/app/page.tsx')).toBe('ALLOWED');
  expect(blockedPath('lib/video/process-video-job.ts')).toBe(false);
  const ledger=initialAttemptLedger();
  const allowed={type:'replace',path:'lib/video/process-video-job.ts',old:'a',replacement:'b'};
  expect(refusedAttemptDecision(ledger,allowed).prior).toBe(0);
});
