import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { verifyDemoClaim } from '@/lib/invicta/demo-jobs';
import { serveInvictaPreviewFile } from '@/lib/invicta/preview-serving';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/demo/jobs/[runId]/preview/[[...path]]
 *
 * The staged deliverable of a demo job, served through the SAME
 * hardened preview core the customer's own Studio uses
 * (serveInvictaPreviewFile: staged-state-only, bytes read from
 * the Invicta workspaces bucket, sandboxed CSP, no-store). The
 * demo adds only the claim-token door: the first hit carries
 * `?claim=` and plants an httpOnly cookie scoped to this job's
 * preview path, so the staged page's own relative assets load
 * under the same authorization. The core's entry-file redirect is
 * rewritten onto this demo path. Read-only by construction —
 * preview is what the demo shows; there is no export here.
 */
const COOKIE_NAME = 'invicta_demo_claim';

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name && rest.length > 0) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return rest.join('=');
      }
    }
  }
  return null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ runId: string; path?: string[] }> },
) {
  const { runId, path } = await params;
  const url = new URL(request.url);
  const queryToken = url.searchParams.get('claim');
  const cookieToken = readCookie(request, COOKIE_NAME);
  const claimToken = queryToken ?? cookieToken ?? '';

  const db = await requireAdminClient();
  const verified = await verifyDemoClaim(db, runId, claimToken);
  if (!verified) {
    return NextResponse.json({ error: 'Demo job not found.' }, { status: 404 });
  }

  const upstream = await serveInvictaPreviewFile({
    db,
    userId: verified.demoUserId,
    runId,
    path: path ?? [],
    viaBackup: false,
  });

  const headers = new Headers(upstream.headers);
  const demoPrefix = `/api/apps/invicta/demo/jobs/${runId}/preview`;
  const location = headers.get('location');
  const primaryPrefix = `/api/apps/invicta/jobs/${runId}/preview`;
  if (location && location.startsWith(primaryPrefix)) {
    headers.set('location', demoPrefix + location.slice(primaryPrefix.length));
  }
  if (queryToken) {
    headers.append(
      'set-cookie',
      `${COOKIE_NAME}=${encodeURIComponent(queryToken)}; Path=${demoPrefix}; HttpOnly; SameSite=Lax; Secure; Max-Age=3600`,
    );
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
