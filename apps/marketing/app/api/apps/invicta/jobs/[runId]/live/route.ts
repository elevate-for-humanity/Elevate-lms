import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaLiveFeed } from '@/lib/invicta/live-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/jobs/[runId]/live?after=<eventId>
 *
 * The live view feed for one of the signed-in customer's own jobs:
 * run status, steps with the work each step recorded (files, output,
 * verdict), the run's event ledger after the `after` cursor, and —
 * for browser jobs — the browser agent's narrated turns. The studio
 * app polls this while a job runs, the same polling pattern the app
 * already uses for its jobs list.
 *
 * The run lookup is scoped by the session user's id inside
 * getInvictaLiveFeed, so another customer's run is a 404 here,
 * indistinguishable from a missing one.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const { runId } = await params;
  const afterRaw = Number(request.nextUrl.searchParams.get('after') ?? 0);
  const afterEventId = Number.isFinite(afterRaw) && afterRaw > 0 ? Math.floor(afterRaw) : 0;

  const db = await requireAdminClient();
  try {
    const feed = await getInvictaLiveFeed(db, user.id, runId, afterEventId);
    if (!feed) {
      return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
    }
    return NextResponse.json(feed);
  } catch {
    return NextResponse.json({ error: 'The live view could not be loaded.' }, { status: 500 });
  }
}
