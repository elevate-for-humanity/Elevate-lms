import { NextRequest } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { createAiTask } from '@/lib/devstudio/os/task-runner';
import { isMissingTable, jsonOk, tableNotReadyResponse } from '@/lib/devstudio/os/api-helpers';
import { RETIRED_OPENHANDS_TOOL } from '@/lib/devstudio/os/types';
import { resolveStudioAgentActivityScope } from '@/lib/devstudio/os/command-center';
import { resolveStudioActivityTenantIdForUser, resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  const requestedLimit = Number(request.nextUrl.searchParams.get('limit') ?? 30);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    return safeError('Limit must be an integer between 1 and 100', 400);
  }
  const limit = requestedLimit;
  const view = request.nextUrl.searchParams.get('view') ?? 'all';
  if (!['all', 'current', 'openhands-history'].includes(view)) return safeError('Unknown task view', 400);
  const status = request.nextUrl.searchParams.get('status');
  const queue = request.nextUrl.searchParams.get('queue');
  if (queue && (view !== 'current' || !['open', 'closed'].includes(queue))) {
    return safeError('Select the open or closed Studio queue', 400);
  }
  const conversationId = request.nextUrl.searchParams.get('conversationId')?.trim() || null;

  try {
    const db = await requireAdminClient();
    let query = db
      .from('ai_tasks')
      .select(
        'id, title, description, status, priority, agent_id, agent_type, trace_id, tool_name, requires_approval, approval_status, approval_reason, risk_tags, result_json, tool_output, error_message, conversation_id, studio_run_id, studio_run_step_id, created_at, updated_at, completed_at',
      )
      .order('created_at', { ascending: false })
      .limit(limit);

    if (view === 'current') query = query.isDistinct('tool_name', RETIRED_OPENHANDS_TOOL);
    if (view === 'openhands-history') query = query.eq('tool_name', RETIRED_OPENHANDS_TOOL);
    if (view === 'openhands-history' || queue) {
      const scope = await resolveStudioAgentActivityScope(auth, resolveStudioActivityTenantIdForUser);
      if (scope.kind === 'tenant') {
        // Older PARIS receipts carry the operator's user ID and a null tenant.
        query = query.or(
          `tenant_id.eq.${JSON.stringify(scope.tenantId)},and(tenant_id.is.null,user_id.eq.${JSON.stringify(auth.id)})`,
        );
      }
      if (scope.kind === 'actor') query = query.is('tenant_id', null).eq('user_id', scope.actorId);
    }
    if (status) query = query.eq('status', status);
    if (conversationId) query = query.eq('conversation_id', conversationId);

    let builds = db.from('agentic_build_runs')
      .select('id,project_id,prompt,status,credits_used,error,created_at,started_at,completed_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    // Filter both sources before pagination. A burst of completion receipts
    // must never push older approvals or failed tasks out of the work list.
    if (queue === 'open') {
      query = query.not('status', 'in', '(completed,cancelled,canceled)');
      builds = builds.not('status', 'in', '(completed,canceled)');
    } else if (queue === 'closed') {
      query = query.in('status', ['completed', 'cancelled', 'canceled']);
      builds = builds.in('status', ['completed', 'canceled']);
    }
    const [{ data, error }, { data: agenticRuns, error: agenticError }] = await Promise.all([
      query,
      view === 'openhands-history' ? { data: [], error: null } : builds,
    ]);
    if (error) {
      if (isMissingTable(error)) return tableNotReadyResponse();
      throw error;
    }

    if (agenticError && !isMissingTable(agenticError)) throw agenticError;

    const projectIds = [
      ...new Set((agenticRuns ?? []).map((run) => run.project_id).filter(Boolean)),
    ];
    const { data: projects, error: projectsError } = projectIds.length
      ? await db
          .from('agentic_build_projects')
          .select('id,title,target_type,target_id,user_id')
          .in('id', projectIds)
      : { data: [], error: null };
    if (projectsError && !isMissingTable(projectsError)) throw projectsError;
    const projectById = new Map((projects ?? []).map((project) => [project.id, project]));
    const visibleRuns = (agenticRuns ?? []).filter((run) => {
      const project = projectById.get(run.project_id);
      return (
        project && (project.user_id === auth.id || auth.effectiveRoles.includes('super_admin'))
      );
    });
    const normalizedAgenticTasks = (conversationId ? [] : visibleRuns).map((run) => {
      const project = projectById.get(run.project_id)!;
      return {
        id: run.id,
        project_id: run.project_id,
        source: 'agentic_build',
        title: project.title || `${project.target_type} build`,
        description: run.prompt,
        status: run.status === 'waiting_for_approval' ? 'awaiting_approval' : run.status,
        priority: 'medium',
        requires_approval: run.status === 'waiting_for_approval',
        approval_reason:
          run.status === 'waiting_for_approval' ? 'Course acceptance review is required.' : null,
        ai_agents: { name: 'Course Builder AI', role: project.target_type },
        error_message: run.error,
        credits_used: run.credits_used,
        target_type: project.target_type,
        target_id: project.target_id,
        created_at: run.created_at,
        updated_at: run.completed_at ?? run.started_at ?? run.created_at,
        completed_at: run.completed_at,
      };
    });
    // PARIS repair queue — the REAL queue the claimer works (owner
    // correction, Dec 26, 2026): this panel previously counted only
    // tenant-scoped Studio tasks, so it read 0 while production held
    // 200+ queued repairs and live in-process runs. These counts read
    // the same tables the claimer claims from (paris_code_repairs,
    // paris_inprocess_runs, and the crew's ai_tasks), unscoped, for
    // the operator's queue view.
    const repairStatuses = ['queued', 'dispatched', 'patching', 'validating', 'deploying', 'verifying', 'blocked', 'failed'];
    const repairCounts: Record<string, number> = {};
    await Promise.all(repairStatuses.map(async (status) => {
      const { count } = await db.from('paris_code_repairs')
        .select('id', { count: 'exact', head: true }).eq('status', status);
      repairCounts[status] = count ?? 0;
    }));
    const { count: inProcessRuns } = await db.from('paris_inprocess_runs')
      .select('run_id', { count: 'exact', head: true }).eq('status', 'in_progress');
    const { count: openCrewTasks } = await db.from('ai_tasks')
      .select('id', { count: 'exact', head: true })
      .like('correlation_id', 'paris-repair:%')
      .in('status', ['pending', 'queued', 'planning', 'in_progress', 'running']);
    const parisQueue = {
      repairs: repairCounts,
      queued: repairCounts.queued ?? 0,
      inProgress: (repairCounts.dispatched ?? 0) + (repairCounts.patching ?? 0) +
        (repairCounts.validating ?? 0) + (repairCounts.deploying ?? 0) + (repairCounts.verifying ?? 0),
      inProcessRuns: inProcessRuns ?? 0,
      openCrewTasks: openCrewTasks ?? 0,
    };
    const normalizedTasks = (data ?? []).map((task) => ({ ...task, source: 'ai_task' }));
    const tasks = [...normalizedTasks, ...normalizedAgenticTasks]
      .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))
      .slice(0, limit);

    return jsonOk({ tasks, parisQueue });
  } catch (err) {
    return safeInternalError(err, 'Failed to load tasks');
  }
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const body = await request.json().catch(() => ({}));
    const title = String(body.title ?? '').trim();
    if (!title) return safeError('title is required', 400);

    const db = await requireAdminClient();
    const tenantId = await resolveTenantIdForUser(auth.id).catch(() => null);
    const task = await createAiTask(
      db,
      {
        title,
        description: body.description ? String(body.description) : undefined,
        agentSlug: body.agentSlug ? String(body.agentSlug) : undefined,
        command: body.command ? String(body.command) : undefined,
        requestedBy: auth.id,
        priority: typeof body.priority === 'number' ? body.priority : undefined,
        traceId: body.traceId ? String(body.traceId) : undefined,
        conversationId: body.conversationId ? String(body.conversationId) : undefined,
      },
      {
        actorRoles: auth.effectiveRoles,
        tenantId,
        requestHeaders: request.headers,
        adminOrigin: request.nextUrl.origin,
        appOrigin: process.env.NEXT_PUBLIC_APP_URL || 'https://app.elevateforhumanity.org',
      },
    );

    return jsonOk({ task }, { status: 201 });
  } catch (err) {
    return safeInternalError(err, 'Failed to create task');
  }
}
