/**
 * lib/ai/paris/feed-health.ts
 *
 * PARIS tick watchdog (owner cure, Dec 23, 2026 — "make sure that
 * execution runs always run").
 *
 * The failure this closes: the PARIS monitor tick last stamped
 * paris_autopilot_policy.last_tick_at on Dec 22, 2026 at 07:55 UTC and
 * then stopped completing — while 244 repairs waited and zero
 * execution runs existed — and NOTHING noticed for over a day, because
 * the only readers of last_tick_at were the tick writer itself and a
 * passive admin page. Silence was indistinguishable from health.
 *
 * This module is the self-guarding loop, mirroring the LIZZY
 * feed-health pattern (lib/ai/lizzy/feed-health.ts):
 *
 *   - Every agent-queue drain records a watchdog heartbeat on PARIS's
 *     ai_agents record (metadata.paris_feed): when the watchdog last
 *     ran, the policy's last completed tick, how much repair work is
 *     waiting, and when an execution last ran. The drain runs on the
 *     restored 5-minute cron sweep plus insert triggers — independent
 *     of any chat read or human trigger. (The Dev Studio ledger remedy
 *     remains a backup net, never the engine.)
 *   - The pure evaluator turns those facts into a staleness verdict:
 *     the tick is stale when last_tick_at is missing or older than
 *     PARIS_TICK_STALE_AFTER_MS (30 min = 3 missed ticks of the
 *     paris-code-repair.yml 10-minute schedule) — unconditionally,
 *     even with nothing waiting, because execution must always run;
 *     and repairs waiting with no recent execution run is its own
 *     defect (ticks stamping while claims never land is the exact
 *     disease the pilot filter caused).
 *   - A stale verdict SELF-CORRECTS AND REPORTS: it re-fires the
 *     monitor workflow (dispatchWorkflow('paris-code-repair.yml'),
 *     bounded by a 10-minute refire guard so a dead workflow is not
 *     hammered), flips PARIS's agent status to 'error', and raises
 *     one idempotent admin notification per day. A failed refire is
 *     recorded on the heartbeat and does NOT mark the guard, so the
 *     next drain retries.
 *
 * Invariant: there is no state of the system in which repairs wait
 * AND execution is idle AND nothing is firing — any such state
 * self-corrects and reports.
 */

import { logger } from '@/lib/logger';

export const PARIS_TICK_STALE_AFTER_MS = 30 * 60 * 1000;
export const PARIS_REFIRE_GUARD_MS = 10 * 60 * 1000;

/** Repairs not yet in a terminal state — mirrors PARIS_WAITING_STATUSES
 * in lib/devstudio/paris-ledger-status.ts ('failed' and 'verified' are
 * terminal and never count as waiting). */
export const PARIS_FEED_WAITING_STATUSES = [
  'queued',
  'dispatched',
  'patching',
  'validating',
  'deploying',
  'verifying',
  'blocked',
] as const;

export interface ParisFeedFacts {
  now: Date;
  lastTickAt: string | null;
  waitingCount: number;
  lastExecutionAt: string | null;
}

export interface ParisFeedHealth {
  stale: boolean;
  reasons: string[];
  lastTickAt: string | null;
  waitingCount: number;
  lastExecutionAt: string | null;
  checkedAt: string;
}

export function evaluateParisFeedHealth(facts: ParisFeedFacts): ParisFeedHealth {
  const nowMs = facts.now.getTime();
  const reasons: string[] = [];
  const age = (iso: string | null): number | null => {
    if (!iso) return null;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : nowMs - parsed;
  };

  const tickAge = age(facts.lastTickAt);
  if (tickAge === null || tickAge > PARIS_TICK_STALE_AFTER_MS) {
    reasons.push('PARIS_TICK_STALE');
  }
  if (facts.waitingCount > 0) {
    const executionAge = age(facts.lastExecutionAt);
    if (executionAge === null || executionAge > PARIS_TICK_STALE_AFTER_MS) {
      reasons.push('PARIS_WAITING_WITHOUT_EXECUTION');
    }
  }

  return {
    stale: reasons.length > 0,
    reasons,
    lastTickAt: facts.lastTickAt,
    waitingCount: facts.waitingCount,
    lastExecutionAt: facts.lastExecutionAt,
    checkedAt: facts.now.toISOString(),
  };
}

type FeedDb = { from: (table: string) => any };

export interface ParisFeedDispatch {
  (workflowFile: string, inputs: Record<string, unknown>): Promise<unknown>;
}

/**
 * Read the tick facts, evaluate them, persist the watchdog heartbeat
 * on PARIS's ai_agents record, and — when stale — re-fire the monitor
 * workflow and raise the daily defect notification. Returns the
 * verdict plus whether the heartbeat was recorded and whether a
 * refire was dispatched by this call.
 */
export async function recordParisFeedHealth(
  db: FeedDb,
  now: Date = new Date(),
  deps: { dispatch?: ParisFeedDispatch } = {},
): Promise<ParisFeedHealth & { recorded: boolean; refired: boolean; refireError?: string }> {
  const { data: agent, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', 'paris')
    .maybeSingle();
  if (agentError) throw new Error(`PARIS_FEED_AGENT_READ_FAILED: ${agentError.message}`);

  const priorFeed = (agent?.metadata as Record<string, any> | null)?.paris_feed ?? null;

  const { data: policyRows, error: policyError } = await db
    .from('paris_autopilot_policy')
    .select('last_tick_at')
    .limit(1);
  if (policyError) throw new Error(`PARIS_FEED_POLICY_READ_FAILED: ${policyError.message}`);

  const { data: waiting, error: waitingError } = await db
    .from('paris_code_repairs')
    .select('id')
    .in('status', [...PARIS_FEED_WAITING_STATUSES])
    .limit(1000);
  if (waitingError) throw new Error(`PARIS_FEED_WAITING_READ_FAILED: ${waitingError.message}`);

  // paris_execution_runs carries (run_id, repair_id, claimed_at) — there
  // is no created_at column (production schema read-back, Dec 24, 2026;
  // the schema-drift gate caught the original read). The execution's
  // timestamp IS its claim time.
  const { data: executions, error: executionError } = await db
    .from('paris_execution_runs')
    .select('claimed_at')
    .order('claimed_at', { ascending: false })
    .limit(1);
  if (executionError) throw new Error(`PARIS_FEED_EXECUTION_READ_FAILED: ${executionError.message}`);

  const health = evaluateParisFeedHealth({
    now,
    lastTickAt: policyRows?.[0]?.last_tick_at ?? null,
    waitingCount: (waiting ?? []).length,
    lastExecutionAt: executions?.[0]?.claimed_at ?? null,
  });

  // Self-correction: a stale tick re-fires the monitor workflow. The
  // guard is stamped only on a successful dispatch, so a failed
  // refire is retried by the next drain instead of being forgotten.
  let refired = false;
  let refireError: string | undefined;
  let lastRefireAt: string | null =
    typeof priorFeed?.last_refire_at === 'string' ? priorFeed.last_refire_at : null;
  if (health.stale) {
    const lastRefireMs = lastRefireAt ? Date.parse(lastRefireAt) : NaN;
    const guardOpen = Number.isNaN(lastRefireMs) || now.getTime() - lastRefireMs > PARIS_REFIRE_GUARD_MS;
    if (guardOpen) {
      try {
        const dispatch = deps.dispatch
          ?? (await import('@/lib/devstudio/github-workflows')).dispatchWorkflow;
        await dispatch('paris-code-repair.yml', {});
        refired = true;
        lastRefireAt = now.toISOString();
      } catch (error) {
        refireError = error instanceof Error ? error.message : 'paris_refire_failed';
        logger.error('[PARIS] feed watchdog refire failed', error);
      }
    }
  }

  let recorded = false;
  if (agent) {
    const feed = {
      last_watch_at: now.toISOString(),
      last_tick_at: health.lastTickAt,
      waiting: health.waitingCount,
      last_execution_at: health.lastExecutionAt,
      stale: health.stale,
      reasons: health.reasons,
      checked_at: health.checkedAt,
      last_refire_at: lastRefireAt,
      ...(refireError ? { refire_error: refireError } : {}),
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), paris_feed: feed },
        status: health.stale ? 'error' : 'idle',
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`PARIS_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
  } else {
    logger.error('[PARIS] feed health: no ai_agents row with slug=paris — heartbeat not recorded');
  }

  if (health.stale) {
    const day = now.toISOString().slice(0, 10);
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        type: 'paris_feed_stale',
        title: 'PARIS repair tick is stale',
        message:
          `The PARIS monitor tick has not completed on its 10-minute cadence (${health.reasons.join(', ')}). ` +
          `Last tick: ${health.lastTickAt ?? 'never recorded'}. Repairs waiting: ${health.waitingCount}. ` +
          `Last execution run: ${health.lastExecutionAt ?? 'never'}. The watchdog re-fired the monitor workflow` +
          `${refired ? ' from this check' : ''}; if ticks stay stale, check the paris-code-repair workflow and the admin cron route.`,
        metadata: { agent: 'PARIS', role: 'REPAIR', day, reasons: health.reasons },
        idempotency_key: `paris-feed-stale:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[PARIS] failed to record feed-stale alarm', notifyError);
  }

  return { ...health, recorded, refired, ...(refireError ? { refireError } : {}) };
}
