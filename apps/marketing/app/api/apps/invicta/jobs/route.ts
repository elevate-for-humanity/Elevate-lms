import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import { getInvictaCreditBalance } from '@/lib/invicta/credits';
import { INVICTA_CREDIT_COSTS } from '@/lib/invicta/credit-policy';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { createMasterStudioRun } from '@/lib/studio/master-runtime';
import { getInvictaWorkspace } from '@/lib/invicta/provisioning';
import { appendStudioRunEvent } from '@/lib/devstudio/studio-run';
import type { InvictaCreditOperation } from '@/lib/invicta/credit-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPGRADE_URL = `/store/apps/${INVICTA_APP_SLUG}`;
const MAX_GOAL_LENGTH = 4000;
const MAX_TARGET_CONTEXT_LENGTH = 1000;

/**
 * Job kinds the standalone Invicta app can direct. Browser-automation
 * jobs are a first-class, separately metered job type: they charge the
 * 'browser_job' operation, never 'studio_job'. The browser_job rate
 * lives in INVICTA_CREDIT_COSTS (lib/invicta/credit-policy.ts) — read
 * through a record view so this route compiles and behaves honestly
 * (503, below) until that key is present.
 */
type InvictaJobKind = 'studio' | 'browser';

const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;

function creditCostForKind(kind: InvictaJobKind): number | undefined {
  return kind === 'browser' ? CREDIT_COSTS.browser_job : CREDIT_COSTS.studio_job;
}

type AuthedUser = { id: string; email?: string };

/**
 * Shared session resolution for the Invicta customer API, mirroring the
 * checkout route idiom: a provider outage is a 503 (retryable), a missing
 * session is a 401. Every query below is scoped to the returned user's id
 * server-side — a client-supplied user id is never read or trusted.
 */
async function resolveCustomer(): Promise<
  { user: AuthedUser; supabase: Awaited<ReturnType<typeof createClient>> } | { response: NextResponse }
> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  return { user: { id: user.id, email: user.email }, supabase };
}

type StepRollup = {
  total: number;
  byStatus: Record<string, number>;
  completed: number;
};

/**
 * GET /api/apps/invicta/jobs
 *
 * The signed-in customer's own studio runs (studio_runs.user_id = session
 * user), newest first, each with a step status rollup, plus the caller's
 * credit balance and canonical Invicta access state.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user, supabase } = resolved;

  const db = await requireAdminClient();

  const { data: runs, error } = await db
    .from('studio_runs')
    .select(
      'id, goal, command, status, preview_url, result, failure, started_at, completed_at, created_at, updated_at',
    )
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    return NextResponse.json({ error: 'Your studio jobs could not be loaded.' }, { status: 500 });
  }

  const runRows = runs ?? [];
  const rollups = new Map<string, StepRollup>();
  const kinds = new Map<string, InvictaJobKind>();
  if (runRows.length > 0) {
    const runIds = runRows.map((run) => run.id);
    const [{ data: steps }, { data: submittedEvents }] = await Promise.all([
      db.from('studio_run_steps').select('run_id, status').in('run_id', runIds),
      // Job kind is recorded on the run's own event ledger at creation
      // ('invicta.job.submitted' — see POST below); runs without that
      // event predate the standalone app and are studio jobs.
      db
        .from('studio_run_events')
        .select('run_id, payload')
        .eq('event_type', 'invicta.job.submitted')
        .in('run_id', runIds),
    ]);
    for (const step of steps ?? []) {
      const rollup = rollups.get(step.run_id) ?? { total: 0, byStatus: {}, completed: 0 };
      rollup.total += 1;
      rollup.byStatus[step.status] = (rollup.byStatus[step.status] ?? 0) + 1;
      if (step.status === 'verified' || step.status === 'skipped') rollup.completed += 1;
      rollups.set(step.run_id, rollup);
    }
    for (const event of submittedEvents ?? []) {
      const jobKind = (event.payload as Record<string, unknown> | null)?.job_kind;
      kinds.set(event.run_id, jobKind === 'browser' ? 'browser' : 'studio');
    }
  }

  const [access, creditBalance] = await Promise.all([
    getInvictaAccess(user.id, supabase),
    getInvictaCreditBalance(db, user.id).catch(() => null),
  ]);

  return NextResponse.json({
    jobs: runRows.map((run) => ({
      ...run,
      kind: kinds.get(run.id) ?? 'studio',
      steps: rollups.get(run.id) ?? { total: 0, byStatus: {}, completed: 0 },
    })),
    creditBalance,
    access,
    creditCostPerJob: INVICTA_CREDIT_COSTS.studio_job,
    creditCosts: {
      studio_job: creditCostForKind('studio') ?? null,
      browser_job: creditCostForKind('browser') ?? null,
    },
  });
}

/**
 * POST /api/apps/invicta/jobs  { goal, kind?, targetContext? }
 *
 * kind is 'studio' (build / repair, studio_job operation) or 'browser'
 * (browser-automation task, browser_job operation — a first-class,
 * separately metered job type; browser jobs additionally require
 * targetContext naming the site/account the task runs against). Both
 * kinds are included in the free trial through the same credit ledger
 * and neither is free beyond it.
 *
 * Creates a job through THE canonical path — createMasterStudioRun —
 * which checks entitlement and debits credits through the ledger before
 * the run exists. A gate denial surfaces as the thrown error message and
 * is mapped to 403 with the upgrade URL. Before any of that, the strict
 * isolation gate below requires the customer's own workspace (their
 * GitHub repo + their Supabase project) to be ready, and the workspace
 * identifiers are recorded on the run's params so the ledger shows
 * where the work runs.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const body = await request.json().catch(() => ({}));
  const rawKind = body?.kind;
  if (rawKind !== undefined && rawKind !== 'studio' && rawKind !== 'browser') {
    return NextResponse.json({ error: 'Job kind must be "studio" or "browser".' }, { status: 400 });
  }
  const kind: InvictaJobKind = rawKind === 'browser' ? 'browser' : 'studio';
  const goal = typeof body?.goal === 'string' ? body.goal.trim() : '';
  if (!goal) {
    return NextResponse.json(
      { error: kind === 'browser' ? 'Describe the browser task you want Invicta to carry out.' : 'Describe the job you want Invicta to run.' },
      { status: 400 },
    );
  }
  if (goal.length > MAX_GOAL_LENGTH) {
    return NextResponse.json(
      { error: `Job description is too long (max ${MAX_GOAL_LENGTH} characters).` },
      { status: 400 },
    );
  }
  const targetContext =
    typeof body?.targetContext === 'string' ? body.targetContext.trim().slice(0, MAX_TARGET_CONTEXT_LENGTH) : '';
  if (kind === 'browser' && !targetContext) {
    return NextResponse.json(
      { error: 'For a browser task, name the target site or account the task runs against.' },
      { status: 400 },
    );
  }

  // Browser jobs meter on the browser_job operation. Until that rate is
  // present in the credit policy, refuse honestly instead of charging
  // the studio rate or running unmetered.
  const creditCost = creditCostForKind(kind);
  if (typeof creditCost !== 'number') {
    return NextResponse.json(
      { error: 'Browser jobs are being enabled and are not available yet. No credits were charged.' },
      { status: 503 },
    );
  }
  const operation = (kind === 'browser' ? 'browser_job' : 'studio_job') as InvictaCreditOperation;

  const db = await requireAdminClient();

  // Strict isolation gate (Dec 24, 2026): customer work runs ONLY in the
  // customer's own GitHub repo and Supabase project, bound in
  // invicta_customer_workspaces. No ready workspace → no job, and no
  // credits are debited (this check runs before createMasterStudioRun,
  // whose internal metering gate stays exactly as-is).
  const workspace = await getInvictaWorkspace(db, user.id).catch(() => null);
  if (!workspace || workspace.status !== 'ready') {
    return NextResponse.json(
      {
        error:
          'Finish connecting your accounts first: Invicta jobs run in your own GitHub repository and your own Supabase project, and your workspace is not ready yet.',
        code: 'WORKSPACE_NOT_READY',
        workspaceStatus: workspace?.status ?? 'missing',
        connectUrl: '/apps/invicta/studio#workspace',
      },
      { status: 403 },
    );
  }

  try {
    const { run, plan } = await createMasterStudioRun(db, {
      actorId: user.id,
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
    const creditBalance = await getInvictaCreditBalance(db, user.id).catch(() => null);
    return NextResponse.json(
      {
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
      },
      { status: 201 },
    );
  } catch (error) {
    // createMasterStudioRun throws Error(gate.error) when the Invicta
    // job gate denies the job (no entitlement, expired trial, or
    // insufficient credits) — that is a customer-facing 403, not a 500.
    const message = error instanceof Error ? error.message : 'The job could not be started.';
    return NextResponse.json({ error: message, upgradeUrl: UPGRADE_URL }, { status: 403 });
  }
}
