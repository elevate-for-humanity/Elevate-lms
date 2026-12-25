import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  attachRunToGoal,
  attachRunToSpace,
  listInvictaIdeas,
  recordIdeaAction,
} from '@/lib/invicta/hub';
import { directInvictaJob } from '@/lib/invicta/direct-job';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type AuthedUser = { id: string; email?: string };

/**
 * Shared session resolution for the Invicta customer API, mirroring the
 * jobs route idiom: a provider outage is a 503 (retryable), a missing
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

/**
 * POST /api/apps/invicta/ideas/act  { ideaKey }
 *
 * One-tap execution of an idea's job action: the idea is re-derived
 * server-side from the customer's current idea list (the client never
 * supplies the job goal or kind), then dispatched through
 * directInvictaJob with the same success / error shapes as POST /jobs.
 * The action is recorded against the started run, and the run is
 * attached to the idea's space / goal when the idea names one.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  const ideaKey = typeof payload?.ideaKey === 'string' ? payload.ideaKey.trim() : '';
  if (!ideaKey) {
    return NextResponse.json({ error: 'An idea key is required.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const ideas = await listInvictaIdeas(db, user.id);
  const idea = ideas.find((candidate) => candidate.key === ideaKey);
  if (!idea) {
    return NextResponse.json({ error: 'Idea not found.' }, { status: 404 });
  }
  if (idea.action.type !== 'job') {
    return NextResponse.json({ error: 'This idea is not a job action.' }, { status: 400 });
  }
  const action = idea.action;

  const result = await directInvictaJob(db, user.id, { goal: action.goal, kind: action.kind, spaceId: action.spaceId, goalId: action.goalId, requestId: request.headers.get('Idempotency-Key') });
  if (!result.ok) {
    // Extract (not discriminant narrowing): this repo's tsconfig runs
    // with strictNullChecks off, under which `!result.ok` does not
    // narrow the union for property access. The error shape mirrors
    // the jobs route exactly.
    const failure = result as Extract<DirectInvictaJobResult, { ok: false }>;
    if (failure.code) {
      return NextResponse.json(
        {
          error: failure.error,
          code: failure.code,
          workspaceStatus: failure.workspaceStatus,
          connectUrl: failure.connectUrl,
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

  await recordIdeaAction(db, user.id, ideaKey, 'acted', result.runId);

  // The job is already running at this point; attaching it to the
  // idea's space / goal is bookkeeping and never fails the request.
  if (action.spaceId) {
    await attachRunToSpace(db, user.id, action.spaceId, result.runId).catch(() => undefined);
  }
  if (action.goalId) {
    await attachRunToGoal(db, user.id, action.goalId, result.runId).catch(() => undefined);
  }

  return NextResponse.json(
    {
      runId: result.runId,
      kind: result.kind,
      creditCost: result.creditCost,
      creditBalance: result.creditBalance,
      plan: result.plan,
      target: result.target,
    },
    { status: 201 },
  );
}
