import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { attachRunToSpace, detachRunFromSpace, getInvictaSpace } from '@/lib/invicta/hub';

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
 * POST /api/apps/invicta/spaces/[spaceId]/runs  { runId }
 *
 * Attaches one of the signed-in customer's own jobs to one of their own
 * spaces. An unowned space and an unowned run are both 404s, with the
 * message naming which side was not found.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { spaceId } = await params;
  const payload = await request.json().catch(() => ({}));
  const runId = typeof payload?.runId === 'string' ? payload.runId.trim() : '';
  if (!runId) {
    return NextResponse.json({ error: 'A job run id is required.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const result = await attachRunToSpace(db, user.id, spaceId, runId);
  if (!result.attached) {
    // Extract (not discriminant narrowing): this repo's tsconfig runs
    // with strictNullChecks off, under which `!result.attached` does
    // not narrow the union for property access.
    const failure = result as Extract<
      Awaited<ReturnType<typeof attachRunToSpace>>,
      { attached: false }
    >;
    return NextResponse.json(
      { error: failure.reason === 'run_not_found' ? 'Job not found.' : 'Space not found.' },
      { status: 404 },
    );
  }
  return NextResponse.json({ attached: true });
}

/**
 * DELETE /api/apps/invicta/spaces/[spaceId]/runs  { runId }
 *
 * Detaches a job from one of the signed-in customer's own spaces.
 * Detaching is idempotent: a run that is not attached is already in the
 * desired state.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { spaceId } = await params;
  const payload = await request.json().catch(() => ({}));
  const runId = typeof payload?.runId === 'string' ? payload.runId.trim() : '';
  if (!runId) {
    return NextResponse.json({ error: 'A job run id is required.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const space = await getInvictaSpace(db, user.id, spaceId);
  if (!space) {
    return NextResponse.json({ error: 'Space not found.' }, { status: 404 });
  }

  await detachRunFromSpace(db, user.id, spaceId, runId);
  return NextResponse.json({ detached: true });
}
