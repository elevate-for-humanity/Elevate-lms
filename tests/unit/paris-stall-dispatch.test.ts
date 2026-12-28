import {expect,it} from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import {inFlightRepairTimedOut,repairGoalFingerprint,stalledRepairDisposition} from '@/lib/ai/runtime/code-repair-policy.mjs';

const now=Date.parse('2026-12-10T12:00:00Z');
const ago=(minutes:number)=>new Date(now-minutes*60_000).toISOString();
const checkpoint={kind:'planner-checkpoint',checkpoint:{branch:'studio/abc',baseSha:'a'.repeat(40),headSha:'a'.repeat(40),writes:0,commits:[],changedFiles:[]}};

// Defect (2026-12-10): a repair stuck in 'dispatched' with an associated
// workflow run was invisible to stall handling — inFlightRepairTimedOut
// excluded 'dispatched' entirely and expireUnclaimedRepairDispatch only
// covers dispatched rows with NO run. If the run completed without the
// repair ever being claimed into 'patching', the row sat forever:
// silently parked. Stall detection must cover it, and recovery must
// resume from the checkpoint. (Owner ruling, Dec 26, 2026: the attempt
// budget is gone — a stalled repair recovers no matter how many attempts
// it has recorded; escalation remains only for rows with no admissible
// dispatch path at all, e.g. replay-forbidden or already released.)
it('detects a stalled dispatched repair whose workflow run already settled',()=>{
  const repair={status:'dispatched',workflow_run_id:123,updated_at:ago(61),attempt_count:1};
  expect(inFlightRepairTimedOut(repair,now)).toBe(true);
  // Still owned by a live run: not stalled, never touched.
  expect(stalledRepairDisposition(repair,[{status:'in_progress'}],now)).toEqual({action:'wait',reason:'RUN_STILL_ACTIVE'});
  expect(stalledRepairDisposition(repair,[{status:'queued'}],now).action).toBe('wait');
  // Fresh dispatch: not stalled.
  expect(inFlightRepairTimedOut({status:'dispatched',workflow_run_id:123,updated_at:ago(5)},now)).toBe(false);
  // No run association stays with the unclaimed-dispatch expiry path.
  expect(inFlightRepairTimedOut({status:'dispatched',workflow_run_id:null,updated_at:ago(600)},now)).toBe(false);
});

it('recovers a stalled repair from its checkpoint instead of parking it',()=>{
  const repair={status:'patching',workflow_run_id:7,updated_at:ago(120),attempt_count:1,attempt_history:[],candidate:checkpoint};
  const disposition=stalledRepairDisposition(repair,[{status:'completed',conclusion:'success'}],now);
  expect(disposition.action).toBe('recover');
  expect(disposition.resumeFromCheckpoint).toBe(true);
  // An ambiguous absent run is not proof that its owner has settled.
  expect(stalledRepairDisposition(repair,[null],now).action).toBe('wait');
  expect(stalledRepairDisposition(repair,[],now)).toEqual({action:'wait',reason:'RUN_EVIDENCE_REQUIRED'});
  // Not yet timed out: no action.
  expect(stalledRepairDisposition({...repair,updated_at:ago(10)},[{status:'completed',conclusion:'success'}],now)).toEqual({action:'wait',reason:'NOT_TIMED_OUT'});
});

it('recovers a stalled repair regardless of attempt count — the attempt budget no longer escalates (owner ruling, Dec 26, 2026)',()=>{
  const repair={status:'patching',workflow_run_id:7,updated_at:ago(120),attempt_count:3,attempt_history:[],candidate:checkpoint};
  const disposition=stalledRepairDisposition(repair,[{status:'completed',conclusion:'success'}],now);
  expect(disposition.action).toBe('recover');
  expect(disposition.resumeFromCheckpoint).toBe(true);
  // Even a heavily attempted repair recovers; attempts are recorded, never a ceiling.
  const manyAttempts={...repair,attempt_count:25};
  expect(stalledRepairDisposition(manyAttempts,[{status:'completed',conclusion:'success'}],now).action).toBe('recover');
});

it('dispatch dedup: identical actor + goal yields one deterministic fingerprint',()=>{
  const a=repairGoalFingerprint('actor-1','Fix the broken widget rendering.');
  expect(a).toBe(repairGoalFingerprint('actor-1','Fix the broken widget rendering.'));
  expect(a).toMatch(/^goal:[a-f0-9]{64}$/);
  expect(repairGoalFingerprint('actor-2','Fix the broken widget rendering.')).not.toBe(a);
  expect(repairGoalFingerprint('actor-1','Fix a different thing.')).not.toBe(a);
});
