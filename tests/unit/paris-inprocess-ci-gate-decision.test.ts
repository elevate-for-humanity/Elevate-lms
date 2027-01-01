import {expect,it} from 'vitest';
import {inProcessCiGateDecision,INPROCESS_CI_RERUN_LIMIT,inProcessValidationWaitDecision,INPROCESS_VALIDATION_WAIT_LIMIT_MS,parisCrewConvergenceSignature,parisBoundedWaitDecision,VERIFYING_RUNTIME_WAIT_LIMIT_MS,VERIFYING_COURSE_WAIT_LIMIT_MS} from '@/lib/ai/runtime/code-repair-policy.mjs';

// Cancelled-gate law (Dec 30, 2026): a cancelled CI run or Required
// Gate is not a verdict and never a parking state. The demonstration
// repair sat in `validating` for hours on a terminally cancelled gate
// because the validator's only answers were pass / fail / not-complete.

it('waits while the run is not completed (a rerun in flight reads as pending)',()=>{
 expect(inProcessCiGateDecision({runStatus:'in_progress',runConclusion:null,gateStatus:null,gateConclusion:null,rerunsUsed:1}))
  .toEqual({action:'pending',reason:'CI_RUN_IN_PROGRESS'});
 expect(inProcessCiGateDecision({runStatus:'queued',runConclusion:null,rerunsUsed:0}).action).toBe('pending');
});

it('re-runs a cancelled run in full, bounded by the rerun stamp',()=>{
 const first=inProcessCiGateDecision({runStatus:'completed',runConclusion:'cancelled',gateStatus:null,gateConclusion:null,rerunsUsed:0});
 expect(first).toEqual({action:'rerun',reason:'CI_RUN_CANCELLED',scope:'all',rerunCount:1});
 const second=inProcessCiGateDecision({runStatus:'completed',runConclusion:'cancelled',rerunsUsed:1});
 expect(second.action).toBe('rerun');
 expect(second.rerunCount).toBe(2);
});

it('re-runs only the failed jobs when the gate alone was cancelled inside a completed run',()=>{
 const decision=inProcessCiGateDecision({runStatus:'completed',runConclusion:'failure',gateStatus:'completed',gateConclusion:'cancelled',rerunsUsed:0});
 expect(decision).toEqual({action:'rerun',reason:'CI_GATE_CANCELLED',scope:'failed',rerunCount:1});
});

it('settles as a failed validation once the rerun bound is spent — never an indefinite wait',()=>{
 const decision=inProcessCiGateDecision({runStatus:'completed',runConclusion:'cancelled',rerunsUsed:INPROCESS_CI_RERUN_LIMIT});
 expect(decision).toEqual({action:'fail',reason:'CI_CANCELLED_RERUN_EXHAUSTED'});
 const gateOnly=inProcessCiGateDecision({runStatus:'completed',runConclusion:'success',gateStatus:'completed',gateConclusion:'cancelled',rerunsUsed:INPROCESS_CI_RERUN_LIMIT});
 expect(gateOnly.action).toBe('fail');
});

it('passes only on a success gate and fails on any other terminal gate verdict',()=>{
 expect(inProcessCiGateDecision({runStatus:'completed',runConclusion:'success',gateStatus:'completed',gateConclusion:'success',rerunsUsed:0}))
  .toEqual({action:'passed',reason:'CI_GATE_PASSED'});
 expect(inProcessCiGateDecision({runStatus:'completed',runConclusion:'failure',gateStatus:'completed',gateConclusion:'failure',rerunsUsed:0}))
  .toEqual({action:'failed',reason:'CI_GATE_FAILED'});
 expect(inProcessCiGateDecision({runStatus:'completed',runConclusion:'failure',gateStatus:'completed',gateConclusion:'timed_out',rerunsUsed:0}).action).toBe('failed');
});

it('keeps the honest pending answer for a completed run whose gate is not complete and was not cancelled',()=>{
 expect(inProcessCiGateDecision({runStatus:'completed',runConclusion:'failure',gateStatus:'in_progress',gateConclusion:null,rerunsUsed:0}))
  .toEqual({action:'pending',reason:'CI_GATE_NOT_COMPLETE'});
 expect(inProcessCiGateDecision({runStatus:'completed',runConclusion:'failure',gateStatus:null,gateConclusion:null,rerunsUsed:0}).action).toBe('pending');
});

it('treats a malformed rerun count as zero instead of failing open',()=>{
 const decision=inProcessCiGateDecision({runStatus:'completed',runConclusion:'cancelled',rerunsUsed:Number.NaN});
 expect(decision.action).toBe('rerun');
 expect(decision.rerunCount).toBe(1);
});

// The cycling loop itself: the drive re-recorded an unchanged crew
// convergence every cycle (48 identical lane-verdict events per lane
// on the demonstration repair), and each write re-stamped updated_at
// and renewed the lease the stall timeouts read — so no timeout
// could fire while the repair waited. The signature makes an
// unchanged convergence a no-write, and the wait stamp gives every
// pending validation a deadline.

const HEAD='a'.repeat(40);
const convergence=(taskId:string,verdict='CLEAR')=>({pieces:[
 {lane:'ZORA',taskId,status:'completed',verdict},
 {lane:'ELLIE',taskId:taskId+'e',status:'completed',verdict},
 {lane:'LIZZY',taskId:taskId+'l',status:'completed',verdict},
]});

it('convergence signature is stable for the same head and pieces, and changes when any piece or the head changes',()=>{
 const first=parisCrewConvergenceSignature(convergence('t1'),HEAD);
 expect(parisCrewConvergenceSignature(convergence('t1'),HEAD)).toBe(first);
 expect(parisCrewConvergenceSignature(convergence('t2'),HEAD)).not.toBe(first);
 expect(parisCrewConvergenceSignature(convergence('t1','BLOCKING'),HEAD)).not.toBe(first);
 expect(parisCrewConvergenceSignature(convergence('t1'),'b'.repeat(40))).not.toBe(first);
});

it('validation wait stamps once per (head, reason), waits inside the limit, and exhausts past it',()=>{
 const t0=Date.parse('2026-12-30T20:00:00.000Z');
 expect(inProcessValidationWaitDecision({stamp:null,headSha:HEAD,reason:'CI_GATE_NOT_COMPLETE',now:t0}))
  .toEqual({action:'stamp',since:'2026-12-30T20:00:00.000Z'});
 const stamp={forHead:HEAD,reason:'CI_GATE_NOT_COMPLETE',since:'2026-12-30T20:00:00.000Z'};
 expect(inProcessValidationWaitDecision({stamp,headSha:HEAD,reason:'CI_GATE_NOT_COMPLETE',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS-1}).action).toBe('wait');
 const exhausted=inProcessValidationWaitDecision({stamp,headSha:HEAD,reason:'CI_GATE_NOT_COMPLETE',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS});
 expect(exhausted.action).toBe('exhaust');
 expect(exhausted.reason).toBe('VALIDATION_WAIT_EXHAUSTED');
 // A changed reason or a changed head is a new wait, never an exhaustion.
 expect(inProcessValidationWaitDecision({stamp,headSha:HEAD,reason:'CI_RUN_IN_PROGRESS',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS*2}).action).toBe('stamp');
 expect(inProcessValidationWaitDecision({stamp,headSha:'b'.repeat(40),reason:'CI_GATE_NOT_COMPLETE',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS*2}).action).toBe('stamp');
 // A corrupt stamp re-stamps instead of failing open or parking.
 expect(inProcessValidationWaitDecision({stamp:{forHead:HEAD,reason:'CI_GATE_NOT_COMPLETE',since:'not-a-date'},headSha:HEAD,reason:'CI_GATE_NOT_COMPLETE',now:t0}).action).toBe('stamp');
});

it('validation wait on a live CI run never exhausts (owner directive, Dec 31, 2026 — repair 930e4006)',()=>{
 const t0=Date.parse('2026-12-31T21:56:16.894Z');
 const stamp={forHead:HEAD,reason:'CI_RUN_IN_PROGRESS',since:'2026-12-31T21:56:16.894Z'};
 // The proof repair's exact failure: the wait began 21:56:16Z and the
 // old law exhausted it at +1h while CI run 53044390134 was still in
 // progress with zero failed jobs. With a live run named, the wait
 // holds at any age — the run's terminal state renders the verdict.
 expect(inProcessValidationWaitDecision({stamp,headSha:HEAD,reason:'CI_RUN_IN_PROGRESS',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS,ciRunInProgress:true}).action).toBe('wait');
 expect(inProcessValidationWaitDecision({stamp,headSha:HEAD,reason:'CI_RUN_IN_PROGRESS',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS*3,ciRunInProgress:true}).action).toBe('wait');
 // Same law for a completed run whose gate job has not completed.
 const gateStamp={forHead:HEAD,reason:'CI_GATE_NOT_COMPLETE',since:'2026-12-31T21:56:16.894Z'};
 expect(inProcessValidationWaitDecision({stamp:gateStamp,headSha:HEAD,reason:'CI_GATE_NOT_COMPLETE',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS*2,ciRunInProgress:true}).action).toBe('wait');
 // A wait with NO live run behind it keeps the bounded exhaustion:
 // the dispatched run never appeared at all.
 const noRunStamp={forHead:HEAD,reason:'CI_RUN_NOT_YET_VISIBLE',since:'2026-12-31T21:56:16.894Z'};
 const exhausted=inProcessValidationWaitDecision({stamp:noRunStamp,headSha:HEAD,reason:'CI_RUN_NOT_YET_VISIBLE',now:t0+INPROCESS_VALIDATION_WAIT_LIMIT_MS,ciRunInProgress:false});
 expect(exhausted.action).toBe('exhaust');
 expect(exhausted.reason).toBe('VALIDATION_WAIT_EXHAUSTED');
});

// Bounded-wait law for the release-reconciliation waits (cycling
// class root fix, Dec 30, 2026): the verifying branch's runtime wait
// rewrote the repair row on every monitor tick — fresh probe
// timestamps in the payload, fresh updated_at from the writer — with
// no stamp and no bound, so the wait could neither age nor settle
// while a release's origins never served its SHA. The course-outcome
// wait had the same shape with a byte-identical payload. Both now
// ride parisBoundedWaitDecision: stamp once per wait key, silence
// inside the limit, settle past it.

it('bounded wait stamps once per key, waits in silence inside the limit, and exhausts past it',()=>{
 const t0=Date.parse('2026-12-30T20:00:00.000Z');
 const key=HEAD+':https://admin.elevateforhumanity.org:revision_mismatch';
 expect(parisBoundedWaitDecision({stamp:null,key,now:t0,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}))
  .toEqual({action:'stamp',key,since:'2026-12-30T20:00:00.000Z'});
 const stamp={key,since:'2026-12-30T20:00:00.000Z'};
 const inside=parisBoundedWaitDecision({stamp,key,now:t0+VERIFYING_RUNTIME_WAIT_LIMIT_MS-1,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS});
 expect(inside.action).toBe('wait');
 expect(inside.since).toBe('2026-12-30T20:00:00.000Z');
 const exhausted=parisBoundedWaitDecision({stamp,key,now:t0+VERIFYING_RUNTIME_WAIT_LIMIT_MS,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS});
 expect(exhausted.action).toBe('exhaust');
 expect(exhausted.waitedMs).toBe(VERIFYING_RUNTIME_WAIT_LIMIT_MS);
});

it('a changed wait key is a new wait and re-stamps — changed evidence never inherits an old clock',()=>{
 const t0=Date.parse('2026-12-30T20:00:00.000Z');
 const stamp={key:HEAD+':origin-a:revision_mismatch',since:'2026-12-30T20:00:00.000Z'};
 // A different target SHA (a newer release under reconciliation).
 expect(parisBoundedWaitDecision({stamp,key:'b'.repeat(40)+':origin-a:revision_mismatch',now:t0+VERIFYING_RUNTIME_WAIT_LIMIT_MS*3,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}).action).toBe('stamp');
 // A different failing signature on the same target (the failure moved).
 expect(parisBoundedWaitDecision({stamp,key:HEAD+':origin-a:timeout',now:t0+VERIFYING_RUNTIME_WAIT_LIMIT_MS*3,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}).action).toBe('stamp');
 // A different course-outcome reason on the same target (the job advanced a stage).
 expect(parisBoundedWaitDecision({stamp:{key:HEAD+':Waiting for the correlated repair execution.',since:'2026-12-30T20:00:00.000Z'},key:HEAD+':Lesson completed, but canonical publication and learner acceptance remain unverified.',now:t0+VERIFYING_COURSE_WAIT_LIMIT_MS*2,limitMs:VERIFYING_COURSE_WAIT_LIMIT_MS}).action).toBe('stamp');
});

it('a corrupt or partial bounded-wait stamp re-stamps instead of failing open or parking',()=>{
 const t0=Date.parse('2026-12-30T20:00:00.000Z');
 const key=HEAD+':sig';
 expect(parisBoundedWaitDecision({stamp:{key,since:'not-a-date'},key,now:t0,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}).action).toBe('stamp');
 expect(parisBoundedWaitDecision({stamp:{since:'2026-12-30T20:00:00.000Z'},key,now:t0,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}).action).toBe('stamp');
 expect(parisBoundedWaitDecision({stamp:undefined,key,now:t0,limitMs:VERIFYING_RUNTIME_WAIT_LIMIT_MS}).action).toBe('stamp');
 // The course bound is the longer of the two named limits (hour-scale work).
 expect(VERIFYING_COURSE_WAIT_LIMIT_MS).toBeGreaterThan(VERIFYING_RUNTIME_WAIT_LIMIT_MS);
});
