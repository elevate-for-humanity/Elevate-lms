import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { recordChatMessage } from './hub';

/**
 * The terminal word on a customer job, in the customer's own chat
 * thread (Dec 27, 2026).
 *
 * Before this module, a directed job's chat thread received exactly
 * one studio message — the submission receipt — and then silence:
 * when the job finished, and when it failed, nothing was ever posted
 * back. A customer learned the outcome only by pressing into the
 * Studio and reading a status chip, and a failure's reason stayed
 * buried in step JSON. Elizabeth hit exactly that: a build that
 * failed at 0/3 steps with no word in the thread at all.
 *
 * The step drain calls this after a customer lane runs (beside the
 * Play job-finished notification). It reads the run and its lane
 * ledger — the ledger is the only truth — and records ONE outcome
 * message per run, fenced by an 'invicta.job.outcome_recorded' run
 * event so no drain pass can ever post it twice. Best-effort by
 * design: the caller swallows failures, and a missing outcome
 * message never changes the run's own verdict.
 */

const REASON_WORDS: Record<string, string> = {
  TRANSITION_UNVERIFIED: 'a verification step could not be completed',
  INVALID_MODEL_OUTPUT: 'the model\u2019s plan could not be used',
  MODEL_RECEIPT_UNVERIFIED: 'the model\u2019s work could not be verified',
  SELECTED_MODEL_UNAVAILABLE: 'the selected model was not available',
  PROVIDER_RESPONSE_UNCERTAIN: 'the connection was interrupted mid-job',
  PROVIDER_REQUEST_FAILED: 'the workspace provider refused a request',
  READBACK_UNVERIFIED: 'a written file could not be read back',
  COMMIT_READBACK_UNVERIFIED: 'a written file could not be read back',
  STORAGE_WRITE_FAILED: 'a file could not be written to the workspace',
  WORKSPACE_PROOF_MISMATCH: 'the workspace changed while the job ran',
  SCOPE_CHANGED: 'the workspace changed while the job ran',
  REPOSITORY_OWNER_MISMATCH: 'the connected repository could not be verified',
  PLAN_NOT_DURABLE: 'the plan could not be recorded',
  CHECKPOINT_MISMATCH: 'the job\u2019s checkpoint could not be verified',
  CREDIT_RECEIPT_UNVERIFIED: 'the credit receipt could not be verified',
  BLANK_DELIVERY: 'the page it built came out blank',
  PHANTOM_ASSET_DELIVERY: 'the page pointed at a picture or file that was never built',
};

function reasonWords(reason: string | null | undefined): string {
  if (!reason) return 'the build could not be completed and verified';
  const tail = reason.replace(/^INVICTA_(GENERAL_|PLATFORM_|CUSTOMER_)?/, '');
  return REASON_WORDS[tail] ?? 'the build could not be completed and verified';
}

type LaneSettlement = {
  state: string | null;
  creditCost: number;
  reason: string | null;
  result: Record<string, unknown> | null;
  /** The settle returned the charge (a pre-plan refund, or a
   * post-plan failure the fault classifier laid on Invicta). */
  refunded: boolean;
};

async function laneSettlement(
  db: SupabaseClient<any>,
  kind: string | null,
  runId: string,
  userId: string,
): Promise<LaneSettlement> {
  const table = kind === 'general_job' ? 'invicta_general_jobs'
    : kind === 'platform_job' ? 'invicta_platform_jobs'
    : kind === 'browser_job' ? 'invicta_browser_jobs'
    : null;
  if (!table) return { state: null, creditCost: 0, reason: null, result: null, refunded: false };
  const { data } = await db
    .from(table)
    .select('state, credit_cost, result')
    .eq('run_id', runId)
    .eq('owner_id', userId)
    .maybeSingle();
  const row = data as { state?: string; credit_cost?: number; result?: Record<string, unknown> | null } | null;
  if (!row) return { state: null, creditCost: 0, reason: null, result: null, refunded: false };
  return {
    state: row.state ?? null,
    creditCost: typeof row.credit_cost === 'number' ? row.credit_cost : 0,
    reason: typeof row.result?.reason === 'string' ? (row.result.reason as string) : null,
    result: row.result ?? null,
    refunded: row.result?.refunded === true,
  };
}

export async function recordInvictaJobOutcomeMessage(
  db: SupabaseClient<any>,
  runId: string,
  userId: string,
): Promise<{ recorded: boolean }> {
  const { data: run } = await db
    .from('studio_runs')
    .select('id, goal, status, preview_url, context')
    .eq('id', runId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!run) return { recorded: false };
  const status = run.status as string;
  if (status !== 'completed' && status !== 'failed') return { recorded: false };

  const { data: prior } = await db
    .from('studio_run_events')
    .select('id')
    .eq('run_id', runId)
    .eq('event_type', 'invicta.job.outcome_recorded')
    .limit(1);
  if (prior?.length) return { recorded: false };

  const kind = (run.context as Record<string, unknown> | null)?.invicta_execution_kind as string | null ?? null;
  const goal = (run.goal as string) ?? 'Your job';
  const settlement = await laneSettlement(db, kind, runId, userId);

  let body: string;
  if (status === 'completed') {
    if (kind === 'platform_job') {
      const files = Array.isArray(settlement.result?.files) ? settlement.result.files.length : 0;
      body = `Done — \u201c${goal}\u201d is finished. I built ${files === 1 ? '1 file' : `${files} files`} in your Invicta workspace and verified every one by readback. Open the result to see your page.`;
    } else if (kind === 'general_job') {
      const repo = typeof settlement.result?.repo === 'string' ? settlement.result.repo : null;
      const branch = typeof settlement.result?.branch === 'string' ? settlement.result.branch : null;
      body = repo && branch
        ? `Done — \u201c${goal}\u201d is finished. The files are staged on a branch in your repository (${repo} · ${branch}) for your review; nothing was merged or deployed. Open it in the Studio to see the delivery.`
        : `Done — \u201c${goal}\u201d is finished. Open it in the Studio to see the delivery.`;
    } else if (kind === 'workspace_inspection') {
      body = 'Workspace verification recorded: your GitHub repository and Supabase project check out. It was read-only — no code or model execution, and no credits charged.';
    } else if (kind === 'browser_job') {
      body = `Done — \u201c${goal}\u201d is finished. The full record is in the Studio.`;
    } else {
      body = `Done — \u201c${goal}\u201d is finished. Open it in the Studio to see the result.`;
    }
  } else {
    // Failed. A refunded lane returned the reservation; a failed lane
    // kept the charge for work attempted — say which, plainly.
    if (!settlement.reason) {
      const { data: failedStep } = await db
        .from('studio_run_steps')
        .select('error')
        .eq('run_id', runId)
        .eq('status', 'failed')
        .order('ordinal', { ascending: true })
        .limit(1);
      const message = (failedStep?.[0]?.error as { message?: string } | null)?.message;
      settlement.reason = typeof message === 'string' ? message : null;
    }
    const words = reasonWords(settlement.reason);
    if (settlement.state === 'refunded' || settlement.refunded) {
      // A refunded failure says so, whichever settle returned the
      // charge — the pre-plan refund, or the post-plan settle that
      // refunds an Invicta-fault failure in the same transaction.
      // Before this, a fault-refunded failure read as a plain
      // failure and the customer was never told the credits came
      // back.
      body = settlement.creditCost > 0
        ? `\u201c${goal}\u201d couldn\u2019t run — ${words}. Your ${settlement.creditCost} credits were returned; nothing was charged for it.`
        : `\u201c${goal}\u201d couldn\u2019t run — ${words}. No credits were charged.`;
    } else {
      body = `\u201c${goal}\u201d didn\u2019t finish — ${words}. The details are on the job\u2019s ledger in the Studio.`;
    }
  }

  const message = await recordChatMessage(db, userId, { role: 'studio', body, runId });
  await db.from('studio_run_events').insert({
    run_id: runId,
    event_type: 'invicta.job.outcome_recorded',
    level: 'info',
    message: 'Job outcome posted to the customer chat thread.',
    payload: { job_status: status, execution_kind: kind, chat_message_id: message.id },
  });
  return { recorded: true };
}
