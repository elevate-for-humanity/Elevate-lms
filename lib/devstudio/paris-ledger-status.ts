import 'server-only';

/**
 * The PARIS ledger is the ONLY source of truth for repair status and
 * repair evidence in Dev Studio, and this path is ENFORCED TO FIX
 * (owner directive, Dec 23, 2026: "the floor is whatever it needs to
 * do to make it fix"). readParisLedgerStatusWithRemedy does not stop
 * at reporting what the ledger holds: when the ledger shows broken
 * state — repairs waiting, blocked, or in error while no execution
 * activity exists — it routes that broken work into the platform's
 * repair machinery (triggerParisLedgerRemedy) and the surfaced answer
 * is the ledger state PLUS the fix action taken. A ledger with
 * genuinely nothing waiting is a NON-EVENT (owner correction,
 * Dec 23, 2026): it is not reported at all — no report, no alert, no
 * announcement is generated from an empty state; the machinery
 * simply has nothing to act on, silently. A direct question in chat
 * may still be answered briefly and factually from the ledger data,
 * but the system never manufactures a report out of nothing waiting.
 * Every fact returned
 * here comes from a ledger row — paris_code_repairs,
 * paris_execution_runs, and paris_autopilot_policy — or from the
 * remedy's own recorded outcome; that honesty is an implementation
 * property of this reader, which exists because the Dev Studio PARIS
 * chat previously answered repair questions from model recollection
 * whenever it had no ledger tool to read.
 */

export const PARIS_REPAIR_STATUSES = [
  'queued',
  'dispatched',
  'patching',
  'validating',
  'deploying',
  'verifying',
  'verified',
  'blocked',
  // Terminal failure state (owner cure, Dec 23, 2026): a repair that
  // can never execute from its row ends here with its reason and retry
  // path recorded — never as a blocked resting state. Counted in the
  // census, deliberately NOT in PARIS_WAITING_STATUSES below.
  'failed',
] as const;

export interface ParisLedgerRepair {
  id: string;
  status: string;
  goal: string | null;
  error_code: string | null;
  workflow_run_id: number | null;
  release_sha: string | null;
  created_at: string;
  updated_at: string;
}

export interface ParisLedgerExecutionRun {
  run_id: number;
  repair_id: string;
  claimed_at: string;
}

export interface ParisLedgerStatus {
  policy: {
    enabled: boolean;
    last_tick_at: string | null;
    max_daily_repairs: number | null;
    authorized_at: string | null;
  } | null;
  counts: Record<(typeof PARIS_REPAIR_STATUSES)[number], number>;
  totalRepairs: number;
  recentRepairs: ParisLedgerRepair[];
  executionRuns: ParisLedgerExecutionRun[];
}

type QueryResult<T> = Promise<{ data: T; error: unknown; count?: number | null }>;
// Structural minimum of the Supabase query builder this reader uses, so
// tests can drive it with a fixture client.
export interface ParisLedgerDb {
  from(table: string): any;
}

export async function readParisLedgerStatus(
  db: ParisLedgerDb,
  limit = 10,
): Promise<ParisLedgerStatus> {
  const boundedLimit = Math.min(Math.max(Math.floor(limit) || 10, 1), 25);

  const policyResult = await db
    .from('paris_autopilot_policy')
    .select('enabled,last_tick_at,max_daily_repairs,authorized_at')
    .eq('id', true)
    .maybeSingle();
  if (policyResult.error) throw new Error('PARIS_LEDGER_POLICY_READ_FAILED');

  const countResults = await Promise.all(
    PARIS_REPAIR_STATUSES.map((status) =>
      db
        .from('paris_code_repairs')
        .select('id', { count: 'exact', head: true })
        .eq('status', status) as QueryResult<unknown>,
    ),
  );
  const counts = {} as ParisLedgerStatus['counts'];
  let totalRepairs = 0;
  PARIS_REPAIR_STATUSES.forEach((status, index) => {
    const result = countResults[index];
    if (result.error || typeof result.count !== 'number') {
      throw new Error('PARIS_LEDGER_COUNT_READ_FAILED');
    }
    counts[status] = result.count;
    totalRepairs += result.count;
  });

  const recentResult = await db
    .from('paris_code_repairs')
    .select('id,status,goal,error_code,workflow_run_id,release_sha,created_at,updated_at')
    .order('created_at', { ascending: false })
    .limit(boundedLimit);
  if (recentResult.error) throw new Error('PARIS_LEDGER_REPAIRS_READ_FAILED');

  const runsResult = await db
    .from('paris_execution_runs')
    .select('run_id,repair_id,claimed_at')
    .order('claimed_at', { ascending: false })
    .limit(boundedLimit);
  if (runsResult.error) throw new Error('PARIS_LEDGER_RUNS_READ_FAILED');

  return {
    policy: policyResult.data ?? null,
    counts,
    totalRepairs,
    recentRepairs: (recentResult.data ?? []) as ParisLedgerRepair[],
    executionRuns: (runsResult.data ?? []) as ParisLedgerExecutionRun[],
  };
}

export function formatParisLedgerStatus(status: ParisLedgerStatus): string {
  const header =
    'PARIS REPAIR LEDGER (source of truth: paris_code_repairs, paris_execution_runs, paris_autopilot_policy)';
  const policy = status.policy
    ? `Policy: enabled=${status.policy.enabled}, last_tick_at=${status.policy.last_tick_at ?? 'never'}, max_daily_repairs=${status.policy.max_daily_repairs ?? 'unset'}, authorized_at=${status.policy.authorized_at ?? 'never'}`
    : 'Policy: no paris_autopilot_policy row in the ledger.';
  const countsLine =
    'Repair counts by status: ' +
    PARIS_REPAIR_STATUSES.map((name) => `${name}=${status.counts[name]}`).join(', ');

  if (status.totalRepairs === 0 && status.executionRuns.length === 0) {
    return [
      header,
      policy,
      countsLine,
      'The ledger shows NO repairs and NO execution runs: paris_code_repairs is empty in every status and paris_execution_runs has no recorded runs. Nothing is waiting and nothing is broken, so no fix action is triggered.',
    ].join('\n');
  }

  const repairs = status.recentRepairs.length
    ? status.recentRepairs.map(
        (repair) =>
          `- repair ${repair.id}: status=${repair.status}, goal=${JSON.stringify(repair.goal ?? '')}, error_code=${repair.error_code ?? 'none'}, workflow_run_id=${repair.workflow_run_id ?? 'none'}, release_sha=${repair.release_sha ?? 'none'}, created_at=${repair.created_at}, updated_at=${repair.updated_at}`,
      )
    : ['- none in paris_code_repairs'];
  const runs = status.executionRuns.length
    ? status.executionRuns.map(
        (run) => `- run ${run.run_id}: repair_id=${run.repair_id}, claimed_at=${run.claimed_at}`,
      )
    : ['- none in paris_execution_runs'];

  return [
    header,
    policy,
    countsLine,
    `Total repairs in ledger: ${status.totalRepairs}`,
    'Recent repairs (newest first):',
    ...repairs,
    'Recent execution runs (newest first):',
    ...runs,
  ].join('\n');
}

/**
 * The diseased pattern (owner order, Dec 23, 2026: an empty ledger
 * must trigger the fix, not a report). The PARIS monitor workflow
 * (paris-code-repair.yml) ticks on a 10-minute schedule; a healthy
 * ledger with waiting work therefore shows execution runs and a
 * last_tick_at no older than a few ticks. The ledger is DISEASED
 * when work is waiting — repairs in any non-terminal status — AND
 * there is no execution activity: paris_execution_runs is empty, or
 * last_tick_at is stale beyond three missed ticks (or was never
 * recorded). Waiting work with fresh execution activity is a system
 * working, not a defect; no waiting work is a non-event — it never
 * triggers anything and is never reported (see the reader below).
 */
export const PARIS_MONITOR_TICK_CADENCE_MS = 10 * 60 * 1000;
export const PARIS_TICK_STALE_AFTER_MS = 3 * PARIS_MONITOR_TICK_CADENCE_MS;
/** After a remedy trigger, reads inside one tick cadence report the
 * remedy as already in motion instead of firing a second one. */
export const PARIS_REMEDY_REFIRE_WINDOW_MS = PARIS_MONITOR_TICK_CADENCE_MS;

export const PARIS_WAITING_STATUSES = [
  'queued',
  'dispatched',
  'patching',
  'validating',
  'deploying',
  'verifying',
  'blocked',
] as const;

export interface ParisLedgerHealth {
  waitingWork: number;
  waitingBreakdown: string;
  executionRunsRecorded: number;
  lastTickAt: string | null;
  lastTickStale: boolean;
  diseased: boolean;
  defects: string[];
}

export function assessParisLedgerHealth(
  status: ParisLedgerStatus,
  nowMs: number,
): ParisLedgerHealth {
  const waitingWork = PARIS_WAITING_STATUSES.reduce(
    (sum, name) => sum + (status.counts[name] ?? 0),
    0,
  );
  const waitingBreakdown = PARIS_WAITING_STATUSES.filter(
    (name) => (status.counts[name] ?? 0) > 0,
  )
    .map((name) => `${name}=${status.counts[name]}`)
    .join(', ');
  const noExecutionRuns = status.executionRuns.length === 0;
  const lastTickAt = status.policy?.last_tick_at ?? null;
  const lastTickMs = lastTickAt ? Date.parse(lastTickAt) : Number.NaN;
  const lastTickStale =
    !Number.isFinite(lastTickMs) || nowMs - lastTickMs > PARIS_TICK_STALE_AFTER_MS;
  const defects: string[] = [];
  if (waitingWork > 0) {
    if (noExecutionRuns) {
      defects.push(
        'paris_execution_runs has NO recorded runs — no repair has ever been claimed for execution',
      );
    }
    if (lastTickStale) {
      defects.push(
        lastTickAt
          ? `last_tick_at=${lastTickAt} is stale — the monitor ticks every 10 minutes and the staleness threshold is 30 minutes, so ticks have stopped completing`
          : 'last_tick_at has never been recorded — no monitor tick has ever completed',
      );
    }
  }
  return {
    waitingWork,
    waitingBreakdown,
    executionRunsRecorded: status.executionRuns.length,
    lastTickAt,
    lastTickStale,
    diseased: waitingWork > 0 && (noExecutionRuns || lastTickStale),
    defects,
  };
}

export interface ParisLedgerRemedyDeps {
  /** Test seam: replace the monitor-tick dispatch. Defaults to the
   * platform's existing workflow dispatch (lib/devstudio/github-workflows). */
  dispatchMonitorTick?: () => Promise<{ workflow: string }>;
  /** Test seam: replace the agent-queue drain trigger. Defaults to
   * fireAgentQueueDrain (lib/autopilot/agent-queue-trigger). */
  fireQueueDrain?: (db: ParisLedgerDb) => void | Promise<void>;
  /** Test seam: replace the clock. */
  now?: () => number;
}

export interface ParisLedgerRemedyOutcome {
  state: 'not-needed' | 'triggered' | 'already-in-motion' | 'trigger-failed';
  waitingWork: number;
  /** Formatted remedy block lines; empty when no remedy was needed. */
  lines: string[];
}

/**
 * Idempotency: the remedy layers on the platform's own semantics —
 * this in-process guard (one trigger per tick cadence), the monitor
 * workflow's concurrency group (queue: single, cancel-in-progress:
 * false — GitHub coalesces a second dispatch behind the running
 * one), and the execution lease inside the tick (a repair can be
 * claimed exactly once). A read that finds a trigger in flight or
 * just fired reports it as already in motion instead of firing again.
 */
const remedyGuard: { inFlightSince: number | null; lastTriggeredAt: number | null } = {
  inFlightSince: null,
  lastTriggeredAt: null,
};

/** Test seam: reset the module-level remedy guard between cases. */
export function resetParisLedgerRemedyGuard(): void {
  remedyGuard.inFlightSince = null;
  remedyGuard.lastTriggeredAt = null;
}

async function defaultDispatchMonitorTick(): Promise<{ workflow: string }> {
  const { dispatchWorkflow } = await import('@/lib/devstudio/github-workflows');
  return dispatchWorkflow('paris-code-repair.yml', {});
}

async function defaultFireQueueDrain(db: ParisLedgerDb): Promise<void> {
  const { fireAgentQueueDrain } = await import('@/lib/autopilot/agent-queue-trigger');
  fireAgentQueueDrain(db as never);
}

/**
 * Route the ledger's broken state into the repair machinery, through
 * the same entry points the crons use — no parallel path:
 *  - dispatch the PARIS monitor tick workflow (paris-code-repair.yml
 *    with no repair_id) via the platform's workflow dispatch; the
 *    signed workflow then runs the phase-'tick' entry
 *    (tickParisCodeRepairs with workflow-owned dispatch) and waiting
 *    repairs advance under the existing execution lease;
 *  - fire the agent-queue drain trigger, the coalesced in-process
 *    drain the task-insert paths and the daily autopilot tick use.
 * The outcome reports the ledger state AND the fix action taken.
 */
export async function triggerParisLedgerRemedy(
  db: ParisLedgerDb,
  status: ParisLedgerStatus,
  deps: ParisLedgerRemedyDeps = {},
): Promise<ParisLedgerRemedyOutcome> {
  const now = deps.now ?? Date.now;
  const health = assessParisLedgerHealth(status, now());
  if (!health.diseased) {
    return { state: 'not-needed', waitingWork: health.waitingWork, lines: [] };
  }

  const defectLines = [
    `Defect: ${health.waitingWork} repairs are waiting (${health.waitingBreakdown}) with no execution activity.`,
    ...health.defects.map((defect) => `Defect: ${defect}.`),
  ];
  if (status.policy && !status.policy.enabled) {
    defectLines.push(
      'Defect: paris_autopilot_policy enabled=false — the monitor tick records the attempt, but repair dispatch stays off until the policy is enabled.',
    );
  }

  const inFlightSince = remedyGuard.inFlightSince;
  const lastTriggeredAt = remedyGuard.lastTriggeredAt;
  if (inFlightSince !== null || (lastTriggeredAt !== null && now() - lastTriggeredAt < PARIS_REMEDY_REFIRE_WINDOW_MS)) {
    const since = new Date(inFlightSince ?? lastTriggeredAt ?? now()).toISOString();
    return {
      state: 'already-in-motion',
      waitingWork: health.waitingWork,
      lines: [
        'FIX ACTION ALREADY IN MOTION — the ledger shows broken state and its fix was already triggered, so no second trigger was fired:',
        ...defectLines,
        `Already in motion: a remedy trigger fired at ${since} for this waiting work. The monitor concurrency group queues a single pending run and the execution lease prevents double claims; a status read after the current tick window re-triggers if the state has not moved.`,
      ],
    };
  }

  remedyGuard.inFlightSince = now();
  try {
    const dispatch = deps.dispatchMonitorTick ?? defaultDispatchMonitorTick;
    const fireDrain = deps.fireQueueDrain ?? defaultFireQueueDrain;
    let dispatchLine: string;
    let dispatched = false;
    try {
      const result = await dispatch();
      dispatched = true;
      dispatchLine = `Fix action: dispatched the PARIS monitor tick (workflow ${result.workflow} via workflow_dispatch, no repair_id) — the same signed tick the 10-minute schedule fires; the ${health.waitingWork} waiting repairs advance under the existing execution lease.`;
    } catch (error) {
      dispatchLine = `Fix action attempted: dispatching the PARIS monitor tick workflow paris-code-repair.yml failed: ${error instanceof Error ? error.message : String(error)}. The waiting work remains queued and unclaimed; nothing was dispatched.`;
    }
    let drainLine: string;
    try {
      await fireDrain(db);
      drainLine =
        'Fix action: fired the agent-queue drain trigger — the coalesced in-process drain the task-insert paths and the daily autopilot tick use.';
    } catch (error) {
      drainLine = `Fix action attempted: firing the agent-queue drain trigger failed: ${error instanceof Error ? error.message : String(error)}.`;
    }
    if (dispatched) remedyGuard.lastTriggeredAt = now();
    return {
      state: dispatched ? 'triggered' : 'trigger-failed',
      waitingWork: health.waitingWork,
      lines: [
        dispatched
          ? 'FIX ACTION TAKEN — the ledger shows broken state, so the repair machinery was triggered instead of the state being left as a report:'
          : 'FIX ACTION ATTEMPTED — the ledger shows broken state and the remedy trigger was fired; the dispatch leg failed:',
        ...defectLines,
        dispatchLine,
        drainLine,
      ],
    };
  } finally {
    remedyGuard.inFlightSince = null;
  }
}

/**
 * What the tool returns when the ledger is genuinely empty — no
 * repairs in any status, no execution runs. Nothing-waiting is a
 * non-event (owner correction, Dec 23, 2026): the system generates
 * no report, alert, or announcement from an empty state, so this
 * path deliberately does NOT produce the formatted ledger report.
 * The single line exists so a direct question in chat can still be
 * answered briefly and factually from the tool's data.
 */
export const PARIS_LEDGER_NOTHING_WAITING_NOTICE =
  'PARIS LEDGER: nothing waiting — no repairs in any status and no execution runs recorded. This state is a non-event: no report, alert, or announcement is generated from it, and no fix action is triggered.';

/**
 * The Dev Studio tool read. Three outcomes, by owner directive:
 *  - nothing waiting and nothing recorded: SILENCE — the non-event
 *    notice above, never a generated report;
 *  - ledger diseased (waiting work, no execution activity): the
 *    ledger state PLUS the fix action the remedy took;
 *  - otherwise (work moving, or completed history to answer a direct
 *    question from): the factual ledger state, no remedy appended.
 */
export async function readParisLedgerStatusWithRemedy(
  db: ParisLedgerDb,
  limit = 10,
  deps: ParisLedgerRemedyDeps = {},
): Promise<string> {
  const status = await readParisLedgerStatus(db, limit);
  if (status.totalRepairs === 0 && status.executionRuns.length === 0) {
    return PARIS_LEDGER_NOTHING_WAITING_NOTICE;
  }
  const base = formatParisLedgerStatus(status);
  const remedy = await triggerParisLedgerRemedy(db, status, deps);
  return remedy.lines.length ? [base, '', ...remedy.lines].join('\n') : base;
}
