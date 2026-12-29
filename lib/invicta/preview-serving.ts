import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@/lib/supabase';
import {
  INVICTA_PLATFORM_BUCKET,
  contentTypeForPath,
  platformFilePath,
  type PlatformResult,
} from '@/lib/invicta/customer-platform-executor';

/**
 * The platform-job preview's serving core (Dec 28, 2026 — the
 * preview backup path). One implementation serves a staged job's
 * built files from the private workspace bucket; two routes wrap
 * it: the primary on the marketing service (where the Studio
 * lives) and the backup on the LMS service — an independent Cloud
 * Run service, so a marketing outage, deploy train, or cold pool
 * can never take the customer's page down with it. Both routes
 * verify the same session (auth cookies are shared across
 * elevateforhumanity.org subdomains) and the same ownership and
 * staged-state rules, and both serve the same delivered bytes
 * under the same sandbox policy: the customer sees the same page
 * either way, with no error page and no visible seam. When the
 * backup serves, it records the engagement on OUR side only (a
 * run event + a server log line) — the customer is never told
 * anything was wrong.
 *
 * Job verification never flows through here: publish reads the
 * deliverable back from the bucket directly, so a preview outage
 * cannot fail or interrupt a job whose staged delivery is
 * verified (the decoupling the owner ordered Dec 28, 2026).
 */
export async function serveInvictaPreviewFile(args: {
  db: SupabaseClient;
  userId: string;
  runId: string;
  path?: string[];
  viaBackup: boolean;
}): Promise<NextResponse> {
  const { db, userId, runId, viaBackup } = args;

  const { data: run } = await db
    .from('studio_runs')
    .select('id, user_id, goal, status, context')
    .eq('id', runId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!run || (run.context as Record<string, unknown> | null)?.invicta_execution_kind !== 'platform_job') {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  const { data: job } = await db
    .from('invicta_platform_jobs')
    .select('state, result')
    .eq('run_id', runId)
    .eq('owner_id', userId)
    .maybeSingle();
  const result = job?.state === 'staged' ? (job.result as PlatformResult | null) : null;
  if (!result || !Array.isArray(result.files) || result.files.length === 0) {
    return NextResponse.json({ error: 'This job has no built page to open yet.' }, { status: 404 });
  }

  const requested = (args.path ?? []).map((segment) => decodeURIComponent(segment)).join('/');
  if (!requested) {
    // Land on the job's entry file, at its real path, so the page's
    // own relative assets resolve inside this same route. The
    // Location is RELATIVE — deliberately, and this is a root fix,
    // not a style choice: every app runs behind the proxy hop under
    // a server bound to 0.0.0.0:3000, so an absolute URL built from
    // the request URL carries the internal bind origin
    // (https://0.0.0.0:3000) and strands the customer's browser on
    // an unreachable address — the Dec 28, 2026 customer-path walk
    // watched "Open your page" open exactly that address and fail
    // with ERR_CONNECTION_REFUSED. A relative Location is resolved
    // by the browser against the public origin it actually used, so
    // it is correct on every host this route serves from — and it
    // keeps the customer on THIS host: the backup keeps the
    // customer on the backup path for the page's assets too.
    const entryPath = result.previewFile.split('/').map(encodeURIComponent).join('/');
    return new NextResponse(null, {
      status: 307,
      headers: { Location: `/api/apps/invicta/jobs/${runId}/preview/${entryPath}` },
    });
  }
  if (!result.files.some((file) => file.path === requested)) {
    return NextResponse.json({ error: 'That file is not part of this job.' }, { status: 404 });
  }

  const { data, error } = await db.storage
    .from(INVICTA_PLATFORM_BUCKET)
    .download(platformFilePath(userId, runId, requested));
  if (error || !data) {
    return NextResponse.json({ error: 'The built file could not be read back.' }, { status: 404 });
  }
  const bytes = Buffer.from(await data.arrayBuffer());

  if (viaBackup) {
    // Our-side-only engagement record: the fallback served, the
    // primary is presumed unhealthy. Best-effort like every run
    // event — recording never fails the customer's page.
    console.info(`invicta preview fallback served run=${runId} file=${requested}`);
    await db.from('studio_run_events').insert({
      run_id: runId,
      event_type: 'invicta.preview.fallback_served',
      level: 'warning',
      message: 'Preview served through the backup path while the primary preview route was unhealthy',
      payload: { file: requested, via: 'lms_backup' },
    }).then(() => undefined, () => undefined);
  }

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
