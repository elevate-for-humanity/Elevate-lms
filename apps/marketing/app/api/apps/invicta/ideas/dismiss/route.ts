import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { listInvictaIdeas, recordIdeaAction } from '@/lib/invicta/hub';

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
 * POST /api/apps/invicta/ideas/dismiss  { ideaKey }
 *
 * Records the signed-in customer's dismissal of one of their current
 * ideas, so it stops being offered. The idea must exist in the
 * customer's current idea list — unknown keys are a 404.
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

  await recordIdeaAction(db, user.id, ideaKey, 'dismissed');
  return NextResponse.json({ dismissed: true });
}
