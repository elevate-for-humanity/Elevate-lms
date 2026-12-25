import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaSpace, listInvictaLibrary } from '@/lib/invicta/hub';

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
 * GET /api/apps/invicta/library?q=&spaceId=
 *
 * The signed-in customer's library items, optionally full-text filtered
 * by q and/or scoped to one of their own spaces. A spaceId that is not
 * one of the customer's spaces is a 404, never an empty list.
 */
export async function GET(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const q = request.nextUrl.searchParams.get('q') ?? undefined;
  const spaceId = request.nextUrl.searchParams.get('spaceId') ?? undefined;

  if (spaceId) {
    const space = await getInvictaSpace(db, user.id, spaceId);
    if (!space) {
      return NextResponse.json({ error: 'Space not found.' }, { status: 404 });
    }
  }

  const items = await listInvictaLibrary(db, user.id, { q, spaceId });
  return NextResponse.json({ items });
}
