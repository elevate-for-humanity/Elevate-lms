import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  INVICTA_PLATFORM_BUCKET,
  contentTypeForPath,
  platformFilePath,
  type PlatformResult,
} from '@/lib/invicta/customer-platform-executor';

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

  const { data: run } = await db
    .from('studio_runs')
    .select('id, user_id, goal, status, context')
    .eq('id', runId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!run || (run.context as Record<string, unknown> | null)?.invicta_execution_kind !== 'platform_job') {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  const { data: job } = await db
    .from('invicta_platform_jobs')
    .select('state, result')
    .eq('run_id', runId)
    .eq('owner_id', user.id)
    .maybeSingle();
  const result = job?.state === 'staged' ? (job.result as PlatformResult | null) : null;
  if (!result || !Array.isArray(result.files) || result.files.length === 0) {
    return NextResponse.json({ error: 'This job has no built page to open yet.' }, { status: 404 });
  }

  const requested = (path ?? []).map((segment) => decodeURIComponent(segment)).join('/');
  if (!requested) {
    // Land on the job's entry file, at its real path, so the page's
    // own relative assets resolve inside this same route.
    return NextResponse.redirect(
      new URL(`/api/apps/invicta/jobs/${runId}/preview/${result.previewFile}`, _request.url),
    );
  }
  if (!result.files.some((file) => file.path === requested)) {
    return NextResponse.json({ error: 'That file is not part of this job.' }, { status: 404 });
  }

  const { data, error } = await db.storage
    .from(INVICTA_PLATFORM_BUCKET)
    .download(platformFilePath(user.id, runId, requested));
  if (error || !data) {
    return NextResponse.json({ error: 'The built file could not be read back.' }, { status: 404 });
  }
  const bytes = Buffer.from(await data.arrayBuffer());
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentTypeForPath(requested),
      'Content-Security-Policy': 'sandbox allow-scripts allow-modals allow-forms',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
