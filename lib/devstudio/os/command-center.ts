import { repositoryAccess } from '../github-access-status';
import { isGoogleDeploymentConfigured } from '@/lib/gcp/dispatch-production-workflow';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RETIRED_OPENHANDS_TOOL, type CommandCenterSnapshot } from './types';

function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

async function countByStatus(db: SupabaseClient, table: string, status: string): Promise<number> {
  const { count, error } = await db
    .from(table)
    .select('*', { count: 'exact', head: true })
    .isDistinct('tool_name', RETIRED_OPENHANDS_TOOL)
    .eq('status', status);
  if (isMissingTable(error)) return 0;
  return count ?? 0;
}

export type AgentActivityScope =
  | { kind: 'global' }
  | { kind: 'tenant'; tenantId: string }
  | { kind: 'actor'; actorId: string };

export async function resolveStudioAgentActivityScope(
  authority: { id: string; effectiveRoles: readonly string[] },
  resolveTenant: (actorId: string) => Promise<string | null>,
): Promise<AgentActivityScope> {
  if (!authority.id) throw Error('STUDIO_AGENT_ACTIVITY_SCOPE_REQUIRED');
  if (authority.effectiveRoles.includes('super_admin')) return { kind: 'global' };
  const tenantId = await resolveTenant(authority.id);
  return tenantId ? { kind: 'tenant', tenantId } : { kind: 'actor', actorId: authority.id };
}

function activeStudioAgentQuery(db: SupabaseClient, scope: AgentActivityScope, head: boolean) {
  let query = db.from('ai_agents')
    .select('id, active_tasks:ai_tasks!ai_tasks_agent_id_fkey!inner(id)', { count: 'exact', head })
    .isDistinct('active_tasks.tool_name', RETIRED_OPENHANDS_TOOL)
    .in('active_tasks.status', ['planning', 'running']);
  if (scope.kind === 'tenant') query = query.eq('active_tasks.tenant_id', scope.tenantId);
  if (scope.kind === 'actor') {
    query = query.is('active_tasks.tenant_id', null).eq('active_tasks.user_id', scope.actorId);
  }
  return query;
}

/** Count parent agent rows, not child tasks; never use the cached agent status. */
export async function countActiveStudioAgents(
  db: SupabaseClient,
  scope: AgentActivityScope,
): Promise<number> {
  const { count, error } = await activeStudioAgentQuery(db, scope, true);
  if (error || count === null || !Number.isSafeInteger(count) || count < 0) {
    throw Error('STUDIO_AGENT_ACTIVITY_UNVERIFIED');
  }
  return count;
}

/** Do not expose the embedded task or let a truncated result mark agents idle. */
export async function loadActiveStudioAgentIds(
  db: SupabaseClient,
  scope: AgentActivityScope,
): Promise<Set<string> | null> {
  const { data, count, error } = await activeStudioAgentQuery(db, scope, false)
    .limit(1, { referencedTable: 'active_tasks' });
  if (error || !data || data.length !== count || data.some((row) => typeof row.id !== 'string' || !row.id)) {
    return null;
  }
  const ids = new Set<string>(data.map((row) => row.id));
  return ids.size === count ? ids : null;
}

export async function buildCommandCenterSnapshot(
  db: SupabaseClient,
  options: { health?: Record<string, unknown> | null; activityScope: AgentActivityScope },
): Promise<CommandCenterSnapshot> {
  const health = options.health ?? null;

  const [
    activeTasks,
    failedTasks,
    awaitingApproval,
    activeAgents,
    deploymentsRes,
    auditRes,
    buildRes,
  ] = await Promise.all([
    countByStatus(db, 'ai_tasks', 'running'),
    countByStatus(db, 'ai_tasks', 'failed'),
    countByStatus(db, 'ai_tasks', 'awaiting_approval'),
    countActiveStudioAgents(db, options.activityScope),
    db
      .from('ai_deployments')
      .select('id, service_name, status, created_at, health_status')
      .order('created_at', { ascending: false })
      .limit(5),
    db
      .from('dev_audit_logs')
      .select('id, action, resource_type, created_at')
      .order('created_at', { ascending: false })
      .limit(8),
    db
      .from('ai_tasks')
      .select('id, status, title, created_at, result_json')
      .isDistinct('tool_name', RETIRED_OPENHANDS_TOOL)
      .in('status', ['completed', 'failed', 'running'])
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  const latestDeployments = isMissingTable(deploymentsRes.error)
    ? []
    : (deploymentsRes.data ?? []).map((row) => ({
        id: row.id,
        service_name: row.service_name,
        status: row.status,
        created_at: row.created_at,
        health_status: row.health_status,
      }));

  const recentAuditErrors = isMissingTable(auditRes.error)
    ? []
    : (auditRes.data ?? [])
        .filter((row) => row.action.includes('fail') || row.action.includes('error'))
        .slice(0, 5)
        .map((row) => ({
          id: row.id,
          action: row.action,
          resource_type: row.resource_type,
          created_at: row.created_at,
        }));

  const lastBuildRow = isMissingTable(buildRes.error) ? null : buildRes.data?.[0];
  const lastBuildKind =
    lastBuildRow?.result_json &&
    typeof lastBuildRow.result_json === 'object' &&
    'kind' in (lastBuildRow.result_json as object)
      ? String((lastBuildRow.result_json as { kind?: string }).kind ?? 'build')
      : 'build';

  const integrationPending: string[] = [];
  const github = repositoryAccess(health);
  if (github !== true) integrationPending.push(github === false ? 'GitHub repository access unavailable' : 'GitHub repository access unverified');
  if (!health?.hasGroq && !health?.hasGemini && !health?.hasOpenAI) {
    integrationPending.push('AI provider key');
  }
  if (!health?.supabaseServiceKeyPresent) integrationPending.push('Supabase service key');
  const googleConfigured = await isGoogleDeploymentConfigured();
  if (!googleConfigured) integrationPending.push('Google deployment workflow dispatch');

  return {
    activeTasks,
    failedTasks,
    awaitingApproval,
    latestDeployments,
    buildStatus: {
      lastBuild: lastBuildRow
        ? {
            id: lastBuildRow.id,
            status: lastBuildRow.status,
            kind: lastBuildKind,
          }
        : null,
      googleConfigured,
    },
    health: {
      website: github,
      lms: Boolean(health?.supabaseUrlPresent),
      database: Boolean(health?.supabaseServiceKeyPresent),
    },
    activeAgents,
    recentAuditErrors,
    integrationPending,
  };
}
