import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { decomposePlan, type Plan } from '@/lib/platform/planner';
import { ensureCanonicalStudioRun, appendStudioRunEvent } from '@/lib/devstudio/studio-run';
import { authorizeInvictaStudioJob } from '@/lib/invicta/job-gate';
import type { InvictaCreditOperation } from '@/lib/invicta/credit-policy';

export type MasterStudioSpecialist = 'ELLIE' | 'PARIS' | 'LIZZY' | 'ZORA' | 'OWN_ENGINE' | 'ROUTER';

const SPECIALIST_RULES: Array<{ specialist: MasterStudioSpecialist; pattern: RegExp }> = [
  { specialist: 'ELLIE', pattern: /\b(course|curriculum|lesson|assessment|student|lms|credential)\b/i },
  { specialist: 'PARIS', pattern: /\b(application|admission|interview|website|marketing|workforce|employer|media)\b/i },
  { specialist: 'ZORA', pattern: /\b(compliance|policy|audit|security|rls|claim|governance)\b/i },
  { specialist: 'OWN_ENGINE', pattern: /\b(refactor|typescript|repository|codebase|multi-file|implementation)\b/i },
  { specialist: 'LIZZY', pattern: /\b(deploy|build|container|operations|github|database|supabase|workflow|runtime)\b/i },
];

export function selectMasterStudioSpecialist(command: string): MasterStudioSpecialist {
  // The OWN_ENGINE specialist label is retained for historical plan records
  // only — no executor maps it to OwnEngine, and OwnEngine has been
  // removed. Code work always falls through to ROUTER (the owned engine),
  // never to OwnEngine.
  const matched = SPECIALIST_RULES.find((rule) => rule.pattern.test(command))?.specialist ?? 'ROUTER';
  if (matched === 'OWN_ENGINE') return 'ROUTER';
  return matched;
}

export function prepareMasterStudioPlan(goal: string, params: Record<string, string> = {}): Plan {
  const plan = decomposePlan(goal, params);
  return {
    ...plan,
    steps: plan.steps.map((step) => ({
      ...step,
      runner: step.runner || selectMasterStudioSpecialist(step.command),
    })),
  };
}

export async function recordMasterStudioArtifact(
  db: SupabaseClient,
  input: {
    runId: string;
    stepId?: string;
    type: string;
    name: string;
    uri?: string;
    status?: 'draft' | 'generated' | 'validating' | 'verified' | 'failed' | 'published';
    metadata?: Record<string, unknown>;
    evidence?: Array<Record<string, unknown>>;
  },
) {
  const { data, error } = await db.from('studio_run_artifacts').insert({
    run_id: input.runId,
    step_id: input.stepId ?? null,
    artifact_type: input.type,
    name: input.name,
    uri: input.uri ?? null,
    status: input.status ?? 'generated',
    metadata: input.metadata ?? {},
    evidence: input.evidence ?? [],
  }).select('id').single();
  if (error) throw error;
  await appendStudioRunEvent(db, input.runId, 'artifact.recorded', input.name, {
    artifact_id: data.id,
    artifact_type: input.type,
    status: input.status ?? 'generated',
  }, input.stepId);
  return data.id as string;
}

export async function createMasterStudioRun(
  db: SupabaseClient,
  input: {
    actorId: string;
    conversationId?: string;
    organizationId?: string;
    courseId?: string;
    goal: string;
    params?: Record<string, string>;
    /**
     * Which metered Invicta operation this run is (Dec 24, 2026):
     * 'studio_job' for build/repair work (the default, unchanged for
     * every existing caller), 'browser_job' for browser-automation jobs
     * from the standalone Invicta app. Passed straight through to the
     * job gate so the debit uses the operation's own credit cost.
     */
    operation?: InvictaCreditOperation;
    /**
     * Per-job credit cost override (Dec 24, 2026), forwarded to the
     * Invicta job gate: the standalone app prices model/intensity
     * selections from lib/invicta/model-catalog.ts. Omitted by every
     * other caller, which keeps the gate's flat policy cost.
     */
    creditCost?: number;
    /**
     * Record-only runs (Dec 23, 2026): the Dev Studio CHAT surface
     * persists the master plan graph as bookkeeping for the
     * conversation it is answering inline with its own tools — it
     * never queues the plan for execution. Before this option, those
     * steps were persisted as 'pending', and because no background
     * driver existed for studio steps they sat pending forever,
     * indistinguishable from real queued work (production census,
     * Dec 23, 2026: 142 pending steps in 39 checkpoint-less planning
     * runs, every one a chat bookkeeping graph). A record-only plan's
     * steps are persisted in the terminal 'skipped' state with the
     * reason on the run event, so the graph stays as evidence without
     * pretending to be a queue. Executable plans are created by the
     * /plan surface, which owns the execution loop (and the studio
     * step drain resumes its checkpointed runs in the background).
     */
    recordOnly?: boolean;
  },
) {
  // Invicta metering gate (same gate as the plan route): creating an
  // executable master studio run is creating a job — entitlement is
  // checked and the credit cost is debited through the ledger before
  // the run exists. Record-only runs are chat bookkeeping (their one
  // caller is the Admin Dev Studio chat surface; they never queue
  // work), so no job is created and nothing is metered.
  if (!input.recordOnly) {
    const gate = await authorizeInvictaStudioJob(db, input.actorId, input.operation, input.creditCost);
    if (!gate.allowed) {
      throw new Error(gate.error);
    }
  }
  const prepared = prepareMasterStudioPlan(input.goal, input.params);
  const plan = input.recordOnly
    ? {
        ...prepared,
        steps: prepared.steps.map((step) => ({ ...step, status: 'skipped' as const })),
      }
    : prepared;
  const run = await ensureCanonicalStudioRun(db, {
    actorId: input.actorId,
    conversationId: input.conversationId,
    organizationId: input.organizationId,
    courseId: input.courseId,
    command: input.goal,
    plan,
  });
  await appendStudioRunEvent(db, run.id, 'master.plan.ready', 'Master Studio plan prepared', {
    plan_id: plan.id,
    specialists: [...new Set(plan.steps.map((step) => step.runner).filter(Boolean))],
    step_count: plan.steps.length,
    record_only: input.recordOnly === true,
  });
  if (input.recordOnly) {
    await appendStudioRunEvent(db, run.id, 'master.plan.recorded',
      'Plan recorded as conversation bookkeeping only; execution was not queued on this surface. Executable plans run through the Studio plan surface.',
      { plan_id: plan.id, disposition: 'recorded_not_queued' });
  }
  return { run, plan };
}
