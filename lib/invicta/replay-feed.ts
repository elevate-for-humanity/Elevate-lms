import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import { getInvictaLiveFeed } from './live-feed';
import { INVICTA_PLATFORM_BUCKET, platformFilePath } from './customer-platform-executor';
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
