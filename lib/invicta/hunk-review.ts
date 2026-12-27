import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Per-hunk review for Invicta job deliveries (gap build-out,
 * Dec 27, 2026) — the hunk-level sibling of lib/invicta/play-review.ts,
 * on the same append-only discipline: decisions live on the run's own
 * event ledger (studio_run_events), the run row is never mutated,
 * writes are read-then-insert, and reads are latest-wins.
 *
 * A decision names the head commit it was made against: a decision is
 * a verdict on a specific patch, and when rejections are applied the
 * branch moves to a new commit whose patch is recomputed — decisions
 * recorded against the old head simply stop matching, and the apply
 * event (HUNKS_APPLIED_EVENT) records what was carried out.
 *
 * Applying is the route's work (lib/invicta/diff.ts + the customer's
 * own GitHub credential); this module is only the ledger: decisions,
 * and the applied-state record the diff view resolves its head from.
 */

export const HUNK_DECISION_EVENT = 'invicta.job.hunk_reviewed';
export const HUNKS_APPLIED_EVENT = 'invicta.job.hunks_applied';

export type HunkDecision = 'kept' | 'rejected';

export interface HunkDecisionRecord {
  path: string;
  hunkIndex: number;
  head: string;
  decision: HunkDecision;
  at: string;
}

export function hunkDecisionKey(path: string, hunkIndex: number): string {
  return `${path}#${hunkIndex}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseHunkDecision(payload: unknown, createdAt: unknown): HunkDecisionRecord | null {
  if (!isRecord(payload)) return null;
  const { path, hunkIndex, head, decision } = payload;
  if (typeof path !== 'string' || path.trim() === '') return null;
  if (!Number.isInteger(hunkIndex) || (hunkIndex as number) < 0) return null;
  if (typeof head !== 'string' || !/^[a-f0-9]{40}$/.test(head)) return null;
  if (decision !== 'kept' && decision !== 'rejected') return null;
  return {
    path,
    hunkIndex: hunkIndex as number,
    head,
    decision,
    at: typeof createdAt === 'string' ? createdAt : '',
  };
}

/**
 * Latest decision per (path, hunkIndex) for ONE head commit. Rows
 * must be ordered newest-first by the caller; decisions recorded
 * against any other head are ignored — they judged a different patch.
 */
export function latestHunkDecisions(
  rows: Array<{ payload: unknown; created_at: unknown }> | null | undefined,
  head: string,
): Map<string, HunkDecisionRecord> {
  const decisions = new Map<string, HunkDecisionRecord>();
  for (const row of rows ?? []) {
    const record = parseHunkDecision(row.payload, row.created_at);
    if (!record || record.head !== head) continue;
    const key = hunkDecisionKey(record.path, record.hunkIndex);
    if (!decisions.has(key)) decisions.set(key, record);
  }
  return decisions;
}

export async function recordHunkDecision(
  db: SupabaseClient<any>,
  input: {
    runId: string;
    userId: string;
    head: string;
    path: string;
    hunkIndex: number;
    decision: HunkDecision;
  },
): Promise<{ recorded: boolean; duplicate: boolean }> {
  const { data: existing, error: readError } = await db
    .from('studio_run_events')
    .select('payload, created_at')
    .eq('run_id', input.runId)
    .eq('event_type', HUNK_DECISION_EVENT)
    .order('created_at', { ascending: false })
    .limit(50);
  if (readError) throw readError;
  const latest = latestHunkDecisions(
    existing as Array<{ payload: unknown; created_at: unknown }>,
    input.head,
  );
  const current = latest.get(hunkDecisionKey(input.path, input.hunkIndex));
  if (current?.decision === input.decision) return { recorded: false, duplicate: true };
  const { error } = await db.from('studio_run_events').insert({
    run_id: input.runId,
    event_type: HUNK_DECISION_EVENT,
    level: 'info',
    message:
      input.decision === 'kept'
        ? `Customer kept change ${input.hunkIndex + 1} in ${input.path}.`
        : `Customer rejected change ${input.hunkIndex + 1} in ${input.path}.`,
    payload: {
      path: input.path,
      hunkIndex: input.hunkIndex,
      head: input.head,
      decision: input.decision,
      source: 'web-studio',
      user_id: input.userId,
    },
  });
  if (error) throw error;
  return { recorded: true, duplicate: false };
}

export interface HunksAppliedState {
  commit: string;
  parent: string;
  /** Per-file outcome of the apply: the new blob, or null when a
   * fully-rejected created file was removed from the branch. */
  files: Array<{ path: string; blobSha: string | null }>;
  rejectedHunks: number;
  at: string;
}

export function parseHunksApplied(payload: unknown, createdAt: unknown): HunksAppliedState | null {
  if (!isRecord(payload)) return null;
  const { commit, parent, files, rejectedHunks } = payload;
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) return null;
  if (typeof parent !== 'string' || !/^[a-f0-9]{40}$/.test(parent)) return null;
  if (!Array.isArray(files) || files.length === 0) return null;
  const parsedFiles: HunksAppliedState['files'] = [];
  for (const file of files) {
    if (!isRecord(file)) return null;
    if (typeof file.path !== 'string' || file.path.trim() === '') return null;
    if (file.blobSha !== null && (typeof file.blobSha !== 'string' || !/^[a-f0-9]{40}$/.test(file.blobSha))) {
      return null;
    }
    parsedFiles.push({ path: file.path, blobSha: file.blobSha as string | null });
  }
  if (!Number.isInteger(rejectedHunks) || (rejectedHunks as number) < 1) return null;
  return {
    commit,
    parent,
    files: parsedFiles,
    rejectedHunks: rejectedHunks as number,
    at: typeof createdAt === 'string' ? createdAt : '',
  };
}

/** Rows must be ordered newest-first by the caller. */
export function latestHunksApplied(
  rows: Array<{ payload: unknown; created_at: unknown }> | null | undefined,
): HunksAppliedState | null {
  for (const row of rows ?? []) {
    const applied = parseHunksApplied(row.payload, row.created_at);
    if (applied) return applied;
  }
  return null;
}

export async function recordHunksApplied(
  db: SupabaseClient<any>,
  input: { runId: string; userId: string; state: Omit<HunksAppliedState, 'at'> },
): Promise<void> {
  const { state } = input;
  const { error } = await db.from('studio_run_events').insert({
    run_id: input.runId,
    event_type: HUNKS_APPLIED_EVENT,
    level: 'info',
    message: `Customer applied ${state.rejectedHunks} rejected change${state.rejectedHunks === 1 ? '' : 's'} — new commit ${state.commit.slice(0, 10)} on the staged branch.`,
    payload: {
      commit: state.commit,
      parent: state.parent,
      files: state.files,
      rejectedHunks: state.rejectedHunks,
      source: 'web-studio',
      user_id: input.userId,
    },
  });
  if (error) throw error;
}
