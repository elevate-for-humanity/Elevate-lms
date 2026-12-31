import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import { getInvictaLiveFeed } from './live-feed';
import { INVICTA_PLATFORM_BUCKET, platformFilePath } from './customer-platform-executor';
import { readVerifiedGeneralBlobBytes } from './preview-serving';
import { friendlyFileLabel, type ReplayFeedData, type ReplayFeedFile } from './replay';

/**
 * Studio REPLAY feed (Dec 28, 2026) — the data behind the two-pane
 * demonstration view (InvictaReplayView). Everything is the job's
 * real record:
 *
 *  - steps and run state come from the live feed (owner + customer
 *    scope applied there);
 *  - for the platform-workspace lane, the file list comes from the
 *    lane's own ledger (invicta_platform_jobs: the durable
 *    checkpoint's planned files, or the staged result's files) and
 *    each file's CONTENT is read from the job's own folder in the
 *    private workspace bucket — the same bytes the preview route
 *    serves. The checkpoint deliberately stores digests only; this
 *    feed is the one owner-scoped place that joins them back to the
 *    content for the customer's own eyes.
 *  - for the general lane, the file list comes from the lane's own
 *    ledger (invicta_general_job_files: one row per planned file,
 *    written when the plan is recorded) and each text file's
 *    CONTENT is read back from the customer's own repository
 *    through the same verified blob read the preview route serves
 *    (readVerifiedGeneralBlobBytes: the recorded git blob SHA and
 *    content digest must both match). The general executor never
 *    persists source — its step outputs carry blob identities,
 *    never content — so until this branch existed a general job's
 *    replay derived its files from step work evidence that never
 *    carries content, and the demonstration's right pane stood at
 *    "Nothing to show yet" until the finished page swapped in at
 *    the end (the Dec 30, 2026 proof-job replay).
 *  - for the connected-workspace lane, files come from the steps'
 *    recorded work evidence, exactly like the live view.
 *
 * Ownership: the run is proven the caller's by getInvictaLiveFeed
 * (null → null here → 404 at the route), the lane ledger read is
 * scoped by run AND owner, and bucket paths are built from the
 * caller's own id — another customer's job yields nothing.
 */

const MAX_FILE_CONTENT_CHARS = 24_000;

type DbRow = Record<string, any>;

function capContent(text: string): { content: string; truncated: boolean } {
  if (text.length <= MAX_FILE_CONTENT_CHARS) return { content: text, truncated: false };
  return { content: text.slice(0, MAX_FILE_CONTENT_CHARS), truncated: true };
}

export async function getInvictaReplayFeed(
  db: SupabaseClient,
  userId: string,
  runId: string,
): Promise<ReplayFeedData | null> {
  const live = await getInvictaLiveFeed(db, userId, runId);
  if (!live) return null;

  // The run is already proven the caller's; read its failure reason
  // and execution kind under the same customer scope.
  const { data: runRow } = await db
    .from('studio_runs')
    .select('failure, context')
    .eq('id', runId)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  const failure = typeof runRow?.failure === 'string' && runRow.failure ? runRow.failure : null;
  const executionKind =
    runRow?.context && typeof runRow.context === 'object'
      ? (runRow.context as DbRow).invicta_execution_kind
      : null;

  const base: ReplayFeedData = {
    run: {
      id: live.run.id,
      goal: live.run.goal,
      status: live.run.status,
      previewUrl: live.run.preview_url,
      createdAt: live.run.created_at,
      completedAt: live.run.completed_at,
    },
    kind: live.kind,
    lane: null,
    staged: false,
    previewFile: null,
    failure,
    terminal: live.terminal,
    steps: live.steps.map((s) => ({ id: s.id, ordinal: s.ordinal, name: s.name, status: s.status })),
    files: [],
  };

  if (executionKind === 'general_job') {
    return generalReplayFeed(db, userId, base);
  }

  if (executionKind !== 'platform_job') {
    // Connected-workspace lane: files ride the steps' work evidence.
    const byPath = new Map<string, ReplayFeedFile>();
    for (const step of live.steps) {
      for (const file of step.work?.files ?? []) {
        byPath.set(file.path, {
          path: file.path,
          label: friendlyFileLabel(file.path),
          content: file.content,
          contentTruncated: file.contentTruncated,
          state: step.status === 'verified' ? 'verified' : 'written',
        });
      }
    }
    return {
      ...base,
      lane: live.kind === 'studio' ? 'workspace' : null,
      staged: live.run.status === 'completed',
      files: [...byPath.values()],
    };
  }

  base.lane = 'platform';
  const { data: job } = await db
    .from('invicta_platform_jobs')
    .select('state, checkpoint, result')
    .eq('run_id', runId)
    .eq('owner_id', userId)
    .maybeSingle();
  if (!job) return base;

  const staged = job.state === 'staged';
  const result = (job.result ?? null) as DbRow | null;
  const checkpoint = (job.checkpoint ?? null) as DbRow | null;
  const plannedFiles: Array<{ path: string }> = staged && Array.isArray(result?.files)
    ? result.files
    : Array.isArray(checkpoint?.files)
      ? checkpoint.files
      : [];
  base.staged = staged;
  base.previewFile = staged && typeof result?.previewFile === 'string' ? result.previewFile : null;

  const files: ReplayFeedFile[] = [];
  for (const planned of plannedFiles) {
    if (typeof planned?.path !== 'string' || !planned.path) continue;
    let content: string | null = null;
    let truncated = false;
    const { data: blob } = await db.storage
      .from(INVICTA_PLATFORM_BUCKET)
      .download(platformFilePath(userId, runId, planned.path));
    if (blob) {
      const capped = capContent(await blob.text());
      content = capped.content;
      truncated = capped.truncated;
    }
    files.push({
      path: planned.path,
      label: friendlyFileLabel(planned.path),
      content,
      contentTruncated: truncated,
      state: staged ? 'verified' : content !== null ? 'written' : 'planned',
    });
  }
  base.files = files;
  return base;
}

/** Text extensions the general lane delivers as source (the
 * executor's own scope, minus the picture types provisioning
 * delivers as binary files). Only these are read back as content
 * for the demonstration; a picture file's stage carries its state
 * truthfully and no text — its bytes are not words, and the
 * assembling pane inlines text parts only. */
const GENERAL_TEXT_FILE = /\.(?:ts|tsx|js|jsx|css|scss|html?|md|json|txt)$/i;

/**
 * The general lane's replay feed: the lane ledger's file rows, in
 * plan order, with each text file's real content read back from
 * the customer's repository through the preview route's verified
 * blob read. A file whose read fails (credential gone, provider
 * error, identity mismatch) degrades to content null — 'planned'
 * before staging, so the presenter waits on it truthfully, and
 * the finished-page frame still takes over at the result stage
 * for a staged job — never invented content, never a failed feed.
 */
async function generalReplayFeed(
  db: SupabaseClient,
  userId: string,
  base: ReplayFeedData,
): Promise<ReplayFeedData> {
  base.lane = 'workspace';
  const { data: job } = await db
    .from('invicta_general_jobs')
    .select('state, result, scope')
    .eq('run_id', base.run.id)
    .eq('owner_id', userId)
    .maybeSingle();
  if (!job) return base;

  const staged = job.state === 'staged';
  const result = (job.result ?? null) as DbRow | null;
  const scope = (job.scope ?? null) as DbRow | null;
  const repo =
    typeof result?.repo === 'string' && result.repo
      ? result.repo
      : typeof scope?.repo === 'string' && scope.repo
        ? scope.repo
        : null;
  base.staged = staged;

  const { data: fileRows } = await db
    .from('invicta_general_job_files')
    .select('path, new_blob_sha, content_digest')
    .eq('run_id', base.run.id)
    .eq('owner_id', userId)
    .order('ordinal', { ascending: true });

  const files: ReplayFeedFile[] = [];
  for (const row of fileRows ?? []) {
    const path = typeof row?.path === 'string' ? row.path : null;
    if (!path) continue;
    const isText = GENERAL_TEXT_FILE.test(path);
    let content: string | null = null;
    let truncated = false;
    if (
      isText &&
      repo &&
      typeof row.new_blob_sha === 'string' &&
      typeof row.content_digest === 'string'
    ) {
      const bytes = await readVerifiedGeneralBlobBytes({
        userId,
        repo,
        blobSha: row.new_blob_sha,
        contentDigest: row.content_digest,
      }).catch(() => null);
      if (bytes) {
        const capped = capContent(bytes.toString('utf8'));
        content = capped.content;
        truncated = capped.truncated;
      }
    }
    files.push({
      path,
      label: friendlyFileLabel(path),
      content,
      contentTruncated: truncated,
      // The executor writes and readback-verifies every planned
      // file's blob BEFORE the plan is recorded, so a file row's
      // existence means the file was written; staging settles it
      // verified. A text file whose content could not be read
      // back here reads 'planned' until staging — the presenter
      // waits on it instead of showing a part it cannot show.
      state: staged ? 'verified' : !isText || content !== null ? 'written' : 'planned',
    });
  }
  base.files = files;
  // The entry page, by the same rule the preview route lands on:
  // index.html when the job delivered one, else its first page.
  const entry =
    files.find((f) => f.path.toLowerCase() === 'index.html') ??
    files.find((f) => /\.html?$/i.test(f.path));
  base.previewFile = entry?.path ?? null;
  return base;
}
