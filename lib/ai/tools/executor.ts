import 'server-only';

import { NextRequest } from 'next/server';

import { requireAdminClient } from '@/lib/supabase/admin';
import { emitPlatformEvent } from '@/lib/platform/orchestration/events';
import { logger } from '@/lib/logger';
import { getPlatformHealth } from '@/lib/platform/platform-health';
import { getGitHubToken } from '@/lib/devstudio/github-token';
import { dispatchGoogleDeployment, type GoogleDeployTarget } from '@/lib/gcp/dispatch-production-workflow';
import { canAgentUseTool, getAITool, type AIAgentId, type AIToolDefinition } from './registry';
import { authorizeAgentWrite, canResolveZoraCorrection } from '../write-capabilities';

export type AIToolExecutionContext = {
  agent: AIAgentId;
  actorId: string;
  actorRoles: readonly string[];
  tenantId?: string | null;
  correlationId?: string | null;
  confirmationText?: unknown;
  requestHeaders?: Headers | Record<string, string | null | undefined>;
  adminOrigin: string;
  appOrigin?: string;
  idempotencyKey?: string | null;
};

export type AIToolExecutionResult = {
  ok: boolean;
  status: 'completed' | 'accepted' | 'failed' | 'blocked' | 'approval_required';
  toolRun?: { id: string; agent: AIAgentId };
  httpStatus: number;
  tool: string;
  risk: AIToolDefinition['risk'];
  classification: AIToolDefinition['classification'];
  approvalRequired: boolean;
  requiredConfirmation?: string;
  dispatchDisposition?: 'rejected_before_dispatch';
  payload?: unknown;
  error?: string;
  traceId?: string | null;
};

function hasRole(actual: readonly string[], allowed: readonly string[]): boolean {
  return actual.some((role) => allowed.includes(role));
}

function validateRequiredInput(tool: AIToolDefinition, input: Record<string, unknown>): string | null {
  for (const key of tool.requiredInput ?? []) {
    const value = input[key];
    if (value === undefined || value === null || value === '') return key;
  }
  return null;
}

function headerValue(headers: AIToolExecutionContext['requestHeaders'], name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === 'string') return value;
  }
  return null;
}

function toolUrl(tool: AIToolDefinition, input: Record<string, unknown>, context: AIToolExecutionContext): string {
  const path = typeof tool.path === 'function' ? tool.path(input) : tool.path;
  const isAdminControlPlane = tool.name === 'paris.supervision' || path.startsWith('/api/admin/');
  const origin = isAdminControlPlane
    ? context.adminOrigin
    : context.appOrigin ?? context.adminOrigin;
  return `${origin.replace(/\/$/, '')}${path}`;
}

async function githubToken(): Promise<string> {
  const token = await getGitHubToken();
  if (!token) throw new Error('GitHub authentication is not configured for the internal Actions control plane.');
  return token;
}

async function dispatchGithubWorkflow(
  workflow: string,
): Promise<Response> {
  const token = await githubToken();
  const repository = 'elevate-for-humanity/Elevate-lms';
  const api = `https://api.github.com/repos/${repository}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const before = await fetch(`${api}/actions/workflows/${workflow}/runs?branch=main&per_page=5`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const beforePayload = before.ok ? await before.json().catch(() => ({})) : {};
  const beforeIds = new Set(
    Array.isArray((beforePayload as any).workflow_runs)
      ? (beforePayload as any).workflow_runs.map((run: any) => String(run.id))
      : [],
  );

  const dispatch = await fetch(`${api}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!dispatch.ok) {
    const body = await dispatch.text().catch(() => '');
    throw new Error(`GitHub workflow dispatch failed for ${workflow}: HTTP ${dispatch.status} ${body}`.slice(0, 500));
  }

  let workflowRun: any = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const response = await fetch(
      `${api}/actions/workflows/${workflow}/runs?branch=main&event=workflow_dispatch&per_page=10`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(20_000) },
    );
    if (!response.ok) continue;
    const payload = await response.json().catch(() => ({}));
    workflowRun = Array.isArray((payload as any).workflow_runs)
      ? (payload as any).workflow_runs.find((run: any) => !beforeIds.has(String(run.id)))
      : null;
    if (workflowRun) break;
  }

  return Response.json(
    {
      status: 'queued',
      workflow,
      workflow_run_id: workflowRun?.id ?? null,
      run_id: workflowRun?.id ?? null,
      html_url: workflowRun?.html_url ?? null,
      head_sha: workflowRun?.head_sha ?? null,
    },
    { status: 202 },
  );
}

async function dispatchToolRequest(
  tool: AIToolDefinition,
  url: string,
  init: RequestInit,
): Promise<Response> {
  // Course Factory is part of the Admin process. Dispatching it through an HTTP
  // self-call creates a false dependency on ingress, DNS, and loopback routing.
  // Invoke the canonical route in-process while preserving its auth, rate-limit,
  // validation, approval, audit, and response contract.
  if (tool.name === 'studio.repository.status') {
    const { GET } = await import('@/apps/admin/app/api/admin/dev-studio/repository/health/route');
    return GET(new NextRequest(url, init));
  }
  if (tool.name === 'studio.runtime.files' || tool.name === 'studio.runtime.exec') {
    const route = await import(
      '@/apps/admin/app/api/admin/dev-studio/runtime/route'
    );
    const request = new NextRequest(url, init);
    return tool.method === 'GET' ? route.GET(request) : route.POST(request);
  }
  if (tool.name === 'devstudio.gitPush') {
    const input = JSON.parse(typeof init.body === 'string' ? init.body : '{}');
    const { readContainerRepository } = await import('@/lib/studio/container-repository');
    const checkout = await readContainerRepository();
    if ((input.branch && input.branch !== checkout.branch) ||
        (input.expectedSha && input.expectedSha !== checkout.commitSha)) {
      return Response.json({ error: 'Container checkout changed. Review its branch and commit before pushing.' }, { status: 409 });
    }
    const { POST } = await import('@/apps/admin/app/api/admin/dev-studio/runtime/route');
    return POST(new NextRequest(url, {
      ...init,
      body: JSON.stringify({
        operation: 'repository-push',
        branch: checkout.branch,
        expectedSha: checkout.commitSha,
        confirmation: input.confirmationText,
        studioRunId: input.studioRunId,
        studioRunStepId: input.studioRunStepId,
      }),
    }));
  }
  if (tool.name === 'browser.launch') {
    const { POST } = await import('@/apps/admin/app/api/admin/dev-studio/browser/session/route');
    return POST(new NextRequest(url, init));
  }
  if (tool.name === 'browser.execute') {
    const { POST } = await import('@/apps/admin/app/api/admin/dev-studio/browser/agent/route');
    const { browserToolResponse } = await import('@/lib/devstudio/browser-tool-response');
    return browserToolResponse(await POST(new NextRequest(url, init)));
  }
  if (tool.name === 'workflows.runTests') {
    return dispatchGithubWorkflow('ci.yml');
  }
  if (tool.name === 'deployments.autopilot') {
    const input = JSON.parse(typeof init.body === 'string' ? init.body : '{}');
    const target = input.target ?? 'admin';
    if (typeof target !== 'string' || !['admin','marketing','lms','store','course-builder'].includes(target)) {
      return Response.json({error:'Unsupported Google deployment target'}, {status:400});
    }
    return Response.json(await dispatchGoogleDeployment(target as GoogleDeployTarget), {status:202});
  }
  if (tool.name === 'studio.engineering.execute') {
    const { POST } = await import(
      '@/apps/admin/app/api/admin/dev-studio/engineering/route'
    );
    return POST(new NextRequest(url, init));
  }
  if (tool.name === 'courses.status') {
    const { GET } = await import('@/apps/admin/app/api/admin/ultimate-course-builder/route');
    return GET(new NextRequest(url, init));
  }
  if (tool.name === 'courses.generate') {
    const { POST } = await import(
      '@/apps/admin/app/api/admin/dev-studio/course-agent/route'
    );
    return POST(new NextRequest(url, init));
  }
  // The retired provider has been removed: its tools are not registered, so any caller
  // naming them is rejected in executeRegisteredAITool with "Tool is not
  // registered." There is deliberately no dispatch branch for them here.
  return fetch(url, init);
}

async function writeToolRun(
  tool: AIToolDefinition,
  context: AIToolExecutionContext,
  input: Record<string, unknown>,
  fields: {
    status: string;
    output?: unknown;
    error?: string | null;
    startedAt?: string;
    completedAt?: string | null;
  },
): Promise<string | null> {
  try {
    const db = await requireAdminClient();
    const row = {
      actor_id: context.actorId,
      actor_role: context.actorRoles[0] ?? null,
      tenant_id: context.tenantId ?? null,
      agent_id: context.agent,
      tool_name: tool.name,
      classification: tool.classification,
      risk_level: tool.risk,
      approval_required: tool.approvalRequired,
      approval_status: tool.approvalRequired
        ? fields.status === 'approval_required' ? 'pending' : 'approved'
        : 'not_required',
      input,
      output: fields.output ?? null,
      status: fields.status,
      idempotency_key: context.idempotencyKey ?? null,
      correlation_id: context.correlationId ?? null,
      error: fields.error ?? null,
      started_at: fields.startedAt ?? new Date().toISOString(),
      completed_at: fields.completedAt ?? null,
    };
    const { data, error } = await db.from('ai_tool_runs').insert(row).select('id').maybeSingle();
    if (error) {
      logger.warn('[ai-tool-executor] ai_tool_runs unavailable; continuing with platform event audit', { tool: tool.name, error: error.message });
      return null;
    }
    return data?.id ?? null;
  } catch (error) {
    logger.warn('[ai-tool-executor] tool run persistence failed', { tool: tool.name, error: String(error) });
    return null;
  }
}

async function emitAuditEvent(
  tool: AIToolDefinition,
  context: AIToolExecutionContext,
  input: Record<string, unknown>,
  status: string,
  extra: Record<string, unknown> = {},
): Promise<string | null> {
  try {
    const db = await requireAdminClient();
    const result = await emitPlatformEvent(db, {
      eventType: `ai.tool.${status}`,
      category: 'ai',
      source: 'ai.tool-executor',
      actorId: context.actorId,
      actorType: context.actorRoles[0] ?? 'staff',
      tenantId: context.tenantId ?? null,
      subjectType: 'ai_tool',
      subjectId: tool.name,
      correlationId: context.correlationId ?? null,
      idempotencyKey: context.idempotencyKey
        ? `ai-tool:${tool.name}:${context.idempotencyKey}:${status}`
        : null,
      dispatch: false,
      severity: status === 'failed' ? 'error' : status === 'blocked' ? 'warning' : 'info',
      payload: {
        tool: tool.name,
        classification: tool.classification,
        risk: tool.risk,
        approval_required: tool.approvalRequired,
        input,
        ...extra,
      },
    });
    return result.id;
  } catch (error) {
    logger.warn('[ai-tool-executor] platform event audit failed', { tool: tool.name, error: String(error) });
    return null;
  }
}

export async function executeRegisteredAITool(
  toolName: string,
  input: Record<string, unknown>,
  context: AIToolExecutionContext,
): Promise<AIToolExecutionResult> {
  const tool = getAITool(toolName);
  if (!tool) {
    return {
      ok: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      httpStatus: 404,
      tool: toolName,
      risk: 'low',
      classification: 'read',
      approvalRequired: false,
      error: 'Tool is not registered.',
    };
  }

  const writeAuthorization = tool.classification === 'write'
    ? authorizeAgentWrite(context.agent, tool.name)
    : null;
  if (writeAuthorization && !writeAuthorization.allowed) {
    await emitAuditEvent(tool, context, input, 'blocked', {
      reason: writeAuthorization.code,
      write_scope: writeAuthorization.scope,
    });
    return {
      ok: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      httpStatus: 403,
      tool: tool.name,
      risk: tool.risk,
      classification: tool.classification,
      approvalRequired: tool.approvalRequired,
      error: `${context.agent} cannot use ${tool.name}: ${writeAuthorization.reason}`,
    };
  }

  if (!canAgentUseTool(tool, context.agent)) {
    await emitAuditEvent(tool, context, input, 'blocked', { reason: 'agent_not_authorized' });
    return {
      ok: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      httpStatus: 403,
      tool: tool.name,
      risk: tool.risk,
      classification: tool.classification,
      approvalRequired: tool.approvalRequired,
      error: `${context.agent} is not authorized to use ${tool.name}.`,
    };
  }

  if (!hasRole(context.actorRoles, tool.allowedRoles)) {
    await emitAuditEvent(tool, context, input, 'blocked', { reason: 'role_not_authorized' });
    return {
      ok: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      httpStatus: 403,
      tool: tool.name,
      risk: tool.risk,
      classification: tool.classification,
      approvalRequired: tool.approvalRequired,
      error: 'Authenticated role is not authorized for this tool.',
    };
  }

  const missing = validateRequiredInput(tool, input);
  if (missing) {
    return {
      ok: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      httpStatus: 400,
      tool: tool.name,
      risk: tool.risk,
      classification: tool.classification,
      approvalRequired: tool.approvalRequired,
      error: `Missing required input: ${missing}`,
    };
  }

  if (tool.name === 'compliance.items.correct' && input.status === 'compliant' && input.createdByAgent === 'ZORA') {
    const verification = input.verification && typeof input.verification === 'object'
      ? input.verification as { correctionId?: string; verifiedBy?: string; status?: string }
      : undefined;
    const decision = canResolveZoraCorrection({
      agent: context.agent,
      correction: { id: String(input.id ?? ''), createdBy: 'ZORA' },
      verification,
    });
    if (!decision.allowed) {
      await emitAuditEvent(tool, context, input, 'blocked', { reason: decision.code });
      return {
        ok: false,
        status: 'blocked',
        dispatchDisposition: 'rejected_before_dispatch',
        httpStatus: 403,
        tool: tool.name,
        risk: tool.risk,
        classification: tool.classification,
        approvalRequired: tool.approvalRequired,
        error: decision.reason,
      };
    }
  }

  if (tool.approvalRequired) {
    const required = tool.confirmationPhrase ?? `CONFIRM ${tool.name.toUpperCase()}`;
    if (typeof context.confirmationText !== 'string' || context.confirmationText !== required) {
      await writeToolRun(tool, context, input, { status: 'approval_required' });
      await emitAuditEvent(tool, context, input, 'approval_required', { required_confirmation: required });
      return {
        ok: false,
        status: 'approval_required',
        httpStatus: 409,
        tool: tool.name,
        risk: tool.risk,
        classification: tool.classification,
        approvalRequired: true,
        requiredConfirmation: required,
        error: 'Human approval is required before this tool can execute.',
      };
    }
  }

  // Health checks execute inside the Admin container. Calling the public Admin
  // origin from that same container makes a needless ingress/DNS round trip and
  // has failed in production as a generic `fetch failed`. Use the canonical
  // health service directly; the API route delegates to this same function.
  if (tool.name === 'system.health') {
    const startedAt = new Date().toISOString();
    const eventId = await emitAuditEvent(tool, context, input, 'started');
    try {
      const payload = await getPlatformHealth();
      const toolRunId = await writeToolRun(tool, context, input, {
        status: 'completed', output: payload, startedAt,
        completedAt: new Date().toISOString(),
      });
      await emitAuditEvent(tool, context, input, 'completed', {
        execution: 'in_process', source_event_id: eventId,
      });
      return {
        ok: true, status: 'completed', httpStatus: 200, tool: tool.name,
        ...(toolRunId ? { toolRun: { id: toolRunId, agent: context.agent } } : {}),
        risk: tool.risk, classification: tool.classification,
        approvalRequired: false, payload, traceId: eventId,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeToolRun(tool, context, input, {
        status: 'failed', error: message, startedAt,
        completedAt: new Date().toISOString(),
      });
      await emitAuditEvent(tool, context, input, 'failed', {
        execution: 'in_process', error: message, source_event_id: eventId,
      });
      return {
        ok: false, status: 'failed', httpStatus: 500, tool: tool.name,
        risk: tool.risk, classification: tool.classification,
        approvalRequired: false, error: message, traceId: eventId,
      };
    }
  }

  const startedAt = new Date().toISOString();
  const eventId = await emitAuditEvent(tool, context, input, 'started');
  const url = toolUrl(tool, input, context);
  const headers = new Headers({ accept: 'application/json' });
  const cookie = headerValue(context.requestHeaders, 'cookie');
  const authorization = headerValue(context.requestHeaders, 'authorization');
  if (cookie) headers.set('cookie', cookie);
  if (authorization) headers.set('authorization', authorization);
  headers.set('x-elevate-ai-agent', context.agent);
  if (context.correlationId) headers.set('x-correlation-id', context.correlationId);
  if (context.idempotencyKey) {
    // The Studio engineering route intentionally requires a UUID-shaped key.
    // Internal orchestrator keys such as plan-<id>:s1 are stable but not UUIDs.
    // Normalize only this owned tool's request identity; do not loosen route
    // validation or mutate audit/correlation identities for other tools.
    const {engineeringRequestKey} = await import('./engineering-request-key.mjs');
    headers.set('idempotency-key', tool.name === 'studio.engineering.execute'
      ? engineeringRequestKey(context.actorId, context.idempotencyKey)
      : context.idempotencyKey);
  }

  const attempts = Math.max(1, tool.retryAttempts);
  let lastError = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const init: RequestInit = {
        method: tool.method,
        headers,
        signal: AbortSignal.timeout(tool.timeoutMs),
      };
      if (tool.method !== 'GET') {
        headers.set('content-type', 'application/json');
        // The registry enforces approval before dispatch. Forward the verified
        // phrase to endpoints that independently enforce the same boundary.
        // Without this, approved external tools fail a second time at
        // their route-level guard even though the executor already approved it.
        init.body = JSON.stringify(
          typeof context.confirmationText === 'string'
            ? {
                ...input,
                confirmationText: context.confirmationText,
                studioRunId: input.studioRunId ?? (context.correlationId?.startsWith('studio-run:') ? context.correlationId.slice('studio-run:'.length) : undefined),
                studioRunStepId: input.studioRunStepId,
              }
            : {
                ...input,
                studioRunId: context.correlationId?.startsWith('studio-run:') ? context.correlationId.slice('studio-run:'.length) : undefined,
              },
        );
      }
      const response = await dispatchToolRequest(tool, url, init);
      const contentType = response.headers.get('content-type') ?? '';
      const payload = contentType.includes('application/json')
        ? await response.json().catch(() => { throw new Error('Tool returned invalid JSON.'); })
        : await response.text().catch(() => '');

      if (!response.ok) {
        lastError = typeof payload === 'object' && payload && 'error' in payload
          ? String((payload as { error?: unknown }).error ?? `HTTP ${response.status}`)
          : `HTTP ${response.status}`;
        if (attempt < attempts && response.status >= 500 && tool.classification === 'read') continue;
        await writeToolRun(tool, context, input, {
          status: 'failed',
          output: payload,
          error: lastError,
          startedAt,
          completedAt: new Date().toISOString(),
        });
        await emitAuditEvent(tool, context, input, 'failed', { http_status: response.status, error: lastError, source_event_id: eventId });
        return {
          ok: false,
          status: 'failed',
          httpStatus: response.status,
          tool: tool.name,
          risk: tool.risk,
          classification: tool.classification,
          approvalRequired: tool.approvalRequired,
          payload,
          error: lastError,
          traceId: eventId,
        };
      }

      const payloadStatus =
        payload && typeof payload === 'object' && 'status' in payload
          ? String((payload as { status?: unknown }).status ?? '').toLowerCase()
          : '';
      // HTTP success is transport evidence, not proof the requested action succeeded.
      // A status query may legitimately describe a failed job; do not confuse
      // that read result with failure to execute the query itself.
      const record = payload && typeof payload === 'object'
        ? payload as Record<string, unknown> : null;
      const negativeStatus = tool.classification === 'write' &&
        ['failed', 'error', 'blocked', 'rejected', 'cancelled', 'canceled', 'approval_required'].includes(payloadStatus);
      if (record?.ok === false || record?.success === false || negativeStatus) {
        const status = payloadStatus === 'approval_required' ? 'approval_required'
          : payloadStatus === 'blocked' ? 'blocked' : 'failed';
        const message = typeof record?.error === 'string' ? record.error
          : typeof record?.message === 'string' ? record.message
          : 'Tool reported an unsuccessful result.';
        await writeToolRun(tool, context, input, {
          status, output: payload, error: message, startedAt,
          completedAt: status === 'approval_required' ? null : new Date().toISOString(),
        });
        await emitAuditEvent(tool, context, input, status, {
          http_status: response.status, error: message, source_event_id: eventId,
        });
        return {
          ok: false, status, httpStatus: response.status, tool: tool.name,
          risk: tool.risk, classification: tool.classification,
          approvalRequired: tool.approvalRequired,
          requiredConfirmation: status === 'approval_required' ? tool.confirmationPhrase : undefined,
          payload, error: message, traceId: eventId,
        };
      }
      const accepted = response.status === 202 || payloadStatus === 'queued' || payloadStatus === 'running' ||
        (tool.classification === 'write' && ['accepted', 'pending', 'dispatched', 'processing', 'scheduled'].includes(payloadStatus));
      if (accepted) {
        await writeToolRun(tool, context, input, {
          status: 'accepted',
          output: payload,
          startedAt,
        });
        await emitAuditEvent(tool, context, input, 'accepted', { http_status: response.status, source_event_id: eventId });
        return {
          ok: true,
          status: 'accepted',
          httpStatus: response.status,
          tool: tool.name,
          risk: tool.risk,
          classification: tool.classification,
          approvalRequired: tool.approvalRequired,
          payload,
          traceId: eventId,
        };
      }

      const toolRunId = await writeToolRun(tool, context, input, {
        status: 'completed',
        output: payload,
        startedAt,
        completedAt: new Date().toISOString(),
      });
      await emitAuditEvent(tool, context, input, 'completed', { http_status: response.status, source_event_id: eventId });
      return {
        ok: true,
        status: 'completed',
        ...(toolRunId ? { toolRun: { id: toolRunId, agent: context.agent } } : {}),
        httpStatus: response.status,
        tool: tool.name,
        risk: tool.risk,
        classification: tool.classification,
        approvalRequired: tool.approvalRequired,
        payload,
        traceId: eventId,
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < attempts && tool.classification === 'read') continue;
    }
  }

  await writeToolRun(tool, context, input, {
    status: 'failed',
    error: lastError || 'Tool execution failed.',
    startedAt,
    completedAt: new Date().toISOString(),
  });
  await emitAuditEvent(tool, context, input, 'failed', { error: lastError, source_event_id: eventId });
  return {
    ok: false,
    status: 'failed',
    httpStatus: 500,
    tool: tool.name,
    risk: tool.risk,
    classification: tool.classification,
    approvalRequired: tool.approvalRequired,
    error: lastError || 'Tool execution failed.',
    traceId: eventId,
  };
}
