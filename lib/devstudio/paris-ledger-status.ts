import 'server-only';

/**
 * The PARIS ledger is the ONLY source of truth for repair status and
 * repair evidence in Dev Studio. This reader exists because the Dev
 * Studio PARIS chat previously answered repair questions with
 * fabricated "advisory" evidence (invented repair ids, stale
 * timestamps, an invented Python-entrypoint error) whenever it had
 * no ledger tool to read. Every fact returned here comes from a ledger row:
 * paris_code_repairs, paris_execution_runs, and paris_autopilot_policy.
 * When the ledger has nothing, formatParisLedgerStatus says exactly
 * that — it never synthesizes an id, a timestamp, or an error.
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
      'The ledger shows NO repairs and NO execution runs: paris_code_repairs is empty in every status and paris_execution_runs has no recorded runs. There is no repair evidence to report — do not invent repair ids, timestamps, workflow runs, release SHAs, or errors.',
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
