import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { runTaskExecution } from '@/lib/devstudio/os/task-runner';

export interface PendingAiTaskDrainSummary {
  attempted: number;
  completed: number;
  failed: number;
  blocked: number;
  awaitingApproval: number;
  requeued: number;
  errors: { taskId: string; message: string }[];
}

/**
 * Claim and execute default-created `pending` ai_tasks rows.
 *
 * The producer writes status 'pending'; runTaskExecution only accepts
 * 'planning' (or a retry of a failed row), so pending rows were never
 * claimable. This claims pending -> planning atomically, then hands each
 * row to runTaskExecution, which owns the planning -> running claim, the
 * attempt counter and the execution fence.
 */
export async function drainPendingAiTasks(
  db: SupabaseClient,
  limit = 10,
): Promise
