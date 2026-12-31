import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { claimDemoJob, demoClaimAccessAllowed, demoClaimFailed } from '@/lib/invicta/demo-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/apps/invicta/demo/claim { claimToken }
 *
 * Conversion continues the same work: once the visitor has an
 * account with Invicta access (the free trial counts), the
 * finished demo job is re-homed into THEIR account — run row,
 * lane ledger, and the built files move; the job's steps, events,
 * and artifacts (all keyed by run id) carry over untouched, so
 * they open the Studio on the same job they watched being built
 * and keep going with it. Before access exists the claim refuses
 * and the Studio's normal flow (start the trial) runs first —
 * the goal text itself already rode in as trial_job, so the
 * visitor's words are never lost either way.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'Your session is still being confirmed. Please try again in a moment.' },
      { status: 503 },
    );
  }
  const user = verifiedSession.user;
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in to move your demo job into your account.' },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { claimToken?: unknown }
    | null;
  const claimToken = typeof body?.claimToken === 'string' ? body.claimToken : '';

  const db = await requireAdminClient();
  const allowed = await demoClaimAccessAllowed(db, user.id);
  if (!allowed) {
    return NextResponse.json(
      {
        error: 'Start your free trial first — then your demo job moves into your account and you keep building on it.',
        code: 'ACCESS_REQUIRED',
      },
      { status: 403 },
    );
  }

  const result = await claimDemoJob(db, { userId: user.id, claimToken });
  if (demoClaimFailed(result)) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status },
    );
  }
  return NextResponse.json({
    runId: result.runId,
    goal: result.goal,
    alreadyClaimed: result.alreadyClaimed,
  });
}
