import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { serveInvictaPreviewFile } from '@/lib/invicta/preview-serving';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/jobs/[runId]/preview[/<file path>]
 *
 * Serves a completed platform-workspace job's built files back to the
 * customer who owns the job — this is what a run's preview_url points
 * at, and what "Open your page" opens. Until this route existed a
 * general/platform delivery had no in-product viewing path at all:
 * the Studio could list a job's files but pressing the result never
 * showed the page itself (Elizabeth, Dec 27, 2026: "when I press the
 * result it does this").
 *
 * Ownership is proven exactly like the run-detail route: the session
 * user must own the run, the run must be a platform job, and its lane
 * ledger must read 'staged' — another customer's run, an unstaged
 * run, and a missing run are the same 404. Files are served from the
 * private workspace bucket under a sandbox Content-Security-Policy
 * with no allow-same-origin, so a customer's page runs as an opaque
 * origin: it can render and script itself, and it can never reach
 * the platform origin's cookies, storage, or DOM.
 *
 * The serving itself lives in lib/invicta/preview-serving.ts, shared
 * with the backup route on the LMS service (Dec 28, 2026): when this
 * route is unhealthy the customer is served the same staged site
 * through that backup path automatically, and a preview outage can
 * never fail a job — job verification reads the deliverable from the
 * bucket, never through this route.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string; path?: string[] }> },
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

  const { runId, path } = await params;
  const db = await requireAdminClient();
  return serveInvictaPreviewFile({
    db, userId: user.id, runId, path, requestUrl: _request.url, viaBackup: false,
  });
}
