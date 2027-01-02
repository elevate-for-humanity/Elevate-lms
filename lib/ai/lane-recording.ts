/**
 * lib/ai/lane-recording.ts
 *
 * Writers for the three registry tables that sat at 0 rows for
 * their entire existence (owner decision, Jan 1, 2027: REWIRE, not
 * retire):
 *
 *   - agent_task_assignments — one row when a lane claims a task,
 *     updated when that claim finishes. Its agent_id FK originally
 *     pointed at workforce_agents (0 rows), which made the table
 *     unwritable for real agent identities; migration
 *     20270103090000 repoints it at ai_agents(id), so the agent_id
 *     written here is the registry row of the same agent slug the
 *     repair journey records as owner_agent — one identity, one
 *     shape, no double-recording of an event in two forms.
 *   - agent_activities — one row when a lane's execution of a task
 *     reaches a terminal outcome (completed / failed / blocked),
 *     carrying the task's real input and output.
 *   - ai_agent_status — one snapshot row each time a feed-health
 *     watchdog derives a lane's status from execution evidence.
 *     Its CHECK vocabulary originally excluded both ELLIS and the
 *     derived 'idle'/'error' statuses; the same migration widens
 *     it to the real team.
 *
 * Single-writer rule: this module is the ONLY writer for all three
 * tables. Every function is failure-isolated by construction — a
 * recording failure is logged and returns null/false, never thrown
 * — because a recording failure must never strand a drain (the
 * feed-health recording pattern).
 */

import { logger } from '@/lib/logger';

type RecordDb = { from: (table: string) => any };

export interface LaneTaskRef {
  id: string;
  agent_type?: string | null;
  title?: string | null;
  description?: string | null;
  tool_name?: string | null;
  priority?: string | null;
  correlation_id?: string | null;
  trace_id?: string | null;
}

const ASSIGNMENT_PRIORITIES: Record<string, string> = {
  low: 'low',
  medium: 'normal',
  normal: 'normal',
  high: 'high',
  urgent: 'urgent',
  critical: 'urgent',
};

function assignmentPriority(priority: string | null | undefined): string {
  return ASSIGNMENT_PRIORITIES[(priority ?? '').toLowerCase()] ?? 'normal';
}

/** Resolve a lane's registry id from its slug (null when absent). */
export async function resolveLaneAgentId(db: RecordDb, slug: string): Promise<string | null> {
  try {
    const { data, error } = await db.from('ai_agents').select('id').eq('slug', slug).maybeSingle();
    if (error || !data) return null;
    return typeof data.id === 'string' ? data.id : null;
  } catch {
    return null;
  }
}

/**
 * Record a lane's claim of a task in agent_task_assignments.
 * Returns the assignment id, or null when recording was not
 * possible (missing registry row or a write failure) — the claim
 * itself is never affected.
 */
export async function recordTaskAssignment(
  db: RecordDb,
  input: { agentId: string | null; agentSlug: string; task: LaneTaskRef; now?: Date },
): Promise<string | null> {
  if (!input.agentId) return null;
  const now = (input.now ?? new Date()).toISOString();
  try {
    const { data, error } = await db
      .from('agent_task_assignments')
      .insert({
        agent_id: input.agentId,
        task_name: input.task.tool_name ?? input.task.title ?? 'lane_task',
        task_description: input.task.title ?? input.task.description ?? null,
        input_data: {
          ai_task_id: input.task.id,
          agent_type: input.task.agent_type ?? input.agentSlug.toUpperCase(),
          agent_slug: input.agentSlug,
          tool_name: input.task.tool_name ?? null,
          correlation_id: input.task.correlation_id ?? null,
          trace_id: input.task.trace_id ?? null,
        },
        status: 'in_progress',
        priority: assignmentPriority(input.task.priority),
        assigned_at: now,
        started_at: now,
        execution_log: [{ event: 'claimed', at: now, agent_slug: input.agentSlug }],
      })
      .select('id')
      .single();
    if (error) {
      logger.error(`[lane-recording] assignment write failed for task ${input.task.id}`, error);
      return null;
    }
    return typeof data?.id === 'string' ? data.id : null;
  } catch (error) {
    logger.error(`[lane-recording] assignment write threw for task ${input.task.id}`, error);
    return null;
  }
}

/**
 * Close the assignment recorded for a claimed task when the lane's
 * execution reaches a terminal outcome. Failure-isolated: returns
 * whether a row was updated.
 */
export async function completeTaskAssignment(
  db: RecordDb,
  input: {
    agentId: string | null;
    task: LaneTaskRef;
    status: 'completed' | 'failed';
    output?: unknown;
    errorMessage?: string | null;
    now?: Date;
  },
): Promise<boolean> {
  if (!input.agentId) return false;
  const now = (input.now ?? new Date()).toISOString();
  try {
    const { data, error } = await db
      .from('agent_task_assignments')
      .update({
        status: input.status,
        completed_at: now,
        output_data: input.output ?? null,
        error_message: input.errorMessage ?? null,
      })
      .eq('agent_id', input.agentId)
      .filter('input_data->>ai_task_id', 'eq', input.task.id)
      .eq('status', 'in_progress')
      .select('id');
    if (error) {
      logger.error(`[lane-recording] assignment completion failed for task ${input.task.id}`, error);
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    logger.error(`[lane-recording] assignment completion threw for task ${input.task.id}`, error);
    return false;
  }
}

/**
 * Record one terminal execution outcome in agent_activities.
 * agent_id is NOT NULL with an FK to ai_agents, so a missing
 * registry row records nothing (and says so in the log) rather
 * than violating the constraint.
 */
export async function recordTaskActivity(
  db: RecordDb,
  input: {
    agentId: string | null;
    agentSlug: string;
    task: LaneTaskRef;
    action: string;
    status: 'completed' | 'failed' | 'blocked';
    output?: unknown;
    errorMessage?: string | null;
    durationMs?: number | null;
  },
): Promise<string | null> {
  if (!input.agentId) {
    logger.error(`[lane-recording] activity skipped for task ${input.task.id}: no ai_agents row for slug=${input.agentSlug}`);
    return null;
  }
  try {
    const { data, error } = await db
      .from('agent_activities')
      .insert({
        agent_id: input.agentId,
        type: 'lane_execution',
        action: input.action,
        input: {
          ai_task_id: input.task.id,
          agent_type: input.task.agent_type ?? input.agentSlug.toUpperCase(),
          agent_slug: input.agentSlug,
          title: input.task.title ?? null,
          tool_name: input.task.tool_name ?? null,
          correlation_id: input.task.correlation_id ?? null,
        },
        output: input.output ?? null,
        status: input.status,
        duration: typeof input.durationMs === 'number' ? Math.max(0, Math.round(input.durationMs)) : null,
        requires_approval: false,
        error: input.errorMessage ?? null,
      })
      .select('id')
      .single();
    if (error) {
      logger.error(`[lane-recording] activity write failed for task ${input.task.id}`, error);
      return null;
    }
    return typeof data?.id === 'string' ? data.id : null;
  } catch (error) {
    logger.error(`[lane-recording] activity write threw for task ${input.task.id}`, error);
    return null;
  }
}

/**
 * Record one watchdog-derived status snapshot in ai_agent_status.
 * Called by the feed-health watchdogs at the moment they derive a
 * lane's status, with the same evidence the heartbeat carries.
 */
export async function recordAgentStatusSnapshot(
  db: RecordDb,
  input: {
    agentType: string;
    status: string;
    activeTasks: number;
    metadata?: Record<string, unknown>;
  },
): Promise<boolean> {
  try {
    const { error } = await db.from('ai_agent_status').insert({
      agent_type: input.agentType,
      status: input.status,
      load_percent: 0,
      active_tasks: input.activeTasks,
      metadata: input.metadata ?? {},
    });
    if (error) {
      logger.error(`[lane-recording] status snapshot failed for ${input.agentType}`, error);
      return false;
    }
    return true;
  } catch (error) {
    logger.error(`[lane-recording] status snapshot threw for ${input.agentType}`, error);
    return false;
  }
}

export interface PermissionRefusal {
  task_id: string;
  tool: string;
  reason: string;
  at: string;
}

/**
 * Record a permission refusal in the lane's feed/heartbeat
 * metadata (ai_agents.metadata.<slug>_feed.permission_refusals,
 * newest last, bounded to the most recent 10, plus a
 * last_permission_refusal pointer). The refused task itself stays
 * waiting — this record is the setup-item trail, not a state
 * change to the task. Failure-isolated like every writer here.
 */
export async function recordPermissionRefusal(
  db: RecordDb,
  input: { agentSlug: string; refusal: PermissionRefusal },
): Promise<boolean> {
  const feedKey = `${input.agentSlug}_feed`;
  try {
    const { data: agentRow, error: readError } = await db
      .from('ai_agents')
      .select('id,metadata')
      .eq('slug', input.agentSlug)
      .maybeSingle();
    if (readError || !agentRow) return false;
    const metadata = (agentRow.metadata as Record<string, any> | null) ?? {};
    const feed = (metadata[feedKey] as Record<string, any> | null) ?? {};
    const prior: PermissionRefusal[] = Array.isArray(feed.permission_refusals)
      ? feed.permission_refusals.filter(
          (entry: any) => entry && typeof entry.task_id === 'string' && typeof entry.tool === 'string',
        )
      : [];
    const refusals = [...prior, input.refusal].slice(-10);
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: {
          ...metadata,
          [feedKey]: {
            ...feed,
            permission_refusals: refusals,
            last_permission_refusal: input.refusal,
          },
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', agentRow.id);
    if (updateError) {
      logger.error(`[lane-recording] permission refusal record failed for ${input.agentSlug}`, updateError);
      return false;
    }
    return true;
  } catch (error) {
    logger.error(`[lane-recording] permission refusal record threw for ${input.agentSlug}`, error);
    return false;
  }
}
