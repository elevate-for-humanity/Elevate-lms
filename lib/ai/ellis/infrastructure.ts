/**
 * lib/ai/ellis/infrastructure.ts
 *
 * ELLIS — the dedicated infrastructure/database engineer's own
 * executor surface (owner-adopted spec §14 reconciliation, Jan 1,
 * 2027: ELLIS is a separate lane from ELLIE; migration
 * 20270101150000 created his registry identity, and this module +
 * the ELLIS lane in lib/ai/lizzy/engine.ts give him a working
 * drain of his own).
 *
 * The one executor here today is the database census: a genuine,
 * read-only verification of the production database performed with
 * the platform's own admin client — registry census (agent count
 * and permission-map coverage), lane queue census (ai_tasks by
 * agent and status), the rewired registry tables' row counts
 * (agent_task_assignments / agent_activities / ai_agent_status),
 * and the repair ledger's status census. Every figure in the
 * output is a count the executor itself read at execution time;
 * nothing is estimated and nothing is written by the census.
 *
 * ELLIS's registry-tool work (system.health, devstudio.health,
 * workflows.inspect, studio.repository.status — the read tools
 * lib/ai/tools/registry.ts grants him) runs through the generic
 * lane engine's planner/executor path like every other lane; this
 * module is only the lane-internal executor, bound into the lane
 * store the same way reviewParisCrewTask is bound for crew
 * reviews. Migration application stays human-only by design (the
 * registry grants database_administration to no agent), so the
 * census verifies and reports — it never applies, alters, or
 * deletes.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ELLIS_CENSUS_TOOL,
  type LizzyExecutionResult,
  type LizzyTaskRow,
} from '@/lib/ai/lizzy/engine';

export { ELLIS_CENSUS_TOOL };

export interface EllisDatabaseCensus {
  checkedAt: string;
  registry: {
    agents: number;
    agentsWithPermissionMaps: number;
    agentsMissingPermissionMaps: string[];
  };
  lanes: Record<string, Record<string, number>>;
  rewiredTables: {
    agent_task_assignments: number;
    agent_activities: number;
    ai_agent_status: number;
  };
  repairLedger: Record<string, number>;
}

type CountResult = { count: number | null; error: { message: string } | null };

async function countRows(
  db: SupabaseClient,
  table: string,
  apply?: (query: any) => any,
): Promise<number> {
  let query = db.from(table).select('id', { count: 'exact', head: true });
  if (apply) query = apply(query);
  const { count, error } = (await query) as CountResult;
  if (error) throw new Error(`ELLIS_CENSUS_READ_FAILED: ${table}: ${error.message}`);
  return count ?? 0;
}

/**
 * Perform the census against the production database. Throws on a
 * read failure so the lane engine records the task as failed with
 * the real reason — a census that could not read is never reported
 * as a completed verification.
 */
export async function runEllisDatabaseCensus(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<EllisDatabaseCensus> {
  const { data: agents, error: agentsError } = await db
    .from('ai_agents')
    .select('slug,permissions')
    .order('slug', { ascending: true });
  if (agentsError) throw new Error(`ELLIS_CENSUS_READ_FAILED: ai_agents: ${agentsError.message}`);
  const agentRows = (agents ?? []) as Array<{ slug: string; permissions: unknown }>;
  const missingMaps = agentRows
    .filter((row) => {
      const permissions = row.permissions as Record<string, unknown> | null;
      return !permissions || typeof permissions !== 'object' || Array.isArray(permissions)
        || Object.keys(permissions).length === 0;
    })
    .map((row) => row.slug);

  const { data: taskRows, error: tasksError } = await db
    .from('ai_tasks')
    .select('agent_type,status')
    .in('agent_type', ['PARIS', 'ELLIE', 'ELLIS', 'LIZZY', 'ZORA'])
    .limit(10000);
  if (tasksError) throw new Error(`ELLIS_CENSUS_READ_FAILED: ai_tasks: ${tasksError.message}`);
  const lanes: Record<string, Record<string, number>> = {};
  for (const row of (taskRows ?? []) as Array<{ agent_type: string | null; status: string }>) {
    const agent = row.agent_type ?? 'UNKNOWN';
    lanes[agent] = lanes[agent] ?? {};
    lanes[agent][row.status] = (lanes[agent][row.status] ?? 0) + 1;
  }

  const [assignments, activities, statusSnapshots] = await Promise.all([
    countRows(db, 'agent_task_assignments'),
    countRows(db, 'agent_activities'),
    countRows(db, 'ai_agent_status'),
  ]);

  const { data: repairRows, error: repairsError } = await db
    .from('paris_code_repairs')
    .select('status')
    .limit(10000);
  if (repairsError) throw new Error(`ELLIS_CENSUS_READ_FAILED: paris_code_repairs: ${repairsError.message}`);
  const repairLedger: Record<string, number> = {};
  for (const row of (repairRows ?? []) as Array<{ status: string }>) {
    repairLedger[row.status] = (repairLedger[row.status] ?? 0) + 1;
  }

  return {
    checkedAt: now.toISOString(),
    registry: {
      agents: agentRows.length,
      agentsWithPermissionMaps: agentRows.length - missingMaps.length,
      agentsMissingPermissionMaps: missingMaps,
    },
    lanes,
    rewiredTables: {
      agent_task_assignments: assignments,
      agent_activities: activities,
      ai_agent_status: statusSnapshots,
    },
    repairLedger,
  };
}

/**
 * Lane-store executor for ELLIS census tasks, in the
 * LizzyExecutionResult shape the lane engine finishes with. The
 * census payload rides as the result payload, so it lands on the
 * task row's tool_output exactly as a crew review's verdict does.
 */
export async function executeEllisCensusTask(
  db: SupabaseClient,
  task: LizzyTaskRow,
): Promise<LizzyExecutionResult> {
  const census = await runEllisDatabaseCensus(db);
  const summary =
    `ELLIS database census at ${census.checkedAt}: ${census.registry.agents} registered agents, ` +
    `${census.registry.agentsWithPermissionMaps} with permission maps` +
    (census.registry.agentsMissingPermissionMaps.length
      ? ` (missing: ${census.registry.agentsMissingPermissionMaps.join(', ')})`
      : '') +
    `; rewired tables — agent_task_assignments ${census.rewiredTables.agent_task_assignments} rows, ` +
    `agent_activities ${census.rewiredTables.agent_activities} rows, ` +
    `ai_agent_status ${census.rewiredTables.ai_agent_status} rows.`;
  return {
    ok: true,
    executed: true,
    status: 'completed',
    message: summary,
    tool: ELLIS_CENSUS_TOOL,
    provider: 'elevate',
    payload: { lane: 'ELLIS', tool: ELLIS_CENSUS_TOOL, taskId: task.id, census },
  };
}
