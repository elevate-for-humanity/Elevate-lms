import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import { OPERATOR_MODULE_KEYS } from '@/lib/hub-operator/modules';

type Database = Awaited<ReturnType<typeof requireAdminClient>>;

export type { Database as HubOperatorDatabase };

export async function getHubOperatorDb(): Promise<Database> {
  return requireAdminClient();
}

/** Module keys currently granted to an operator (unknown keys filtered). */
export async function loadOperatorGrants(db: Database, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from('operator_module_grants')
    .select('module_key')
    .eq('user_id', userId)
    .eq('granted', true);
  if (error) throw new Error('Operator grants are unavailable.');
  const known = new Set(OPERATOR_MODULE_KEYS);
  return (data ?? [])
    .map((row: any) => row.module_key as string)
    .filter((key: string) => known.has(key));
}

export interface GrantChange {
  userId: string;
  moduleKey: string;
  granted: boolean;
  actorUserId: string | null;
  note?: string | null;
}

/**
 * Set one module grant and append the change to the grant log in the same
 * pass. Grant administration is Elizabeth's alone: callers must already
 * have verified a grant-admin role (admin / super_admin) before calling.
 */
export async function setOperatorGrant(db: Database, change: GrantChange): Promise<void> {
  if (!OPERATOR_MODULE_KEYS.includes(change.moduleKey))
    throw new Error(`Unknown operator module: ${change.moduleKey}`);
  const now = new Date().toISOString();
  const { error: upsertError } = await db.from('operator_module_grants').upsert(
    {
      user_id: change.userId,
      module_key: change.moduleKey,
      granted: change.granted,
      granted_by: change.actorUserId,
      updated_at: now,
    },
    { onConflict: 'user_id,module_key' },
  );
  if (upsertError) throw new Error('The grant could not be saved.');
  const { error: logError } = await db.from('operator_module_grant_events').insert({
    user_id: change.userId,
    module_key: change.moduleKey,
    action: change.granted ? 'granted' : 'revoked',
    actor_user_id: change.actorUserId,
    note: change.note ?? null,
  });
  if (logError) throw new Error('The grant was saved but its log entry failed.');
}

export interface GrantEvent {
  id: string;
  moduleKey: string;
  action: 'granted' | 'revoked';
  actorUserId: string | null;
  note: string | null;
  createdAt: string;
}

export async function loadGrantEvents(
  db: Database,
  userId: string,
  limit = 50,
): Promise<GrantEvent[]> {
  const { data, error } = await db
    .from('operator_module_grant_events')
    .select('id, module_key, action, actor_user_id, note, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error('Grant history is unavailable.');
  return (data ?? []).map((row: any) => ({
    id: row.id,
    moduleKey: row.module_key,
    action: row.action,
    actorUserId: row.actor_user_id,
    note: row.note,
    createdAt: row.created_at,
  }));
}
