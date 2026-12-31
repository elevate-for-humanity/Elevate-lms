import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@/lib/supabase';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import {
  INVICTA_PLATFORM_BUCKET,
  contentTypeForPath,
  platformFilePath,
  type PlatformResult,
} from '@/lib/invicta/customer-platform-executor';
import type { GeneralResult } from '@/lib/invicta/customer-general-executor';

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
  const executionKind = (run?.context as Record<string, unknown> | null)?.invicta_execution_kind;
  if (!run || (executionKind !== 'platform_job' && executionKind !== 'general_job')) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  if (executionKind === 'general_job') {
    return serveGeneralPreviewFile({ db, userId, runId, path: args.path, viaBackup });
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

const digestHex = (v: Buffer) => createHash('sha256').update(v).digest('hex');
const gitBlobSha = (v: Buffer) => createHash('sha1').update('blob ' + v.length + '\0').update(v).digest('hex');

/**
 * Read one general-lane file's bytes back from the customer's
 * repository and verify them against the identities recorded for
 * the job — the git blob SHA and the content digest on the file's
 * ledger row. This is the ONE verified read every general-lane
 * surface shares: the preview routes serve through it (below),
 * and the replay feed joins the same recorded identities back to
 * content through it, so the demonstration can show the page
 * assembling from exactly the bytes the job delivered. Returns
 * null on any failure — no credential, provider error, or an
 * identity mismatch: the serving route answers its 404, and the
 * replay feed degrades that one file to unread, never inventing
 * content and never failing the whole feed over one file.
 */
export async function readVerifiedGeneralBlobBytes(args: {
  userId: string;
  repo: string;
  blobSha: string;
  contentDigest: string;
}): Promise<Buffer<ArrayBuffer> | null> {
  const credential = await getConnectionCredentialForUser({ userId: args.userId, provider: 'github' });
  if (!credential?.token) return null;
  let bytes: Buffer<ArrayBuffer>;
  try {
    const response = await fetch(
      `https://api.github.com/repos/${args.repo}/git/blobs/${args.blobSha}`,
      {
        headers: {
          Authorization: `Bearer ${credential.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Elevate-Invicta',
        },
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as { content?: string; encoding?: string; sha?: string };
    if (payload.encoding !== 'base64' || typeof payload.content !== 'string') return null;
    bytes = Buffer.from(payload.content, 'base64');
  } catch {
    return null;
  }
  // Serve only bytes that are exactly the verified delivery: the
  // git blob identity and the content digest recorded on the
  // staged file row must both match what came back.
  if (gitBlobSha(bytes) !== args.blobSha || digestHex(bytes) !== args.contentDigest) return null;
  return bytes;
}

/**
 * The general-lane preview (Dec 30, 2026 — the §5 proof job's
 * visible-proof defect). General jobs deliver into the customer's
 * own GitHub repository, not the platform bucket, so until this
 * branch existed a staged general job had NO served preview at
 * all: the transition function never set preview_url, this core
 * 404'd any non-platform run, and the Studio's "Your finished
 * page" pane stood empty after a job the ledger called complete.
 * This branch serves the same delivered bytes the publish path
 * verified, read back from the customer's repository through the
 * owner's own GitHub credential: the job's result names the
 * files, the staged file rows name each file's blob and content
 * digest, and every byte served is re-verified against BOTH —
 * the preview can never show anything the job did not deliver.
 * Same routes, same ownership and staged-state rules, same
 * sandbox headers as the platform branch.
 */
async function serveGeneralPreviewFile(args: {
  db: SupabaseClient;
  userId: string;
  runId: string;
  path?: string[];
  viaBackup: boolean;
}): Promise<NextResponse> {
  const { db, userId, runId, viaBackup } = args;
  const { data: job } = await db
    .from('invicta_general_jobs')
    .select('state, result')
    .eq('run_id', runId)
    .eq('owner_id', userId)
    .maybeSingle();
  const result = job?.state === 'staged' ? (job.result as GeneralResult | null) : null;
  if (!result || !Array.isArray(result.files) || result.files.length === 0 || typeof result.repo !== 'string') {
    return NextResponse.json({ error: 'This job has no built page to open yet.' }, { status: 404 });
  }
  const { data: fileRows } = await db
    .from('invicta_general_job_files')
    .select('path, new_blob_sha, content_digest')
    .eq('run_id', runId)
    .eq('owner_id', userId)
    .eq('state', 'staged');
  const stagedRows = new Map((fileRows ?? []).map((row) => [row.path as string, row]));

  const requested = (args.path ?? []).map((segment) => decodeURIComponent(segment)).join('/');
  if (!requested) {
    // Same relative-Location landing as the platform branch (see
    // its comment): index.html when the job delivered one, else
    // the first delivered HTML page.
    const entry = result.files.find((file) => file.path === 'index.html')
      ?? result.files.find((file) => /\.html?$/i.test(file.path));
    if (!entry) return NextResponse.json({ error: 'This job has no built page to open yet.' }, { status: 404 });
    const entryPath = entry.path.split('/').map(encodeURIComponent).join('/');
    return new NextResponse(null, {
      status: 307,
      headers: { Location: `/api/apps/invicta/jobs/${runId}/preview/${entryPath}` },
    });
  }
  const row = stagedRows.get(requested);
  if (!row || !result.files.some((file) => file.path === requested)) {
    return NextResponse.json({ error: 'That file is not part of this job.' }, { status: 404 });
  }

  const bytes = await readVerifiedGeneralBlobBytes({
    userId,
    repo: result.repo,
    blobSha: row.new_blob_sha,
    contentDigest: row.content_digest,
  });
  if (!bytes) {
    return NextResponse.json({ error: 'The built file could not be read back.' }, { status: 404 });
  }

  if (viaBackup) {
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
