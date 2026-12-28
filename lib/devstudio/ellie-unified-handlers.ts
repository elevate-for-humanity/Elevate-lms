import { consumeStudioChatStream } from '@/lib/devstudio/chat-stream';
import {
  ELLIE_ROUTE_LABEL,
  routeEllieMessage,
  shouldOrchestrateMessage,
  selectStudioAgent,
  selectStudioAgentForRoute,
  type StudioSpecialist,
  type EllieMessageRoute,
} from '@/lib/devstudio/ellie-message-router';

export type UnifiedChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: { tool: string; args: Record<string, unknown>; result: string }[];
  provider?: string;
  model?: string;
  action?: unknown;
};

export type OrchestratedPlanCheckpoint = {
  planId: string;
  taskId: string;
  status: 'awaiting_approval' | 'running' | 'done' | 'failed';
  title?: string;
  reason?: string;
  runId?: string;
};

export {
  routeEllieMessage,
  shouldOrchestrateMessage,
  selectStudioAgent,
  selectStudioAgentForRoute,
  ELLIE_ROUTE_LABEL,
  type EllieMessageRoute,
  type StudioSpecialist,
};

export async function streamOrchestratedPlan(
  goal: string,
  onLine: (text: string) => void,
  options: {
    planId?: string;
    documentIds?: string[];
    councilReference?: string;
    conversationId?: string;
    onCheckpoint?: (checkpoint: OrchestratedPlanCheckpoint) => void;
    onRunId?: (runId: string) => void;
  } = {},
): Promise<void> {
  const res = await fetch('/api/admin/dev-studio/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal,
      planId: options.planId,
      documentIds: options.documentIds ?? [],
      councilReference: options.councilReference,
      conversationId: options.conversationId,
    }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const consume = (event: string) => {
    const raw = event
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6).trim())
      .join('');
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw) as {
        text?: string;
        line?: string;
        checkpoint?: OrchestratedPlanCheckpoint;
        runId?: string;
      };
      const line = parsed.text ?? parsed.line;
      if (line) onLine(`${line}\n`);
      if (parsed.runId) options.onRunId?.(parsed.runId);
      if (parsed.checkpoint) {
        if (parsed.checkpoint.runId) options.onRunId?.(parsed.checkpoint.runId);
        options.onCheckpoint?.(parsed.checkpoint);
      }
    } catch {
      onLine(`${raw}\n`);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const event of events) consume(event);
  }
  if (buffer.trim()) consume(buffer);
}

export async function fetchAiHealth(): Promise<{
  ok: boolean;
  down: boolean;
  label: string;
  providers: Record<string, boolean>;
}> {
  try {
    const res = await fetch('/api/admin/dev-studio/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    const providers = {
      elevate: Boolean(data.hasElevate || data.availableProviders?.elevate),
      cloudflare: Boolean(data.hasCloudflare || data.availableProviders?.cloudflare),
      xai: Boolean(data.hasXAI || data.availableProviders?.xai),
      groq: Boolean(data.hasGroq),
      openai: Boolean(data.hasOpenAI),
      anthropic: Boolean(data.hasAnthropic),
      gemini: Boolean(data.hasGemini),
    };
    const ok = res.ok && providers.elevate;
    // "Unavailable" is a positive finding, not a default. The health
    // snapshot distinguishes a completed probe that positively failed
    // (bad credentials, model not answering, connection not configured)
    // from a probe that never completed inside its budget — the handler
    // itself reports the latter as verification-incomplete. Rendering
    // both as "Private model unavailable" produced a false outage
    // banner on Dec 26, 2026 while the owned model was answering real
    // inference in the same minutes (repair-gate readiness records and
    // ai.chat completions in paris_runtime_events). Only a completed
    // probe with a positive failure status may claim the model is down;
    // anything else is reported as unverified, never as an outage.
    const ownedModel = data.ownedModel as
      | { verified?: unknown; status?: unknown }
      | undefined;
    const aiProbeStatus = (data.probes as { ai?: { status?: unknown } } | undefined)?.ai?.status;
    const POSITIVE_MODEL_FAILURES = new Set([
      'authentication_failed',
      'model_unavailable',
      'not_configured',
      'google_endpoint_required',
      'trusted_endpoint_required',
      'invalid_endpoint',
    ]);
    const down = Boolean(
      !ok &&
        res.ok &&
        aiProbeStatus === 'completed' &&
        ownedModel &&
        ownedModel.verified === false &&
        typeof ownedModel.status === 'string' &&
        POSITIVE_MODEL_FAILURES.has(ownedModel.status),
    );
    const label = ok
      ? 'Private model verified reachable'
      : down
        ? 'Private model unavailable'
        : 'Private model status could not be verified';
    return { ok, down, label, providers };
  } catch {
    return { ok: false, down: false, label: 'Private model status could not be verified', providers: {} };
  }
}

export async function sendOpsMessage(
  userMessage: string,
  history: { role: string; content: string }[],
  provider?: string,
  model?: string,
): Promise<{ reply: string; action?: unknown }> {
  const res = await fetch('/api/admin/ai-assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: userMessage,
      sessionId: 'ellie-unified',
      history,
      provider: provider && provider !== 'auto' ? provider : undefined,
      model: model && model !== 'auto' ? model : undefined,
    }),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? 'Request failed');
  return { reply: data.reply ?? '', action: data.action ?? null };
}

export async function streamPlatformChat(
  messages: { role: string; content: string }[],
  opts: {
    agent?: 'ADMIN_AI';
    conversationId?: string;
    teamReviewSubmissionId?: string;
    fileContext?: string;
    documentsContext?: string;
    provider?: string;
    model?: string;
    onToken: (token: string) => void;
    onDone: (meta: {
      toolCalls?: UnifiedChatMessage['toolCalls'];
      provider?: string;
      model?: string;
      capabilitiesUsed?: string[];
      teamReviewComplete?: boolean;
    }) => void;
  },
): Promise<void> {
  const res = await fetch('/api/admin/dev-studio/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      agent: opts.agent,
      conversationId: opts.conversationId,
      teamReviewSubmissionId: opts.teamReviewSubmissionId,
      fileContext: opts.fileContext,
      documentsContext: opts.documentsContext,
      provider: opts.provider,
      model: opts.model,
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('Studio did not return an event stream');
  }
  await consumeStudioChatStream(res.body, (chunk) => {
    if (chunk.token !== undefined) opts.onToken(chunk.token);
    if (chunk.done === true) opts.onDone({
      toolCalls: chunk.toolCalls,
      provider: chunk.provider,
      model: chunk.model,
      capabilitiesUsed: chunk.capabilitiesUsed,
      teamReviewComplete: chunk.teamReviewComplete,
    });
  });
}

export async function streamExecuteCommand(
  command: string,
  onLine: (text: string) => void,
  agent: StudioSpecialist = 'PARIS',
): Promise<void> {
  const isSmoke = /smoke.?test|health.?check|check.*platform/i.test(command);
  const res = await fetch(
    isSmoke ? '/api/admin/dev-studio/smoke-test' : '/api/admin/dev-studio/execute',
    isSmoke
      ? undefined
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command, agent }),
        },
  );
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      if (!chunk.startsWith('data: ')) continue;
      const raw = chunk.slice(6).trim();
      if (!raw || raw === '[DONE]') continue;
      try {
        const parsed = JSON.parse(raw) as { line?: string; text?: string };
        onLine(parsed.line ?? parsed.text ?? raw);
      } catch {
        onLine(raw);
      }
    }
  }
}
