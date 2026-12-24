import 'server-only';

/**
 * Live ledger state for the AI Team roster surface. Every number
 * here is a count read from the actual record the roster names as
 * that agent's proof — paris_code_repairs / paris_execution_runs for
 * PARIS, ai_tasks for ELLIE / LIZZY / ZORA, compliance_events for
 * ZORA's verdicts, ultimate_build_jobs for ELLIE / the Course
 * Builder, studio_runs for Dev Studio, paris_runtime_events for the
 * owned model. Same honesty rules as the PARIS ledger reader: a read
 * failure throws (the surface shows the ledger as unavailable rather
 * than a guessed number), and a lane with no single countable ledger
 * (Comms, Marketing) returns no metrics — its proof text carries it,
 * and no number is ever invented to fill the space.
 */

// Structural minimum of the Supabase query builder this reader uses,
// so tests can drive it with a fixture client.
export interface AgentRosterDb {
  from(table: string): any;
}

export interface AgentRosterMetric {
  label: string;
  count: number;
}

export type AgentRosterLedgerState = Record<string, AgentRosterMetric[]>;

async function countRows(
  db: AgentRosterDb,
  table: string,
  filters: [string, string][],
): Promise<number> {
  let query = db.from(table).select('id', { count: 'exact', head: true });
  for (const [column, value] of filters) {
    query = query.eq(column, value);
  }
  const result = await query;
  if (result?.error || typeof result?.count !== 'number') {
    throw new Error('AGENT_ROSTER_LEDGER_READ_FAILED');
  }
  return result.count;
}

const taskMetrics = async (
  db: AgentRosterDb,
  agentType: string,
): Promise<AgentRosterMetric[]> => [
  {
    label: 'Jobs finished',
    count: await countRows(db, 'ai_tasks', [
      ['agent_type', agentType],
      ['status', 'completed'],
    ]),
  },
  {
    label: 'Jobs on record',
    count: await countRows(db, 'ai_tasks', [['agent_type', agentType]]),
  },
];

const buildMetrics = async (db: AgentRosterDb): Promise<AgentRosterMetric[]> => [
  {
    label: 'Course builds finished',
    count: await countRows(db, 'ultimate_build_jobs', [['status', 'completed']]),
  },
  {
    label: 'Course builds on record',
    count: await countRows(db, 'ultimate_build_jobs', []),
  },
];

export async function readAgentRosterLedger(
  db: AgentRosterDb,
): Promise<AgentRosterLedgerState> {
  const [
    parisVerified,
    parisTotal,
    parisRuns,
    ellieTasks,
    ellieBuilds,
    lizzyTasks,
    zoraTasks,
    zoraVerdicts,
    courseBuilds,
    studioRuns,
    modelCalls,
  ] = await Promise.all([
    countRows(db, 'paris_code_repairs', [['status', 'verified']]),
    countRows(db, 'paris_code_repairs', []),
    countRows(db, 'paris_execution_runs', []),
    taskMetrics(db, 'ELLIE'),
    buildMetrics(db),
    taskMetrics(db, 'LIZZY'),
    taskMetrics(db, 'ZORA'),
    countRows(db, 'compliance_events', []),
    buildMetrics(db),
    countRows(db, 'studio_runs', []),
    countRows(db, 'paris_runtime_events', [['provider', 'elevate']]),
  ]);

  return {
    paris: [
      { label: 'Repairs finished & verified', count: parisVerified },
      { label: 'Repairs on record', count: parisTotal },
      { label: 'Execution runs recorded', count: parisRuns },
    ],
    ellie: [...ellieTasks, ...ellieBuilds],
    lizzy: lizzyTasks,
    zora: [
      { label: 'Verdicts written to the compliance ledger', count: zoraVerdicts },
      ...zoraTasks,
    ],
    'course-builder': courseBuilds,
    comms: [],
    marketing: [],
    'dev-studio': [{ label: 'Studio jobs on record', count: studioRuns }],
    'owned-model': [{ label: 'Calls answered on record', count: modelCalls }],
  };
}
