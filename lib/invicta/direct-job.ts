import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_CREDIT_COSTS } from './credit-policy';
import { INVICTA_APP_SLUG } from './plans';
import { createMasterStudioRun } from '@/lib/studio/master-runtime';
import { getInvictaWorkspace } from './provisioning';
import { appendStudioRunEvent } from '@/lib/devstudio/studio-run';
import type { InvictaCreditOperation } from './credit-policy';
import type { InvictaAccess } from './access';
import {
  invictaCreditRate,
  isInvictaIntensity,
  isInvictaModelId,
  type InvictaIntensity,
  type InvictaModelId,
} from './model-catalog';
import {
  detectInvictaEnvironment,
  isInvictaEnvironmentId,
  type InvictaEnvironmentId,
} from './environments';
import {
  DEFAULT_INVICTA_PREFERENCES,
  getInvictaPreferences,
  resolveInvictaEnvironment,
  type InvictaPreferences,
} from './preferences';
import { checkInvictaSessionCapacity } from './sessions';
import { attachRunToSpace, getInvictaSpace } from './hub';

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
 *
 * Model / intensity / environment (Dec 24, 2026, merged at landing):
 * the caller's explicit selection wins, then the directing space's
 * saved defaults (lib/invicta/hub.ts space settings — the consumer the
 * hub build named for this branch), then the customer's saved
 * preferences, then the catalog defaults. The job debits the rate for
 * the resolved (model, intensity) combination — the default
 * combination reproduces the flat policy rates exactly — and the
 * selection + credits charged are recorded on the run params and its
 * 'invicta.job.submitted' ledger event. When the caller supplies the
 * customer's access (the jobs route does), the plan catalog's
 * parallel-session limit is enforced before any metering. A job
 * directed into one of the customer's spaces is attached to that space
 * once created.
 */

export type InvictaJobKind = 'studio' | 'browser';

export type DirectInvictaJobResult =
  | {
      ok: true;
      runId: string;
      kind: InvictaJobKind;
      creditCost: number;
      creditBalance: number | null;
      model: InvictaModelId;
      intensity: InvictaIntensity;
      environment: InvictaEnvironmentId;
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
      activeSessions?: number;
      sessionLimit?: number | null;
    };

const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;

function creditCostForKind(kind: InvictaJobKind): number | undefined {
  return kind === 'browser' ? CREDIT_COSTS.browser_job : CREDIT_COSTS.studio_job;
}

/**
 * Best-effort stack detection for a workspace whose environment is
 * 'auto': list the repository root through the customer's OWN GitHub
 * connection (the same vault-backed credential provisioning uses —
 * the token is used in memory for this one read and never stored or
 * logged) and classify the file names. Any failure returns null and
 * the job proceeds with the environment honestly recorded as 'auto'
 * (undetected) — detection never blocks a paid job.
 */
async function detectWorkspaceEnvironment(
  userId: string,
  repoFullName: string,
): Promise<InvictaEnvironmentId | null> {
  try {
    const { getConnectionCredentialForUser } = await import('@/lib/connections/service');
    const credential = await getConnectionCredentialForUser({ userId, provider: 'github' });
    const response = await fetch(`https://api.github.com/repos/${repoFullName}/contents/`, {
      headers: {
        Authorization: `Bearer ${credential.accessToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) return null;
    const entries = (await response.json()) as Array<{ name?: string }>;
    const names = entries
      .map((entry) => entry.name)
      .filter((name): name is string => typeof name === 'string');
    const detected = detectInvictaEnvironment(names);
    return detected === 'auto' ? null : detected;
  } catch {
    return null;
  }
}

export async function directInvictaJob(
  db: SupabaseClient<any>,
  userId: string,
  input: {
    goal: string;
    kind: InvictaJobKind;
    targetContext?: string;
    /** Explicit catalog selections (already validated by the caller). */
    model?: InvictaModelId | null;
    intensity?: InvictaIntensity | null;
    environment?: InvictaEnvironmentId | null;
    /** Direct the job into one of the customer's own spaces: the
     * space's saved defaults join the resolution order and the created
     * run is attached to the space. */
    spaceId?: string | null;
    /** The customer's access, when the caller has resolved it (the
     * jobs route): enables the parallel-session limit check. */
    access?: InvictaAccess | null;
  },
): Promise<DirectInvictaJobResult> {
  const { goal, kind } = input;
  const targetContext = input.targetContext ?? '';

  // Browser jobs meter on the browser_job operation. Until that rate is
  // present in the credit policy, refuse honestly instead of charging
  // the studio rate or running unmetered.
  const flatCreditCost = creditCostForKind(kind);
  if (typeof flatCreditCost !== 'number') {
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

  // Personalization (Dec 24, 2026): resolve the effective selection —
  // explicit request > directing space's defaults > saved preference >
  // catalog default. A preferences read failure must never block a job
  // the customer is entitled to run, so it falls back to the catalog
  // defaults.
  const preferences: InvictaPreferences =
    (await getInvictaPreferences(db, userId).catch(() => null)) ?? {
      ...DEFAULT_INVICTA_PREFERENCES,
    };

  // Space defaults (hub consumer wiring, landed with the models
  // branch): a space the customer does not own is a 404, matching the
  // spaces routes' idiom; a found space's catalog-valid defaults slot
  // between the explicit selection and the saved preferences.
  let spaceModel: InvictaModelId | null = null;
  let spaceIntensity: InvictaIntensity | null = null;
  let spaceEnvironment: InvictaEnvironmentId | null = null;
  const spaceId = input.spaceId?.trim() ? input.spaceId.trim() : null;
  if (spaceId) {
    const space = await getInvictaSpace(db, userId, spaceId).catch(() => null);
    if (!space) {
      return { ok: false, status: 404, error: 'That space could not be found.' };
    }
    if (isInvictaModelId(space.settings.default_model)) {
      spaceModel = space.settings.default_model as InvictaModelId;
    }
    if (isInvictaIntensity(space.settings.default_intensity)) {
      spaceIntensity = space.settings.default_intensity as InvictaIntensity;
    }
    if (isInvictaEnvironmentId(space.settings.environment)) {
      spaceEnvironment = space.settings.environment as InvictaEnvironmentId;
    }
  }

  const modelId: InvictaModelId = input.model ?? spaceModel ?? preferences.defaultModel;
  const intensity: InvictaIntensity =
    input.intensity ?? spaceIntensity ?? preferences.defaultIntensity;
  const declaredEnvironment = resolveInvictaEnvironment(preferences, {
    explicit: input.environment ?? spaceEnvironment,
    repoFullName: workspace.github_repo_full_name,
  });

  // Parallel-session limit (plan catalog): a new session is refused —
  // before any metering — when the customer's live sessions already
  // fill their plan's parallel_sessions. Enforced when the caller
  // resolved the customer's access (the jobs route); admins are
  // unlimited, mirroring the metering bypass.
  const access = input.access ?? null;
  if (access && access.allowed && !access.isAdmin) {
    const capacity = await checkInvictaSessionCapacity(db, userId, access).catch(() => null);
    if (capacity && !capacity.allowed) {
      return {
        ok: false,
        status: 429,
        error: `Your plan allows ${capacity.limit} job${capacity.limit === 1 ? '' : 's'} running at once, and ${capacity.active} ${capacity.active === 1 ? 'is' : 'are'} already running. Wait for one to finish or upgrade your plan for more parallel sessions. No credits were charged.`,
        code: 'PARALLEL_SESSION_LIMIT',
        activeSessions: capacity.active,
        sessionLimit: capacity.limit,
        upgradeUrl: `/store/apps/${INVICTA_APP_SLUG}`,
      };
    }
  }

  // 'auto' environment: detect the stack from the customer's repo at
  // job start (best-effort — see detectWorkspaceEnvironment). The run
  // records both what was declared and what was detected.
  let environment: InvictaEnvironmentId = declaredEnvironment;
  if (declaredEnvironment === 'auto' && workspace.github_repo_full_name) {
    const detected = await detectWorkspaceEnvironment(userId, workspace.github_repo_full_name);
    if (detected) environment = detected;
  }

  // Metering: the job debits the rate for its (model, intensity)
  // combination (lib/invicta/model-catalog.ts) through the same gate
  // inside createMasterStudioRun — the default combination (Elevate
  // Engine, standard) reproduces the flat policy rates exactly.
  // Browser jobs keep the browser_job operation.
  const creditCost = invictaCreditRate(modelId, intensity, kind);

  try {
    const { run, plan } = await createMasterStudioRun(db, {
      actorId: userId,
      goal,
      // Metering: browser jobs debit the browser_job operation through
      // the same gate inside createMasterStudioRun; studio jobs keep
      // the default studio_job operation.
      operation,
      creditCost,
      // Record WHAT the job is and WHERE the work runs on the run
      // itself, so the platform's run ledger (CRM record only) always
      // names the job kind and the customer's own repo / project as the
      // target — never Elevate storage. The model / intensity /
      // environment selection rides the same params as the run's
      // routing directive.
      params: {
        job_kind: kind,
        ai_model: modelId,
        ai_intensity: intensity,
        environment,
        ...(declaredEnvironment !== environment
          ? { environment_declared: declaredEnvironment }
          : {}),
        ...(spaceId ? { space_id: spaceId } : {}),
        target_repo: workspace.github_repo_full_name ?? '',
        target_repo_url: workspace.github_repo_url ?? '',
        target_supabase_ref: workspace.supabase_project_ref ?? '',
        target_supabase_project: workspace.supabase_project_name ?? '',
        ...(kind === 'browser' ? { target_site_context: targetContext } : {}),
      },
    });
    // The run ledger entry that makes the job kind (and its target)
    // readable back from the platform's own records — the jobs list and
    // detail views label browser jobs from this event, and read the
    // model / intensity / environment selection and the credits
    // charged from it too. Best-effort: the job itself is already
    // created and metered at this point.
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
        model: modelId,
        intensity,
        environment,
        ...(declaredEnvironment !== environment
          ? { environment_declared: declaredEnvironment }
          : {}),
        ...(spaceId ? { space_id: spaceId } : {}),
        target_repo: workspace.github_repo_full_name,
        target_supabase_ref: workspace.supabase_project_ref,
        ...(kind === 'browser' ? { target_site_context: targetContext } : {}),
      },
    ).catch(() => undefined);
    // A job directed into a space belongs to that space's run list.
    // Best-effort, like the ledger append: the job exists and is
    // metered either way, and its params already record the space.
    if (spaceId) {
      await attachRunToSpace(db, userId, spaceId, run.id).catch(() => undefined);
    }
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
      model: modelId,
      intensity,
      environment,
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
