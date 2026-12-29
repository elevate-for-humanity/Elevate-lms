import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { serveInvictaPreviewFile } from '@/lib/invicta/preview-serving';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/jobs/[runId]/preview[/<file path>] — BACKUP.
 *
 * The customer-invisible backup for the Studio preview (owner
 * order, Dec 28, 2026, 10:25 PM ET: "If the preview is out we need
 * to have a backup plan so the customer never sees that we have an
 * issue"). This is the same route shape as the primary preview on
 * the marketing service, running the identical serving core
 * (lib/invicta/preview-serving.ts) on THIS service — an independent
 * Cloud Run service with its own instances, so a marketing outage,
 * deploy train, or cold pool cannot take it down at the same time.
 * The session verifies identically (auth cookies are shared across
 * elevateforhumanity.org subdomains), ownership and staged-state
 * rules are the same, and the bytes served are the same delivered
 * files from the same bucket: no error page, no visible seam.
 * The Studio client probes the primary and swaps to this path
 * automatically when the primary does not answer healthily, and
 * swaps back when it recovers. Every serve here is logged on our
 * side only (run event invicta.preview.fallback_served).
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
    db, userId: user.id, runId, path, requestUrl: _request.url, viaBackup: true,
  });
}
