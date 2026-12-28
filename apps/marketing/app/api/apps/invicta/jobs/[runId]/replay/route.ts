import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaReplayFeed } from '@/lib/invicta/replay-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/jobs/[runId]/replay
 *
 * The REPLAY view feed for one of the signed-in customer's own jobs:
 * the goal, the steps, and — for the platform-workspace lane — each
 * built file's real content, read from the job's own folder in the
 * private workspace bucket, so the two-pane demonstration can show
 * the coding on the left and the page assembling on the right. The
 * studio app polls this while a job runs, the same polling pattern
 * the app already uses for its jobs list and live view.
 *
 * The run lookup is scoped by the session user's id inside
 * getInvictaReplayFeed, so another customer's run is a 404 here,
 * indistinguishable from a missing one.
 */
export async function GET(
  _request: Request,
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
  const db = await requireAdminClient();
  try {
    const feed = await getInvictaReplayFeed(db, user.id, runId);
    if (!feed) {
      return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
    }
    return NextResponse.json(feed);
  } catch {
    return NextResponse.json({ error: 'The replay view could not be loaded.' }, { status: 500 });
  }
}
