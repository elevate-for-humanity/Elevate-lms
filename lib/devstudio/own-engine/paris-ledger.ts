import 'server-only';
import { requireAdminClient } from '@/lib/supabase/admin';
import { enqueueParisRepair } from '@/lib/ai/runtime/code-repair';

// A caller-supplied ID is a request for an existing queue receipt only.
// Never authorize execution or refresh a worker lease from this endpoint.
export async function submitOwnedRepair(input: { actorId: string; goal: string; repairId?: string }) {
  const db = await requireAdminClient();
  const policy = await db.from('paris_autopilot_policy').select('actor_id,enabled').eq('id', true).single();
  if (policy.error) throw policy.error;
  if (policy.data?.enabled !== true || policy.data.actor_id !== input.actorId || input.goal.length > 12000) {
    throw new Error('OWN_ENGINE_APPROVAL_REQUIRED');
  }
  const id = input.repairId ?? (await enqueueParisRepair(input)).id;
  const { data, error } = await db.from('paris_code_repairs').select('id,status,goal')
    .eq('id', id).eq('actor_id', input.actorId).maybeSingle();
  if (error) throw error;
  if (!data || data.goal !== input.goal || !['queued', 'dispatched', 'patching'].includes(data.status)) {
    throw new Error('OWN_ENGINE_APPROVAL_REQUIRED');
  }
  return { id: data.id, status: data.status };
}
