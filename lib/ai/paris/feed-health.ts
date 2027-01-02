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
 *   - A stale verdict REPORTS: it flips PARIS's agent status to
 *     'error' and raises one idempotent admin notification per day.
 *     It NEVER dispatches the monitor workflow (owner order,
 *     Dec 26, 2026): watchdog refires — dispatched as the
 *     paris-engineer app at 30–90 an hour while the self-hosted
 *     runner lane was stalled — buried the Actions queue under
 *     ~2,600 dead tick runs and starved the real repairs. The
 *     workflow's own 10-minute schedule is the only tick source;
 *     a stale tick is a defect to surface, not a reason to mint
 *     another queued run.
 *
 * Invariant: there is no state of the system in which repairs wait
 * AND execution is idle AND the defect goes unreported.
 *
 * Status derivation (owner cure, Jan 1, 2027 — unified engineering
 * team spec): the ai_agents status written here is DERIVED from the
 * same execution evidence this evaluator already reads — never a
 * two-state error/idle label. Stale evidence is 'error'; a fresh
 * tick with an execution claim inside the staleness window is
 * 'active' (PARIS demonstrably working reads as working); a fresh
 * tick with no recent execution claim is 'idle' (healthy standby).
 * Before this cure the write was `health.stale ? 'error' : 'idle'`,
 * so a PARIS that ticked and executed on cadence all day still
 * reported 'idle' — the registry could not distinguish a working
 * orchestrator from a stopped one.
 */

import { logger } from '@/lib/logger';
import { recordAgentStatusSnapshot } from '@/lib/ai/lane-recording';

export const PARIS_TICK_STALE_AFTER_MS = 30 * 60 * 1000;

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

export type ParisOperationalStatus = 'active' | 'idle' | 'error';

export interface ParisFeedHealth {
  stale: boolean;
  reasons: string[];
  /** Operational status derived from execution evidence (Jan 1, 2027):
   * 'error' when stale, 'active' when an execution claim landed
   * inside the staleness window, otherwise 'idle' standby. */
  operationalStatus: ParisOperationalStatus;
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

  const stale = reasons.length > 0;
  const executionAge = age(facts.lastExecutionAt);
  const operationalStatus: ParisOperationalStatus = stale
    ? 'error'
    : executionAge !== null && executionAge <= PARIS_TICK_STALE_AFTER_MS
      ? 'active'
      : 'idle';

  return {
    stale,
    reasons,
    operationalStatus,
    lastTickAt: facts.lastTickAt,
    waitingCount: facts.waitingCount,
    lastExecutionAt: facts.lastExecutionAt,
    checkedAt: facts.now.toISOString(),
  };
}

type FeedDb = { from: (table: string) => any };

/**
 * Read the tick facts, evaluate them, persist the watchdog heartbeat
 * on PARIS's ai_agents record, and — when stale — raise the daily
 * defect notification. This watchdog NEVER dispatches the monitor
 * workflow (owner order, Dec 26, 2026 — see the header note):
 * `refired` in the result is retained for shape compatibility and
 * is always false.
 */
export async function recordParisFeedHealth(
  db: FeedDb,
  now: Date = new Date(),
): Promise<ParisFeedHealth & { recorded: boolean; refired: boolean }> {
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

  // No refire (owner order, Dec 26, 2026): a stale verdict is
  // recorded and notified below; the monitor workflow's own
  // 10-minute schedule is the only source of ticks. last_refire_at
  // is carried forward from the prior heartbeat as history only.
  const refired = false;
  const lastRefireAt: string | null =
    typeof priorFeed?.last_refire_at === 'string' ? priorFeed.last_refire_at : null;

  let recorded = false;
  if (agent) {
    const feed = {
      last_watch_at: now.toISOString(),
      last_tick_at: health.lastTickAt,
      waiting: health.waitingCount,
      last_execution_at: health.lastExecutionAt,
      stale: health.stale,
      reasons: health.reasons,
      operational_status: health.operationalStatus,
      checked_at: health.checkedAt,
      last_refire_at: lastRefireAt,
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), paris_feed: feed },
        status: health.operationalStatus,
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`PARIS_FEED_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
    // Dead-table rewire: the derived status also lands as a
    // snapshot row in ai_agent_status (single writer:
    // lib/ai/lane-recording.ts; failure-isolated by construction).
    await recordAgentStatusSnapshot(db, {
      agentType: 'PARIS',
      status: health.operationalStatus,
      activeTasks: health.waitingCount,
      metadata: {
        slug: 'paris',
        stale: health.stale,
        reasons: health.reasons,
        last_tick_at: health.lastTickAt,
        last_execution_at: health.lastExecutionAt,
        checked_at: health.checkedAt,
        source: 'paris_feed_health',
      },
    });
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
          `Last execution run: ${health.lastExecutionAt ?? 'never'}. The watchdog does not dispatch extra ticks ` +
          `(owner order, Dec 26, 2026); if ticks stay stale, check the paris-code-repair workflow, its self-hosted runner lane, and the admin cron route.`,
        metadata: { agent: 'PARIS', role: 'REPAIR', day, reasons: health.reasons },
        idempotency_key: `paris-feed-stale:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[PARIS] failed to record feed-stale alarm', notifyError);
  }

  return { ...health, recorded, refired };
}
