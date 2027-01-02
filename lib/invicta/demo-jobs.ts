import 'server-only';

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { directInvictaJob, type DirectInvictaJobResult } from './direct-job';
import { getInvictaAccess } from './access';
import { getInvictaCreditBalance, grantInvictaCredits } from './credits';
import {
  INVICTA_PLATFORM_BUCKET,
  contentTypeForPath,
  platformFilePath,
} from './customer-platform-executor';

/**
 * The public Invicta demo lane (owner correction, Dec 31, 2026):
 * a goal typed into the homepage demo is SUBMITTED to the real
 * engine and worked as a real job — "fix it where if they type it
 * it sends it… it actually does the job."
 *
 * How a job can exist before an account: the engine admits jobs
 * only under an entitled account (POST /api/apps/invicta/jobs is
 * session-scoped and directInvictaJob checks entitlement), so demo
 * jobs are admitted through the canonical path under ONE platform
 * fixture account — qa-demo-invicta@elevateforhumanity.org, a
 * `qa-` address that lib/invicta/test-accounts.ts classifies as a
 * test account, so it never blends into the customer count. The
 * fixture holds trial-shaped standing (status 'trial', plan
 * 'starter', a long fixture window), so a demo job gets exactly
 * the trial's compute treatment — CPU tier, no picture creation —
 * and debits the flat studio_job rate from the fixture's own
 * ledgered purse, which this module tops up from the same grant
 * path when it runs low (see ensureDemoPurse). The fixture has no
 * connected workspace, so every demo job runs in the platform lane
 * (Invicta-provided workspace, verified by readback) — the same
 * lane any trial customer's first job takes.
 *
 * The visitor's hold on their job is a claim token: 32 random
 * bytes, returned once at submission, stored only as a SHA-256
 * hash on the run's own context (context.invicta_demo). The feed
 * and preview routes authorize by that token; the claim route
 * re-homes the finished job — run row, lane ledger, and the built
 * files themselves — into the visitor's own account when they
 * start the trial, so conversion continues THE SAME work.
 *
 * Bounds (product rules, set by the owner): one demo job per
 * visitor claim token; at most one active demo job and three demo
 * jobs a day per network address; a global hourly ceiling; the
 * fixture purse is the platform's cost line and is topped up in
 * bounded, ledgered grants. A demo job is never exported and never
 * published — the preview is what the demo shows.
 */

export const INVICTA_DEMO_EMAIL = 'qa-demo-invicta@elevateforhumanity.org';
export const DEMO_GOAL_MAX_LENGTH = 1000;

const DEMO_RUNS_PER_IP_PER_DAY = 3;
const DEMO_RUNS_GLOBAL_PER_HOUR = 20;
const DEMO_PURSE_FLOOR = 20;
const DEMO_PURSE_TOPUP = 500;

type DemoContext = {
  claim_hash?: string;
  ip_hash?: string;
  v?: number;
  submitted_at?: string;
  claimed_by?: string;
  claimed_at?: string;
};

type RunRow = {
  id: string;
  user_id: string;
  goal: string;
  status: string;
  context: Record<string, unknown> | null;
};

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hashDemoClaimToken(token: string): string {
  return sha256Hex(`invicta-demo-claim:${token}`);
}

export function hashDemoIp(ip: string): string {
  return sha256Hex(`invicta-demo-ip:${ip}`);
}

function newClaimToken(): string {
  return randomBytes(32).toString('base64url');
}

function demoContextOf(run: RunRow): DemoContext {
  const raw = (run.context as Record<string, unknown> | null)?.invicta_demo;
  return (raw && typeof raw === 'object' ? raw : {}) as DemoContext;
}

/* ------------------------------------------------------------------ */
/* The fixture account                                                  */
/* ------------------------------------------------------------------ */

let demoUserIdPromise: Promise<string | null> | null = null;

/**
 * Resolve the demo fixture's user id by its email through the Auth
 * admin API (the admin client is the service role; the fixture's
 * address is the stable key, never a hard-coded uuid in source).
 * Cached per process; a miss is NOT cached, so provisioning the
 * fixture later heals the lane without a redeploy.
 */
export function resolveInvictaDemoUserId(db: SupabaseClient<any>): Promise<string | null> {
  if (!demoUserIdPromise) {
    demoUserIdPromise = (async () => {
      try {
        for (let page = 1; page <= 10; page++) {
          const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
          if (error || !data) break;
          const found = data.users.find(
            (u: User) => (u.email ?? '').toLowerCase() === INVICTA_DEMO_EMAIL,
          );
          if (found) return found.id;
          if (data.users.length < 1000) break;
        }
      } catch {
        // fall through: unresolved
      }
      demoUserIdPromise = null;
      return null;
    })();
  }
  return demoUserIdPromise;
}

/**
 * The fixture purse, self-healing (the platform's regime: a
 * component that runs dry refills itself and the refill is on the
 * record). Grants go through grant_app_credits — the same
 * ledger-writing RPC every Invicta grant uses — labeled as what
 * they are, one bounded grant per day at most.
 */
async function ensureDemoPurse(db: SupabaseClient<any>, demoUserId: string): Promise<void> {
  const balance = await getInvictaCreditBalance(db, demoUserId).catch(() => 0);
  if (balance >= DEMO_PURSE_FLOOR) return;
  const day = new Date().toISOString().slice(0, 10);
  await grantInvictaCredits(db, {
    userId: demoUserId,
    credits: DEMO_PURSE_TOPUP,
    operation: 'demo_fixture_topup',
    source: 'adjustment',
    idempotencyKey: `invicta-demo-topup-${day}`,
    metadata: { fixture: 'invicta_demo', purpose: 'public demo job purse top-up' },
  }).catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Bounds                                                               */
/* ------------------------------------------------------------------ */

async function countDemoRuns(
  db: SupabaseClient<any>,
  demoUserId: string,
  filters: { ipHash?: string; sinceIso?: string; activeOnly?: boolean },
): Promise<number> {
  let query = db
    .from('studio_runs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', demoUserId)
    .not('context->invicta_demo', 'is', null);
  if (filters.ipHash) query = query.eq('context->invicta_demo->>ip_hash', filters.ipHash);
  if (filters.sinceIso) query = query.gte('created_at', filters.sinceIso);
  if (filters.activeOnly) {
    query = query.not('status', 'in', '(completed,failed,canceled)');
  }
  const { count, error } = await query;
  if (error) return 0;
  return count ?? 0;
}

async function findDemoRunByClaimHash(
  db: SupabaseClient<any>,
  demoUserId: string,
  claimHash: string,
): Promise<RunRow | null> {
  const { data } = await db
    .from('studio_runs')
    .select('id, user_id, goal, status, context')
    .eq('user_id', demoUserId)
    .eq('context->invicta_demo->>claim_hash', claimHash)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as RunRow | null) ?? null;
}

/**
 * Verify a (runId, claim token) pair: the run must belong to the
 * demo fixture and carry this token's hash. Returns the run row.
 */
export async function verifyDemoClaim(
  db: SupabaseClient<any>,
  runId: string,
  claimToken: string,
): Promise<{ demoUserId: string; run: RunRow } | null> {
  if (!runId || !claimToken) return null;
  const demoUserId = await resolveInvictaDemoUserId(db);
  if (!demoUserId) return null;
  const { data } = await db
    .from('studio_runs')
    .select('id, user_id, goal, status, context')
    .eq('id', runId)
    .eq('user_id', demoUserId)
    .maybeSingle();
  if (!data) return null;
  const run = data as RunRow;
  if (demoContextOf(run).claim_hash !== hashDemoClaimToken(claimToken)) return null;
  return { demoUserId, run };
}

/* ------------------------------------------------------------------ */
/* Submission                                                           */
/* ------------------------------------------------------------------ */

export type DemoSubmitResult =
  | { ok: true; runId: string; claimToken: string; goal: string; resumed: boolean }
  | { ok: false; status: number; code: string; error: string };

// The repo typechecks with strictNullChecks off, under which boolean
// literal discriminants do not narrow — consumers must not rely on
// `if (!result.ok)` to reach the failure fields. These guards are the
// narrowing idiom for the demo result unions (same reason
// submitDemoJob extracts DirectInvictaJobResult failures explicitly).
export function demoSubmitFailed(
  result: DemoSubmitResult,
): result is Extract<DemoSubmitResult, { ok: false }> {
  return !result.ok;
}

export async function submitDemoJob(
  db: SupabaseClient<any>,
  input: { goal: string; ipHash: string; claimToken?: string | null },
): Promise<DemoSubmitResult> {
  const goal = input.goal.replace(/\s+/g, ' ').trim().slice(0, DEMO_GOAL_MAX_LENGTH);
  if (!goal) {
    return { ok: false, status: 400, code: 'GOAL_REQUIRED', error: 'Describe the job you want Invicta to run.' };
  }
  const demoUserId = await resolveInvictaDemoUserId(db);
  if (!demoUserId) {
    return {
      ok: false, status: 503, code: 'DEMO_UNAVAILABLE',
      error: 'The demo is unavailable right now. Your goal is still in the box above — start the free trial and it runs as your first job there.',
    };
  }

  // One demo job per visitor: a returning claim token gets its own
  // job back — running, or settled with its result — never a second
  // admission under the same token.
  const presentedToken = (input.claimToken ?? '').trim();
  if (presentedToken) {
    const existing = await findDemoRunByClaimHash(db, demoUserId, hashDemoClaimToken(presentedToken));
    if (existing) {
      return { ok: true, runId: existing.id, claimToken: presentedToken, goal: existing.goal, resumed: true };
    }
  }

  const now = Date.now();
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const [activeForIp, dailyForIp, globalLastHour] = await Promise.all([
    countDemoRuns(db, demoUserId, { ipHash: input.ipHash, activeOnly: true }),
    countDemoRuns(db, demoUserId, { ipHash: input.ipHash, sinceIso: dayAgo }),
    countDemoRuns(db, demoUserId, { sinceIso: hourAgo }),
  ]);
  if (activeForIp >= 1 || dailyForIp >= DEMO_RUNS_PER_IP_PER_DAY) {
    return {
      ok: false, status: 429, code: 'DEMO_LIMIT',
      error: 'You have used your free demo job. Start the free trial and this goal runs as your first job there — your words stay in the box, nothing is lost.',
    };
  }
  if (globalLastHour >= DEMO_RUNS_GLOBAL_PER_HOUR) {
    return {
      ok: false, status: 429, code: 'DEMO_BUSY',
      error: 'The demo crew is at capacity this hour. Your goal is still in the box — start the free trial and it runs right away as your first job.',
    };
  }

  await ensureDemoPurse(db, demoUserId);

  const claimToken = presentedToken || newClaimToken();
  const result: DirectInvictaJobResult = await directInvictaJob(db, demoUserId, {
    goal,
    kind: 'studio',
    requestId: randomUUID(),
  });
  if (!result.ok) {
    const failure = result as Extract<DirectInvictaJobResult, { ok: false }>;
    if (failure.code === 'PARALLEL_SESSION_LIMIT') {
      return {
        ok: false, status: 429, code: 'DEMO_CREW_BUSY',
        error: 'The demo crew is building another visitor’s job right now — the demo builds one job at a time. Your goal stays in the box: try again in a few minutes, or start the free trial and it runs right away as your first job.',
      };
    }
    if (failure.code === 'WORKSPACE_CONNECTION_NEEDED') {
      // The one goal shape the engine parks instead of running:
      // a workspace-inspection request, which needs the visitor's
      // OWN connected accounts — meaningless under the demo
      // fixture. It is never charged while it waits; the demo
      // says so plainly and points at the trial, where the
      // visitor's own workspace makes it a real job.
      return {
        ok: false, status: 400, code: 'DEMO_GOAL_NEEDS_WORKSPACE',
        error: 'That goal inspects your own connected workspace — the demo builds new pages and apps in Invicta’s workspace instead. Start the free trial, connect your accounts there, and this exact goal runs against your real project.',
      };
    }
    if (failure.code === 'INSUFFICIENT_CREDITS' || failure.code === 'ACCESS_DENIED') {
      return {
        ok: false, status: 503, code: 'DEMO_UNAVAILABLE',
        error: 'The demo is unavailable right now. Your goal is still in the box above — start the free trial and it runs as your first job there.',
      };
    }
    return { ok: false, status: failure.status || 503, code: failure.code ?? 'DEMO_FAILED', error: failure.error };
  }

  // Stamp the claim binding onto the run's own context — the one
  // record every demo surface authorizes against.
  const { data: runRow } = await db
    .from('studio_runs')
    .select('context')
    .eq('id', result.runId)
    .maybeSingle();
  const context = {
    ...((runRow?.context as Record<string, unknown> | null) ?? {}),
    invicta_demo: {
      v: 1,
      claim_hash: hashDemoClaimToken(claimToken),
      ip_hash: input.ipHash,
      submitted_at: new Date().toISOString(),
    } satisfies DemoContext,
  };
  await db.from('studio_runs').update({ context }).eq('id', result.runId);
  await db.from('studio_run_events').insert({
    run_id: result.runId,
    event_type: 'invicta.demo.submitted',
    level: 'info',
    message: 'Public demo job submitted from the Invicta homepage — a real job in the Invicta-provided workspace.',
    payload: { demo: true, lane: 'platform_job' },
  });

  return { ok: true, runId: result.runId, claimToken, goal, resumed: false };
}

/* ------------------------------------------------------------------ */
/* Claim — conversion continues the same work                           */
/* ------------------------------------------------------------------ */

export type DemoClaimResult =
  | { ok: true; runId: string; goal: string; alreadyClaimed: boolean }
  | { ok: false; status: number; code: string; error: string };

export function demoClaimFailed(
  result: DemoClaimResult,
): result is Extract<DemoClaimResult, { ok: false }> {
  return !result.ok;
}

async function listBucketFiles(
  db: SupabaseClient<any>,
  prefix: string,
): Promise<string[]> {
  const bucket = db.storage.from(INVICTA_PLATFORM_BUCKET);
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const { data, error } = await bucket.list(dir, { limit: 1000 });
    if (error) throw new Error('DEMO_CLAIM_LIST_FAILED');
    for (const entry of data ?? []) {
      const full = dir ? `${dir}/${entry.name}` : entry.name;
      if ((entry as { id?: string | null }).id) found.push(full);
      else await walk(full);
    }
  };
  await walk(prefix);
  return found;
}

/**
 * Re-home a finished demo job into the claiming customer's own
 * account: the built files are copied to the customer's own
 * workspace prefix, the lane ledger and the run row change owner,
 * and the run's history (steps, events, artifacts — all keyed by
 * run id) carries over untouched. It is the same job, continuable
 * in the customer's Studio — never a restart.
 */
export async function claimDemoJob(
  db: SupabaseClient<any>,
  input: { userId: string; claimToken: string },
): Promise<DemoClaimResult> {
  const token = (input.claimToken ?? '').trim();
  if (!token) return { ok: false, status: 400, code: 'CLAIM_REQUIRED', error: 'That demo claim is missing.' };
  const demoUserId = await resolveInvictaDemoUserId(db);
  if (!demoUserId) return { ok: false, status: 503, code: 'DEMO_UNAVAILABLE', error: 'The demo is unavailable right now.' };
  if (input.userId === demoUserId) {
    return { ok: false, status: 400, code: 'CLAIM_INVALID', error: 'That demo job cannot be claimed by the demo account.' };
  }

  const run = await findDemoRunByClaimHash(db, demoUserId, hashDemoClaimToken(token));
  if (!run) {
    // A claim token whose job was already claimed by THIS user
    // resolves under their own id — an idempotent re-entry, not
    // an error (a refreshed Studio page must land on the job).
    const { data: own } = await db
      .from('studio_runs')
      .select('id, user_id, goal, status, context')
      .eq('user_id', input.userId)
      .eq('context->invicta_demo->>claim_hash', hashDemoClaimToken(token))
      .limit(1)
      .maybeSingle();
    if (own) return { ok: true, runId: (own as RunRow).id, goal: (own as RunRow).goal, alreadyClaimed: true };
    return { ok: false, status: 404, code: 'CLAIM_NOT_FOUND', error: 'That demo job could not be found.' };
  }

  const marker = demoContextOf(run);
  if (marker.claimed_by) {
    return { ok: false, status: 409, code: 'ALREADY_CLAIMED', error: 'That demo job was already claimed into an account.' };
  }

  const { data: jobRow } = await db
    .from('invicta_platform_jobs')
    .select('state, scope')
    .eq('run_id', run.id)
    .eq('owner_id', demoUserId)
    .maybeSingle();
  if (!jobRow) {
    return { ok: false, status: 404, code: 'CLAIM_NOT_FOUND', error: 'That demo job could not be found.' };
  }
  if (jobRow.state !== 'staged') {
    if (jobRow.state === 'failed' || jobRow.state === 'refunded') {
      return {
        ok: false, status: 409, code: 'DEMO_JOB_FAILED',
        error: 'That demo job did not finish — its goal still carries into your trial as your first job, so nothing is lost.',
      };
    }
    return {
      ok: false, status: 409, code: 'DEMO_JOB_NOT_READY',
      error: 'Your demo job is still building. When it finishes, come back to the Studio and it moves into your account.',
    };
  }

  // 1) Copy the built files to the customer's own workspace prefix.
  const bucket = db.storage.from(INVICTA_PLATFORM_BUCKET);
  const demoPrefix = `${demoUserId}/${run.id}`;
  const files = await listBucketFiles(db, demoPrefix);
  const copied: string[] = [];
  for (const full of files) {
    const relative = full.slice(demoPrefix.length + 1);
    const { data: blob, error: downloadError } = await bucket.download(full);
    if (downloadError || !blob) {
      return { ok: false, status: 503, code: 'CLAIM_COPY_FAILED', error: 'Your demo job could not be moved just now. It is still saved — try the claim again.' };
    }
    const bytes = Buffer.from(await blob.arrayBuffer());
    const { error: uploadError } = await bucket.upload(
      platformFilePath(input.userId, run.id, relative),
      bytes,
      { contentType: contentTypeForPath(relative), upsert: true },
    );
    if (uploadError) {
      return { ok: false, status: 503, code: 'CLAIM_COPY_FAILED', error: 'Your demo job could not be moved just now. It is still saved — try the claim again.' };
    }
    copied.push(full);
  }

  // 2) Change the owner on the lane ledger and the run row; the
  // run's context keeps its demo marker (now with the claim
  // recorded) and its scope names the new owner.
  const scope = {
    ...((jobRow.scope as Record<string, unknown> | null) ?? {}),
    user_id: input.userId,
    claimed_from_demo: true,
  };
  const { error: jobUpdateError } = await db
    .from('invicta_platform_jobs')
    .update({ owner_id: input.userId, scope })
    .eq('run_id', run.id)
    .eq('owner_id', demoUserId);
  if (jobUpdateError) {
    return { ok: false, status: 503, code: 'CLAIM_FAILED', error: 'Your demo job could not be moved just now. It is still saved — try the claim again.' };
  }
  const runContext = { ...((run.context as Record<string, unknown> | null) ?? {}) };
  const runScope = runContext.invicta_scope as Record<string, unknown> | undefined;
  if (runScope && typeof runScope === 'object') {
    runContext.invicta_scope = { ...runScope, user_id: input.userId };
  }
  runContext.invicta_demo = {
    ...marker,
    claimed_by: input.userId,
    claimed_at: new Date().toISOString(),
  };
  const { error: runUpdateError } = await db
    .from('studio_runs')
    .update({ user_id: input.userId, context: runContext })
    .eq('id', run.id)
    .eq('user_id', demoUserId);
  if (runUpdateError) {
    return { ok: false, status: 503, code: 'CLAIM_FAILED', error: 'Your demo job could not be moved just now. It is still saved — try the claim again.' };
  }

  // 3) The originals leave the demo prefix only after the copies
  // and both owner updates are in.
  if (copied.length > 0) {
    await bucket.remove(copied).catch(() => undefined);
  }

  await db.from('studio_run_events').insert({
    run_id: run.id,
    event_type: 'invicta.demo.claimed',
    level: 'info',
    message: 'Demo job claimed into the customer’s own account — the same job, its built files, and its full history carry over. Nothing restarted.',
    payload: { demo: true, claimed_by: input.userId },
  });

  return { ok: true, runId: run.id, goal: run.goal, alreadyClaimed: false };
}

/** Access check the claim route shares with the jobs door. */
export async function demoClaimAccessAllowed(
  db: SupabaseClient<any>,
  userId: string,
): Promise<boolean> {
  const access = await getInvictaAccess(userId, db).catch(() => null);
  return Boolean(access?.allowed);
}
