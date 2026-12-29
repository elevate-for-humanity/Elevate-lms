import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import {
  decideInvictaBrowserTier,
  decideInvictaPermission,
  getInvictaPermission,
  getInvictaPermissions,
} from '@/lib/invicta/permissions';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaAccess } from '@/lib/invicta/access';
import { warmCustomerPoolOnArrival } from '@/lib/invicta/customer-pool-warmup';
import { getInvictaCreditBalance } from '@/lib/invicta/credits';
import { INVICTA_CREDIT_COSTS } from '@/lib/invicta/credit-policy';
import { customerCandidateEnabled } from '@/lib/invicta/customer-candidate-feature';
import { directInvictaJob, resumeWaitingInvictaJobs, type DirectInvictaJobResult } from '@/lib/invicta/direct-job';
import {
  INVICTA_INTENSITIES,
  INVICTA_MODELS,
  INVICTA_MODEL_RATES,
  isInvictaIntensity,
  isInvictaModelId,
  type InvictaIntensity,
  type InvictaModelId,
} from '@/lib/invicta/model-catalog';
import {
  INVICTA_ENVIRONMENTS,
  isInvictaEnvironmentId,
  type InvictaEnvironmentId,
} from '@/lib/invicta/environments';
import { getInvictaPreferences } from '@/lib/invicta/preferences';
import { checkInvictaSessionCapacity } from '@/lib/invicta/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
      'id, goal, command, status, preview_url, result, failure, context, started_at, completed_at, created_at, updated_at',
    )
    .eq('user_id', user.id)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    return NextResponse.json({ error: 'Your studio jobs could not be loaded.' }, { status: 500 });
  }

  const runRows = runs ?? [];
  const rollups = new Map<string, StepRollup>();
  const kinds = new Map<string, InvictaJobKind>();
  const selections = new Map<
    string,
    { model: string | null; intensity: string | null; environment: string | null; tier: string | null }
  >();
  if (runRows.length > 0) {
    const runIds = runRows.map((run) => run.id);
    const [{ data: steps }, { data: submittedEvents }] = await Promise.all([
      db.from('studio_run_steps').select('run_id, status').in('run_id', runIds),
      // Job kind is recorded on the run's own event ledger at creation
      // ('invicta.job.submitted' — see POST below); runs without that
      // event have no recorded job kind.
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
      const payload = (event.payload as Record<string, unknown> | null) ?? {};
      const jobKind = payload.job_kind;
      kinds.set(event.run_id, jobKind === 'browser' ? 'browser' : 'studio');
      // Model / intensity / environment are recorded on the same
      // submission event (Dec 24, 2026) — runs submitted before the
      // picker existed have none and read back as null (they ran on
      // the platform default at the flat rate).
      selections.set(event.run_id, {
        model: typeof payload.model === 'string' ? payload.model : null,
        intensity: typeof payload.intensity === 'string' ? payload.intensity : null,
        environment: typeof payload.environment === 'string' ? payload.environment : null,
        tier: typeof payload.tier === 'string' ? payload.tier : null,
      });
    }
  }

  const access = await getInvictaAccess(user.id, supabase);
  const [creditBalance, preferences, sessionCapacity] = await Promise.all([
    getInvictaCreditBalance(db, user.id).catch(() => null),
    getInvictaPreferences(db, user.id).catch(() => null),
    checkInvictaSessionCapacity(db, user.id, access).catch(() => null),
  ]);

  return NextResponse.json({
    jobs: runRows.map((run) => {
      // The run context is internal bookkeeping; the only part the
      // client renders is whether the job is parked waiting for a
      // workspace connection (and whether it can now be resumed).
      const { context: runContext, ...runFields } = run as Record<string, unknown> & {
        context?: {
          invicta_waiting?: { reason?: string; missing?: string[]; resume_available?: boolean; resumed_run_id?: string };
        } | null;
      };
      const parked = runContext?.invicta_waiting;
      const waiting =
        parked && parked.reason === 'workspace_connection' && !parked.resumed_run_id
          ? { missing: parked.missing ?? [], resumeAvailable: parked.resume_available === true }
          : null;
      return {
      ...runFields,
      waiting,
      kind: kinds.get(run.id) ?? 'studio',
      tier: selections.get(run.id)?.tier ?? null,
      model: selections.get(run.id)?.model ?? null,
      intensity: selections.get(run.id)?.intensity ?? null,
      environment: selections.get(run.id)?.environment ?? null,
      steps: rollups.get(run.id) ?? { total: 0, byStatus: {}, completed: 0 },
      };
    }),
    creditBalance,
    access,
    candidateEnabled: customerCandidateEnabled(user.id),
    creditCostPerJob: INVICTA_CREDIT_COSTS.studio_job,
    creditCosts: {
      studio_job: creditCostForKind('studio') ?? null,
      browser_job: creditCostForKind('browser') ?? null,
    },
    // Model / intensity / environment surface (Dec 24, 2026): the
    // catalogs and the PROPOSED rate table the picker renders from,
    // the customer's saved preferences, and the parallel-session
    // state (active sessions vs the plan catalog's limit).
    models: INVICTA_MODELS,
    intensities: INVICTA_INTENSITIES,
    environments: INVICTA_ENVIRONMENTS,
    modelRates: INVICTA_MODEL_RATES,
    preferences,
    sessions: sessionCapacity
      ? { active: sessionCapacity.active, limit: sessionCapacity.limit }
      : null,
  });
}

/**
 * POST /api/apps/invicta/jobs
 * { goal, kind?, targetContext?, tier?, vaultItemId?, model?, intensity?, environment? }
 *
 * kind is 'studio' (build / repair, studio_job operation) or 'browser'
 * (browser-automation task, browser_job operation — a first-class,
 * separately metered job type; browser jobs additionally require
 * targetContext naming the site/account the task runs against). Both
 * kinds are included in the free trial through the same credit ledger
 * and neither is free beyond it.
 *
 * Browser jobs carry a tier: 'browse' (look only — the original
 * behavior) or 'work' (the transacting tier: sign in with the
 * customer's vault login, fill in and submit forms). tier 'work'
 * may name vaultItemId — one of the customer's own vault logins the
 * job may sign in with. The tier gate above (jobs.browser, plus
 * jobs.browser.transact and vault.use for the work tier) decides
 * before admission; a purchase or payment step is never part of
 * admission at all — the executor parks for the customer's own
 * confirmation of that step.
 *
 * model / intensity / environment are the customer's selection from
 * the Invicta catalogs (lib/invicta/model-catalog.ts,
 * lib/invicta/environments.ts): each falls back to the customer's
 * saved preference, then the catalog default; the job debits the
 * PROPOSED rate for the combination, and the selection + credits
 * charged are recorded on the run and its submission ledger event.
 * A parallel-session check against the plan catalog's
 * parallel_sessions limit runs before any metering.
 *
 * Creates a job through THE canonical path — createMasterStudioRun —
 * which checks entitlement and debits credits through the ledger before
 * the run exists. A gate denial surfaces as the thrown error message and
 * is mapped to 403 with the upgrade URL. Connecting accounts is an
 * optional plug-in, never an entry gate: inside directInvictaJob the
 * customer's workspace is consulted only by the jobs that genuinely
 * need it, at the point of need — a job that needs a connection the
 * customer has not made yet comes back as a parked waiting job (202,
 * WORKSPACE_CONNECTION_NEEDED, with the waiting run's id), not a
 * refusal, and no credits are charged while it waits.
 *
 * An optional spaceId directs the job into one of the customer's own
 * spaces: the space's saved defaults join the selection resolution
 * (explicit > space > preference > catalog) and the created run is
 * attached to the space.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user, supabase } = resolved;

  // Warm-on-arrival (owner ruling, Dec 29, 2026): a job submission
  // is a customer arrival at the pool's work. The studio page fires
  // the warm on load; this covers submissions that arrive without a
  // fresh page load. Fire-and-forget — it cannot delay or fail the
  // submission.
  warmCustomerPoolOnArrival();

  const body = await request.json().catch(() => ({}));
  const rawKind = body?.kind;
  if (rawKind !== undefined && rawKind !== 'studio' && rawKind !== 'browser') {
    return NextResponse.json({ error: 'Job kind must be "studio" or "browser".' }, { status: 400 });
  }
  const kind: InvictaJobKind = rawKind === 'browser' ? 'browser' : 'studio';

  // Model / intensity / environment selection (Dec 24, 2026). Each is
  // optional: an omitted selection falls back to the directing space's
  // defaults, then the customer's saved preference, then the catalog
  // default (resolution lives in lib/invicta/direct-job.ts). A
  // present-but-unknown value is a 400 — never silently reinterpreted.
  if (body?.model !== undefined && !isInvictaModelId(body.model)) {
    return NextResponse.json(
      { error: 'Unknown model. Pick one of the models in the Invicta catalog.' },
      { status: 400 },
    );
  }
  if (body?.intensity !== undefined && !isInvictaIntensity(body.intensity)) {
    return NextResponse.json(
      { error: 'Unknown intensity. Pick "light", "standard", or "deep".' },
      { status: 400 },
    );
  }
  if (body?.environment !== undefined && !isInvictaEnvironmentId(body.environment)) {
    return NextResponse.json(
      { error: 'Unknown environment. Pick one of the Invicta environments.' },
      { status: 400 },
    );
  }
  const requestedModel = isInvictaModelId(body?.model) ? (body.model as InvictaModelId) : null;
  const requestedIntensity = isInvictaIntensity(body?.intensity)
    ? (body.intensity as InvictaIntensity)
    : null;
  const requestedEnvironment = isInvictaEnvironmentId(body?.environment)
    ? (body.environment as InvictaEnvironmentId)
    : null;
  const spaceId =
    typeof body?.spaceId === 'string' && body.spaceId.trim() ? body.spaceId.trim() : null;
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

  // Browser tier (Dec 27, 2026): 'browse' is the original look-only
  // tier; 'work' is the transacting tier — sign in with the
  // customer's vault login, fill in and submit forms. A vault login
  // can only be named on a work-tier browser job, and it must be a
  // well-formed item id (ownership and kind are proven again in the
  // admission SQL — this door never trusts the id on its own).
  const rawTier = body?.tier;
  if (rawTier !== undefined && rawTier !== 'browse' && rawTier !== 'work') {
    return NextResponse.json({ error: 'Browser tier must be "browse" or "work".' }, { status: 400 });
  }
  const browserTier: 'browse' | 'work' = kind === 'browser' && rawTier === 'work' ? 'work' : 'browse';
  const rawVaultItemId =
    typeof body?.vaultItemId === 'string' && body.vaultItemId.trim() ? body.vaultItemId.trim() : null;
  if (rawVaultItemId && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(rawVaultItemId)) {
    return NextResponse.json({ error: 'That vault login id is not well-formed.' }, { status: 400 });
  }
  if (rawVaultItemId && (kind !== 'browser' || browserTier !== 'work')) {
    return NextResponse.json(
      { error: 'A vault login can only be named on a do-work browser job.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  // Per-action permission (Dec 27, 2026): the customer's own mode for
  // this job kind governs, consulted here — the one door every job
  // submission passes through. Deny refuses before any admission;
  // ask without the customer's confirmation answers 409 so the
  // surface can ask and resubmit with confirmed: true. The catalog
  // defaults (jobs allow) preserve the pre-permissions behavior.
  if (kind === 'browser') {
    // The browser-tier gate composes the customer's modes:
    // jobs.browser governs every browser job; the work tier also
    // answers to jobs.browser.transact (default Ask), and a named
    // vault login to vault.use (default Ask). The 409 prompt names
    // what the job will do before it runs.
    const modes = await getInvictaPermissions(db, user.id);
    const gate = decideInvictaBrowserTier({
      tier: browserTier,
      browserMode: modes['jobs.browser'] ?? 'allow',
      transactMode: modes['jobs.browser.transact'] ?? 'ask',
      vaultMode: modes['vault.use'] ?? 'ask',
      hasVaultItem: Boolean(rawVaultItemId),
      interactive: true,
      confirmed: body?.confirmed === true,
    });
    if (!gate.allowed) {
      if (gate.confirmationRequired) {
        return NextResponse.json(
          {
            error: 'PERMISSION_CONFIRMATION_REQUIRED',
            message: gate.prompt,
            action: gate.blockedBy ?? (browserTier === 'work' ? 'jobs.browser.transact' : 'jobs.browser'),
          },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: gate.prompt }, { status: 403 });
    }
  } else {
    const permissionMode = await getInvictaPermission(db, user.id, 'jobs.studio');
    const permission = decideInvictaPermission(permissionMode, {
      interactive: true,
      confirmed: body?.confirmed === true,
    });
    if (!permission.allowed) {
      if (permission.confirmationRequired) {
        return NextResponse.json(
          {
            error: 'PERMISSION_CONFIRMATION_REQUIRED',
            message: 'Your permissions ask you to confirm this kind of job first. Confirm to run it.',
            action: 'jobs.studio',
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        {
          error:
            'Your permissions block this kind of job. Change it in Settings, under Permissions, if you want Invicta to run it.',
        },
        { status: 403 },
      );
    }
  }

  // If the workspace became ready since a job was parked, pick the
  // waiting jobs up first (best-effort).
  await resumeWaitingInvictaJobs(db, user.id).catch(() => undefined);
  // The shared customer-admission path rechecks entitlement and scope.
  const result = await directInvictaJob(db, user.id, {
    goal,
    kind,
    targetContext,
    browserTier,
    browserVaultItemId: rawVaultItemId,
    model: requestedModel,
    intensity: requestedIntensity,
    environment: requestedEnvironment,
    spaceId,
    requestId: request.headers.get('Idempotency-Key'),
    candidatePath: typeof body?.candidatePath==='string' ? body.candidatePath.trim().slice(0,240) : null,
    candidateBaseSha: typeof body?.candidateBaseSha==='string' ? body.candidateBaseSha.trim() : null,
  });
  if (!result.ok) {
    // Extract (not discriminant narrowing): this repo's tsconfig runs
    // with strictNullChecks off, under which `!result.ok` does not
    // narrow the union for property access.
    const failure = result as Extract<DirectInvictaJobResult, { ok: false }>;
    if (failure.code) {
      return NextResponse.json(
        {
          error: failure.error,
          code: failure.code,
          workspaceStatus: failure.workspaceStatus,
          connectUrl: failure.connectUrl,
          upgradeUrl: failure.upgradeUrl,
          purse: failure.purse,
          activeSessions: failure.activeSessions,
          sessionLimit: failure.sessionLimit,
          waiting: failure.waiting ?? false,
          runId: failure.runId ?? null,
          missingConnections: failure.missingConnections ?? null,
        },
        { status: failure.status },
      );
    }
    if (failure.upgradeUrl) {
      return NextResponse.json(
        { error: failure.error, upgradeUrl: failure.upgradeUrl },
        { status: failure.status },
      );
    }
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
  return NextResponse.json(
    {
      runId: result.runId,
      kind: result.kind,
      tier: result.tier ?? null,
      model: result.model,
      intensity: result.intensity,
      environment: result.environment,
      plan: result.plan,
      creditCost: result.creditCost,
      creditReceiptId: result.creditReceiptId,
      creditBalance: result.creditBalance,
      target: result.target,
    },
    { status: 201 },
  );
}


