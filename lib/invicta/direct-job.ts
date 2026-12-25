import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_CREDIT_COSTS } from './credit-policy';
import { INVICTA_APP_SLUG } from './plans';
import { createMasterStudioRun } from '@/lib/studio/master-runtime';
import { getInvictaWorkspace } from './provisioning';
import { appendStudioRunEvent } from '@/lib/devstudio/studio-run';
import type { InvictaCreditOperation } from './credit-policy';

/**
 * Job directing for the standalone Invicta app — the sequence the jobs
 * API route's POST ran inline, extracted so every hub surface (the jobs
 * route, the hub's idea actions, chat) directs work through ONE path.
 *
 * Behavior is the route's, unchanged: browser jobs meter on the
 * browser_job operation and refuse honestly (503, no charge) until that
 * rate exists; the strict isolation gate requires the customer's own
 * workspace (their GitHub repo + their Supabase project) to be ready
 * before anything is created or debited; creation goes through
 * createMasterStudioRun, whose internal Invicta gate checks entitlement
 * and debits credits through the ledger — a gate denial surfaces here
 * as a 403 result carrying the upgrade URL.
 */

export type InvictaJobKind = 'studio' | 'browser';

export type DirectInvictaJobResult =
  | {
      ok: true;
      runId: string;
      kind: InvictaJobKind;
      creditCost: number;
      creditBalance: number | null;
      plan: {
        id: string;
        goal: string;
        status: string;
        stepCount: number;
        steps: Array<{ order: number; title: string; runner: string | null; status: string }>;
      };
      target: {
        repo: string | null;
        repoUrl: string | null;
        supabaseProjectRef: string | null;
        supabaseProjectName: string | null;
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      workspaceStatus?: string;
      upgradeUrl?: string;
      connectUrl?: string;
    };

const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;

function creditCostForKind(kind: InvictaJobKind): number | undefined {
  return kind === 'browser' ? CREDIT_COSTS.browser_job : CREDIT_COSTS.studio_job;
}

export async function directInvictaJob(
  db: SupabaseClient<any>,
  userId: string,
  input: { goal: string; kind: InvictaJobKind; targetContext?: string },
): Promise<DirectInvictaJobResult> {
  const { goal, kind } = input;
  const targetContext = input.targetContext ?? '';

  // Browser jobs meter on the browser_job operation. Until that rate is
  // present in the credit policy, refuse honestly instead of charging
  // the studio rate or running unmetered.
  const creditCost = creditCostForKind(kind);
  if (typeof creditCost !== 'number') {
    return {
      ok: false,
      status: 503,
      error: 'Browser jobs are being enabled and are not available yet. No credits were charged.',
    };
  }
  const operation = (kind === 'browser' ? 'browser_job' : 'studio_job') as InvictaCreditOperation;

  // Strict isolation gate (Dec 24, 2026): customer work runs ONLY in the
  // customer's own GitHub repo and Supabase project, bound in
  // invicta_customer_workspaces. No ready workspace → no job, and no
  // credits are debited (this check runs before createMasterStudioRun,
  // whose internal metering gate stays exactly as-is).
  const workspace = await getInvictaWorkspace(db, userId).catch(() => null);
  if (!workspace || workspace.status !== 'ready') {
    return {
      ok: false,
      status: 403,
      error:
        'Finish connecting your accounts first: Invicta jobs run in your own GitHub repository and your own Supabase project, and your workspace is not ready yet.',
      code: 'WORKSPACE_NOT_READY',
      workspaceStatus: workspace?.status ?? 'missing',
      connectUrl: '/apps/invicta/studio#workspace',
    };
  }

  try {
    const { run, plan } = await createMasterStudioRun(db, {
      actorId: userId,
      goal,
      // Metering: browser jobs debit the browser_job operation through
      // the same gate inside createMasterStudioRun; studio jobs keep
      // the default studio_job operation.
      operation,
      // Record WHAT the job is and WHERE the work runs on the run
      // itself, so the platform's run ledger (CRM record only) always
      // names the job kind and the customer's own repo / project as the
      // target — never Elevate storage.
      params: {
        job_kind: kind,
        target_repo: workspace.github_repo_full_name ?? '',
        target_repo_url: workspace.github_repo_url ?? '',
        target_supabase_ref: workspace.supabase_project_ref ?? '',
        target_supabase_project: workspace.supabase_project_name ?? '',
        ...(kind === 'browser' ? { target_site_context: targetContext } : {}),
      },
    });
    // The run ledger entry that makes the job kind (and its target)
    // readable back from the platform's own records — the jobs list and
    // detail views label browser jobs from this event. Best-effort: the
    // job itself is already created and metered at this point.
    await appendStudioRunEvent(
      db,
      run.id,
      'invicta.job.submitted',
      kind === 'browser'
        ? `Browser task submitted for ${targetContext}`
        : 'Studio job submitted from the Invicta app',
      {
        job_kind: kind,
        operation,
        credit_cost: creditCost,
        target_repo: workspace.github_repo_full_name,
        target_supabase_ref: workspace.supabase_project_ref,
        ...(kind === 'browser' ? { target_site_context: targetContext } : {}),
      },
    ).catch(() => undefined);
    const creditBalance = await getInvictaCreditBalance(db, userId).catch(() => null);
    return {
      ok: true,
      runId: run.id,
      kind,
      plan: {
        id: plan.id,
        goal: plan.goal,
        status: plan.status,
        stepCount: plan.steps.length,
        steps: plan.steps.map((step) => ({
          order: step.order,
          title: step.title,
          runner: step.runner ?? null,
          status: step.status,
        })),
      },
      creditCost,
      creditBalance,
      target: {
        repo: workspace.github_repo_full_name,
        repoUrl: workspace.github_repo_url,
        supabaseProjectRef: workspace.supabase_project_ref,
        supabaseProjectName: workspace.supabase_project_name,
      },
    };
  } catch (error) {
    // createMasterStudioRun throws Error(gate.error) when the Invicta
    // job gate denies the job (no entitlement, expired trial, or
    // insufficient credits) — that is a customer-facing 403, not a 500.
    const message = error instanceof Error ? error.message : 'The job could not be started.';
    return { ok: false, status: 403, error: message, upgradeUrl: `/store/apps/${INVICTA_APP_SLUG}` };
  }
}
