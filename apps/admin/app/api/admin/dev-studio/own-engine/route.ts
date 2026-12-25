/** Manual repairs enter the same signed queue as monitor-generated repairs. */
import { NextRequest, NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { hasPermission, normalizeRoles } from '@/lib/rbac/role-matrix';
import { getCapabilityRegistry } from '@/lib/devstudio/capability-registry';
import {
  OWN_ENGINE_MAX_ATTEMPTS,
  planOwnEngineLoop,
  type OwnEngineTaskInput,
} from '@/lib/devstudio/own-engine/agent-loop';
import { submitOwnedRepair } from '@/lib/devstudio/own-engine/paris-ledger';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

function canAccessDevTools(effectiveRoles: readonly string[]): boolean {
  return normalizeRoles([...effectiveRoles]).some((role) =>
    hasPermission(role, 'access_dev_tools'),
  );
}

export async function GET(request: NextRequest) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  return NextResponse.json({
    ok: true,
    engine: {
      id: 'own-engine',
      brain: 'elevate-admin-runtime (Qwen2.5-7B-Instruct Q4_K_M, owned CPU worker)',
      router: 'Signed PARIS repair queue',
      gate: 'Active admin policy and workflow ownership',
    },
    capabilities: getCapabilityRegistry(),
  });
}

function parseBody(body: unknown): { input?: OwnEngineTaskInput; repairId?: string; error?: string } {
  if (!body || typeof body !== 'object') return { error: 'OWN_ENGINE_BODY_REQUIRED' };
  const record = body as Record<string, unknown>;
  const goal = typeof record.goal === 'string' ? record.goal.trim() : '';
  const branch = typeof record.branch === 'string' ? record.branch.trim() : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const repairId = typeof record.repairId === 'string' ? record.repairId.trim() : '';
  if (!goal) return { error: 'OWN_ENGINE_GOAL_REQUIRED' };
  if (!branch) return { error: 'OWN_ENGINE_INVALID_BRANCH' };
  if (!title) return { error: 'OWN_ENGINE_TITLE_REQUIRED' };
  const maxAttempts =
    typeof record.maxAttempts === 'number' && Number.isFinite(record.maxAttempts)
      ? Math.min(OWN_ENGINE_MAX_ATTEMPTS, Math.max(1, Math.floor(record.maxAttempts)))
      : 2;
  return {
    repairId: repairId || undefined,
    input: {
      goal,
      // Filled in by the POST handler once the ledger row exists.
      repairId: repairId || 'pending',
      actorId: 'pending',
      branch,
      title,
      body: typeof record.body === 'string' ? record.body : undefined,
      message: typeof record.message === 'string' ? record.message : undefined,
      base: typeof record.base === 'string' ? record.base : undefined,
      repoContext: typeof record.repoContext === 'string' ? record.repoContext : undefined,
      maxAttempts,
    },
  };
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  if (!canAccessDevTools(auth.effectiveRoles)) {
    return NextResponse.json({ error: 'Admin dev-tool access required' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const action = (body as { action?: unknown } | null)?.action;
  if (action !== 'plan' && action !== 'execute') {
    return NextResponse.json({ error: 'OWN_ENGINE_ACTION_REQUIRED' }, { status: 400 });
  }

  const { input, repairId, error } = parseBody(body);
  if (error || !input) {
    return NextResponse.json({ error: error ?? 'OWN_ENGINE_INVALID_INPUT' }, { status: 400 });
  }

  try {
    if (action === 'plan') {
      return NextResponse.json({ ok: true, action: 'plan', steps: planOwnEngineLoop(input) });
    }

    const receipt = await submitOwnedRepair({ actorId: auth.userId, goal: input.goal, repairId });
    return NextResponse.json({ ok: true, action, repairId: receipt.id, status: receipt.status }, { status: 202 });
  } catch (err) {
    if (err instanceof Error && err.message === 'OWN_ENGINE_APPROVAL_REQUIRED') {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return NextResponse.json({ error: 'OWN_ENGINE_QUEUE_UNAVAILABLE' }, { status: 503 });
  }
}
