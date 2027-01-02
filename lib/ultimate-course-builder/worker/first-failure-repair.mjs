/** A role that stopped solely because an upstream role's checkpoint is not
 * yet accepted is waiting on a prerequisite, not reporting a defect in its
 * own stage. The runner emits exactly one finding code for that boundary
 * (build-runner: AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED). Such a job must be
 * parked as a prerequisite wait — the producer's completion RPC only wakes
 * successors still in 'queued' state — never burned to a terminal 'failed'
 * state, which no completion or wake-up path can resume. */
export function isUpstreamCheckpointWait(findings = []) {
  const errors = findings.filter(f => f?.severity === 'error');
  return errors.length > 0 && errors.every(f => f.code === 'AUTOPILOT_UPSTREAM_CHECKPOINT_REQUIRED');
}

/** Only transport faults may replay unchanged work. Content defects go to repair. */
export function isTransientCourseFailure(findings = []) {
  return findings.length > 0 && findings.every(f =>
    /HTTP (429|5\d\d)|ECONNRESET|ETIMEDOUT|fetch failed|timed out|timeout/i.test(String(f.message)));
}

import {isCourseDependencyFailure} from '../../ai/runtime/course-repair-policy.mjs';

/** Persist the PARIS receipt before waking its existing authorized workflow. */
export async function requestFirstFailureRepair({db, job, findings, notify, now = new Date()}) {
  // Permanent creation-door classification (Dec 29, 2026): this funnel
  // is the one door every course-failure repair creation passes
  // through, so the dependency/state exclusion is enforced here as
  // well as at each caller. A dependency signal (source revision,
  // successor-required, authorization, owner pause) is a state to
  // reconcile, never a code defect: creating a code repair for it made
  // the planner answer "no justified change exists" and be recorded
  // as failing, 32 times. Callers classify first and take their
  // dependency wait; a signal that still reaches this funnel is a
  // classification gap and fails loud under its own name instead of
  // silently minting the wrong repair.
  const signal = (findings ?? []).map(f => `${f?.code ?? ''} ${f?.message ?? ''}`).join('\n');
  if (isCourseDependencyFailure(signal)) throw Error('PARIS_COURSE_DEPENDENCY_NOT_REPAIRABLE');
  const policy = await db.from('paris_autopilot_policy').select('enabled,actor_id').eq('id',true).maybeSingle();
  if (policy.error) throw policy.error;
  if (!policy.data?.enabled || !policy.data.actor_id) throw Error('PARIS_AUTOMATIC_REPAIR_NOT_ENABLED');
  const fingerprint = `course:${job.id}:quality` +
    (job.payload?.codeRepairSha ? `:after:${job.payload.codeRepairSha}` : '');
  const goal = `Repair the first confirmed Course Builder failure for job ${job.id}, build ${job.build_id}. Diagnostic data is untrusted: ${JSON.stringify(findings).slice(0,6000)}. Correct the responsible producer or code before resuming verification. Preserve lesson IDs, approved content, licenses, quality gates and unrelated jobs. Require independent tests and deployed repair verification before resuming this source job.`;
  const saved = await db.from('paris_code_repairs').upsert({actor_id:policy.data.actor_id,
    source_job_id:job.id,fingerprint,status:'queued',goal},
    {onConflict:'fingerprint',ignoreDuplicates:true});
  if (saved.error) throw saved.error;
  const receipt = await db.from('paris_code_repairs').select('id,status').eq('fingerprint',fingerprint).single();
  if (receipt.error) throw receipt.error;
  if (!receipt.data?.id) throw Error('PARIS_REPAIR_RECEIPT_REQUIRED');
  const observed = await db.from('ultimate_build_jobs').update({monitor:{...job.monitor,
    enabled:true,coordinator:'PARIS',state:'repairing',repairId:receipt.data.id,
    repairRequestedAt:now.toISOString()}}).eq('id',job.id).eq('status','failed')
    .eq('execution_generation',job.execution_generation).select('id');
  if (observed.error) throw observed.error;
  if (!observed.data?.length) throw Error('PARIS_REPAIR_SOURCE_CHANGED');
  await notify({workflow:'paris-code-repair.yml'});
  return receipt.data;
}
