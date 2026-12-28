import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getConnectionCredentialForUser } from '@/lib/connections/service';
import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import { parseInvictaDelivery, type InvictaDelivery } from '@/lib/invicta/delivery';
import { applySelectedHunks, parseUnifiedPatch, type DiffHunk } from '@/lib/invicta/diff';
import {
  HUNK_DECISION_EVENT,
  HUNKS_APPLIED_EVENT,
  hunkDecisionKey,
  latestHunkDecisions,
  latestHunksApplied,
  recordHunkDecision,
  recordHunksApplied,
  type HunksAppliedState,
} from '@/lib/invicta/hunk-review';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET / POST /api/apps/invicta/jobs/[runId]/diff
 *
 * Per-hunk review of a completed job's staged delivery (gap
 * build-out, Dec 27, 2026).
 *
 * The delivery record names the repository, the base commit and the
 * delivery commit — and deliberately nothing else: the platform
 * never persists customer source (the executor's contract). So the
 * diff is derived HERE, at view time, from the customer's own
 * repository with the customer's own GitHub credential (the same
 * credential path the executor stages with), via GitHub's compare
 * of the two named commits. The patch transits this owner's session
 * response only; the platform stores decisions and apply receipts,
 * never the customer's code.
 *
 * GET returns the current head's per-file hunks with the customer's
 * recorded decisions (append-only ledger, latest-wins per head —
 * lib/invicta/hunk-review.ts). POST {action:'decide'} records one
 * hunk's keep/reject. POST {action:'apply'} writes the kept-only
 * content as a NEW commit on the staged branch — base content plus
 * the kept hunks, applied strictly (lib/invicta/diff.ts fails closed
 * on any mismatch) — through the executor's own Git data discipline
 * (blob → tree → commit → ref, then readback verification), and
 * records the applied state on the run's ledger. The delivery commit
 * itself is never rewritten; the branch advances, and the ledger
 * says exactly how it got there.
 */

async function resolveCustomer() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    } as const;
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return {
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    } as const;
  }
  return { user: { id: user.id, email: user.email } } as const;
}

type Db = Awaited<ReturnType<typeof requireAdminClient>>;

async function loadOwnRun(db: Db, runId: string, userId: string) {
  const { data: run, error } = await db
    .from('studio_runs')
    .select('id, status, result')
    .eq('id', runId)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (error) return { error: 'load' as const, run: null };
  return {
    error: null,
    run: run as { id: string; status: string; result: unknown } | null,
  };
}

const shaPattern = /^[a-f0-9]{40}$/;
const gitBlobSha = (bytes: Buffer) =>
  createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');

interface RepoAccess {
  call: (path: string, method?: string, body?: unknown, allowNotFound?: boolean) => Promise<any>;
}

/** The customer's own GitHub credential + the executor's repository
 * authority checks (owner match, private, push permission). */
async function repoAccess(userId: string, delivery: InvictaDelivery): Promise<RepoAccess | null> {
  const credential = await getConnectionCredentialForUser({ userId, provider: 'github' }).catch(
    () => null,
  );
  if (
    !credential?.token ||
    !credential.externalAccountLogin ||
    credential.externalAccountLogin.toLowerCase() !== delivery.repo.split('/')[0]?.toLowerCase()
  ) {
    return null;
  }
  const call = async (path: string, method = 'GET', body?: unknown, allowNotFound = false) => {
    if ((path !== '' && !path.startsWith('/')) || path.includes('://')) {
      throw new Error('UNSAFE_PROVIDER_PATH');
    }
    const response = await fetch('https://api.github.com/repos/' + delivery.repo + path, {
      method,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: 'Bearer ' + credential.token,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 404 && allowNotFound) return null;
    if (!response.ok) throw new Error('PROVIDER_REQUEST_FAILED');
    return response.json();
  };
  const meta = await call('');
  if (
    typeof meta?.full_name !== 'string' ||
    meta.full_name.toLowerCase() !== delivery.repo.toLowerCase() ||
    meta.permissions?.push !== true ||
    meta.private !== true ||
    meta.archived === true ||
    meta.disabled === true
  ) {
    return null;
  }
  return { call };
}

function bytesFromGitBlob(payload: any): Buffer {
  if (
    payload?.encoding !== 'base64' ||
    typeof payload.content !== 'string' ||
    typeof payload.sha !== 'string' ||
    !shaPattern.test(payload.sha) ||
    payload.content.length > 150000
  ) {
    throw new Error('BLOB_UNVERIFIED');
  }
  const bytes = Buffer.from(payload.content.replace(/\s/g, ''), 'base64');
  if (
    bytes.length > 60000 ||
    bytes.includes(0) ||
    Buffer.from(bytes.toString('utf8'), 'utf8').compare(bytes) !== 0 ||
    gitBlobSha(bytes) !== payload.sha
  ) {
    throw new Error('BLOB_UNVERIFIED');
  }
  return bytes;
}

interface CompareFile {
  filename: string;
  status: string;
  sha: string;
  patch?: string;
}

async function loadCompare(repo: RepoAccess, baseSha: string, head: string): Promise<CompareFile[]> {
  const compare = await repo.call(`/compare/${baseSha}...${head}`);
  if (!Array.isArray(compare?.files)) throw new Error('COMPARE_UNVERIFIED');
  return compare.files as CompareFile[];
}

async function loadAppliedState(db: Db, runId: string): Promise<HunksAppliedState | null> {
  const { data: rows } = await db
    .from('studio_run_events')
    .select('payload, created_at')
    .eq('run_id', runId)
    .eq('event_type', HUNKS_APPLIED_EVENT)
    .order('created_at', { ascending: false })
    .limit(5);
  return latestHunksApplied(rows as Array<{ payload: unknown; created_at: unknown }> | null);
}

async function loadDecisions(db: Db, runId: string, head: string) {
  const { data: rows } = await db
    .from('studio_run_events')
    .select('payload, created_at')
    .eq('run_id', runId)
    .eq('event_type', HUNK_DECISION_EVENT)
    .order('created_at', { ascending: false })
    .limit(200);
  return latestHunkDecisions(rows as Array<{ payload: unknown; created_at: unknown }> | null, head);
}

function pathUrl(file: string) {
  return file.split('/').map(encodeURIComponent).join('/');
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { runId } = await params;
  const db = await requireAdminClient();

  const { error, run } = await loadOwnRun(db, runId, user.id);
  if (error) {
    return NextResponse.json({ error: 'This studio job could not be loaded.' }, { status: 500 });
  }
  if (!run) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  const delivery = parseInvictaDelivery(run.result);
  if (!delivery) {
    return NextResponse.json(
      { error: 'This job has no staged delivery to review.' },
      { status: 409 },
    );
  }

  const repo = await repoAccess(user.id, delivery).catch(() => null);
  if (!repo) {
    return NextResponse.json(
      {
        error:
          'Your GitHub connection is needed to read the changes from your repository. Reconnect it and try again.',
        code: 'WORKSPACE_CONNECTION_NEEDED',
      },
      { status: 409 },
    );
  }

  const applied = await loadAppliedState(db, run.id);
  const head = applied?.commit ?? delivery.commit;
  const decisions = await loadDecisions(db, run.id, head);

  let compareFiles: CompareFile[];
  try {
    compareFiles = await loadCompare(repo, delivery.baseSha, head);
  } catch {
    return NextResponse.json(
      { error: 'The changes could not be read from your repository.' },
      { status: 502 },
    );
  }
  const byPath = new Map(compareFiles.map((file) => [file.filename, file]));

  const files = delivery.files.map((file) => {
    const compareFile = byPath.get(file.path);
    const appliedFile = applied?.files.find((entry) => entry.path === file.path);
    const blobSha = appliedFile ? appliedFile.blobSha : compareFile?.sha ?? file.blobSha;
    if (!compareFile || typeof compareFile.patch !== 'string') {
      return { path: file.path, status: compareFile?.status ?? 'unknown', blobSha, hunks: null };
    }
    const hunks = parseUnifiedPatch(compareFile.patch).map((hunk) => ({
      index: hunk.index,
      header: hunk.header,
      lines: hunk.lines,
      decision: decisions.get(hunkDecisionKey(file.path, hunk.index))?.decision ?? null,
    }));
    return { path: file.path, status: compareFile.status, blobSha, hunks };
  });

  return NextResponse.json({
    delivery: {
      repo: delivery.repo,
      branch: delivery.branch,
      baseSha: delivery.baseSha,
      commit: delivery.commit,
      head,
      applied,
    },
    files,
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  const action = (payload as { action?: unknown })?.action;
  if (action !== 'decide' && action !== 'apply') {
    return NextResponse.json({ error: 'Action must be "decide" or "apply".' }, { status: 400 });
  }

  const { runId } = await params;
  const db = await requireAdminClient();

  const { error, run } = await loadOwnRun(db, runId, user.id);
  if (error) {
    return NextResponse.json({ error: 'This studio job could not be loaded.' }, { status: 500 });
  }
  if (!run) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  if (run.status !== 'completed') {
    return NextResponse.json(
      { error: 'Only a completed job can be reviewed.' },
      { status: 409 },
    );
  }
  const delivery = parseInvictaDelivery(run.result);
  if (!delivery) {
    return NextResponse.json(
      { error: 'This job has no staged delivery to review.' },
      { status: 409 },
    );
  }

  const repo = await repoAccess(user.id, delivery).catch(() => null);
  if (!repo) {
    return NextResponse.json(
      {
        error:
          'Your GitHub connection is needed to work with the changes in your repository. Reconnect it and try again.',
        code: 'WORKSPACE_CONNECTION_NEEDED',
      },
      { status: 409 },
    );
  }

  const applied = await loadAppliedState(db, run.id);
  const head = applied?.commit ?? delivery.commit;

  let compareFiles: CompareFile[];
  try {
    compareFiles = await loadCompare(repo, delivery.baseSha, head);
  } catch {
    return NextResponse.json(
      { error: 'The changes could not be read from your repository.' },
      { status: 502 },
    );
  }
  const byPath = new Map(compareFiles.map((file) => [file.filename, file]));

  if (action === 'decide') {
    const path = (payload as { path?: unknown })?.path;
    const hunkIndex = (payload as { hunkIndex?: unknown })?.hunkIndex;
    const decision = (payload as { decision?: unknown })?.decision;
    if (typeof path !== 'string' || !delivery.files.some((file) => file.path === path)) {
      return NextResponse.json({ error: 'Unknown file for this delivery.' }, { status: 400 });
    }
    if (!Number.isInteger(hunkIndex) || (hunkIndex as number) < 0) {
      return NextResponse.json({ error: 'Unknown change.' }, { status: 400 });
    }
    if (decision !== 'kept' && decision !== 'rejected') {
      return NextResponse.json({ error: 'Decision must be "kept" or "rejected".' }, { status: 400 });
    }
    const compareFile = byPath.get(path);
    if (!compareFile || typeof compareFile.patch !== 'string') {
      return NextResponse.json({ error: 'That change could not be read.' }, { status: 409 });
    }
    const hunks = parseUnifiedPatch(compareFile.patch);
    if (!hunks.some((hunk) => hunk.index === hunkIndex)) {
      return NextResponse.json({ error: 'Unknown change.' }, { status: 400 });
    }
    const outcome = await recordHunkDecision(db, {
      runId: run.id,
      userId: user.id,
      head,
      path,
      hunkIndex: hunkIndex as number,
      decision,
    });
    const decisions = await loadDecisions(db, run.id, head);
    return NextResponse.json({
      recorded: outcome.recorded,
      duplicate: outcome.duplicate,
      decision: decisions.get(hunkDecisionKey(path, hunkIndex as number))?.decision ?? decision,
    });
  }

  // ── apply ────────────────────────────────────────────────────────
  // The branch must still sit exactly at the head these decisions
  // judged — anything else means the branch moved under the review.
  const ref = await repo.call(`/git/ref/heads/${pathUrl(delivery.branch)}`, 'GET', undefined, true).catch(() => null);
  if (!ref || ref.object?.sha !== head) {
    return NextResponse.json(
      { error: 'The branch has moved since this delivery. Reload the changes and review again.' },
      { status: 409 },
    );
  }

  const decisions = await loadDecisions(db, run.id, head);
  const rejectedByPath = new Map<string, Set<number>>();
  for (const record of decisions.values()) {
    if (record.decision !== 'rejected') continue;
    const set = rejectedByPath.get(record.path) ?? new Set<number>();
    set.add(record.hunkIndex);
    rejectedByPath.set(record.path, set);
  }
  if (rejectedByPath.size === 0) {
    return NextResponse.json(
      { error: 'No rejected changes to apply. Reject a change first.' },
      { status: 409 },
    );
  }

  try {
    const headCommit = await repo.call(`/git/commits/${head}`);
    if (!shaPattern.test(headCommit?.tree?.sha ?? '')) throw new Error('HEAD_UNVERIFIED');

    const treeEntries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }> = [];
    const appliedFiles: Array<{ path: string; blobSha: string | null }> = [];
    let rejectedHunks = 0;

    for (const [path, rejected] of rejectedByPath) {
      const compareFile = byPath.get(path);
      if (!compareFile || typeof compareFile.patch !== 'string') throw new Error('PATCH_UNAVAILABLE');
      const hunks: DiffHunk[] = parseUnifiedPatch(compareFile.patch);
      for (const index of rejected) {
        if (!hunks.some((hunk) => hunk.index === index)) throw new Error('PATCH_CHANGED');
      }
      rejectedHunks += rejected.size;
      const kept = new Set(
        hunks.map((hunk) => hunk.index).filter((index) => !rejected.has(index)),
      );
      const baseBytes =
        compareFile.status === 'added'
          ? Buffer.alloc(0)
          : bytesFromGitBlob(await repo.call(`/contents/${pathUrl(path)}?ref=${delivery.baseSha}`));
      const newContent = applySelectedHunks(baseBytes.toString('utf8'), hunks, kept);
      if (compareFile.status === 'added' && newContent === '') {
        // Every change to a created file was rejected: the file
        // leaves the branch entirely.
        treeEntries.push({ path, mode: '100644', type: 'blob', sha: null });
        appliedFiles.push({ path, blobSha: null });
        continue;
      }
      const newBytes = Buffer.from(newContent, 'utf8');
      const created = await repo.call('/git/blobs', 'POST', {
        encoding: 'base64',
        content: newBytes.toString('base64'),
      });
      if (created?.sha !== gitBlobSha(newBytes)) throw new Error('BLOB_UNVERIFIED');
      treeEntries.push({ path, mode: '100644', type: 'blob', sha: created.sha as string });
      appliedFiles.push({ path, blobSha: created.sha as string });
    }

    const createdTree = await repo.call('/git/trees', 'POST', {
      base_tree: headCommit.tree.sha,
      tree: treeEntries,
    });
    if (!shaPattern.test(createdTree?.sha ?? '')) throw new Error('TREE_UNVERIFIED');
    const commit = await repo.call('/git/commits', 'POST', {
      message: `Invicta hunk review ${run.id}: applied ${rejectedHunks} rejected change${rejectedHunks === 1 ? '' : 's'}`,
      tree: createdTree.sha,
      parents: [head],
    });
    if (!shaPattern.test(commit?.sha ?? '')) throw new Error('COMMIT_UNVERIFIED');
    const newCommit = commit.sha as string;
    await repo.call(`/git/ref/heads/${pathUrl(delivery.branch)}`, 'PATCH', {
      sha: newCommit,
      force: false,
    });

    // Readback verification, the executor's standard: the ref sits
    // at the new commit and every written file re-reads as the blob
    // this apply created (a removed file re-reads as absent).
    const verifyRef = await repo.call(`/git/ref/heads/${pathUrl(delivery.branch)}`);
    if (verifyRef?.object?.sha !== newCommit) throw new Error('APPLY_UNVERIFIED');
    for (const file of appliedFiles) {
      const readback = await repo
        .call(`/contents/${pathUrl(file.path)}?ref=${newCommit}`, 'GET', undefined, true)
        .catch(() => null);
      if (file.blobSha === null) {
        if (readback !== null) throw new Error('APPLY_UNVERIFIED');
      } else if (!readback || readback.sha !== file.blobSha || readback.type !== 'file') {
        throw new Error('APPLY_UNVERIFIED');
      }
    }

    const state: Omit<HunksAppliedState, 'at'> = {
      commit: newCommit,
      parent: head,
      files: appliedFiles,
      rejectedHunks,
    };
    await recordHunksApplied(db, { runId: run.id, userId: user.id, state });
    return NextResponse.json({ applied: { ...state, at: new Date().toISOString() } });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : 'APPLY_FAILED';
    return NextResponse.json(
      {
        error:
          code === 'DIFF_APPLY_MISMATCH'
            ? 'A change no longer matches the file it was made against, so nothing was applied. Reload the changes and review again.'
            : 'The rejected changes could not be applied. Nothing was recorded; reload and try again.',
        code,
      },
      { status: code === 'DIFF_APPLY_MISMATCH' ? 422 : 500 },
    );
  }
}
