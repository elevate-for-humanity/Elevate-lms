import { PARIS_SYSTEM_IDENTITY, type ParisCapabilityRole } from '../paris-identity';
import { recordParisObservation } from './supervision';
import 'server-only';

import { executeAiTask, type AITask } from '@/lib/ai/execute-ai-task';
import { logger } from '@/lib/logger';
import { executeRegisteredAITool, type AIToolExecutionContext, type AIToolExecutionResult } from '@/lib/ai/tools/executor';
import { getAITool, getAIToolCatalogForPrompt, type AIAgentId } from '@/lib/ai/tools/registry';
import { planAIToolFromCommand } from '@/lib/ai/tools/planner';
import { isUnregisteredInvoiceExecution, requestsOperationalWrite } from '@/lib/ai/command-intent';
import { evaluateExecution } from '@/lib/platform/orchestration/evaluator';
import { communicationsKnowledgeFor } from '@/lib/paris/communications-knowledge';

export type AICommandExecutionContext = Omit<AIToolExecutionContext, 'agent'> & {
  agent: AIAgentId;
  agentLabel?: string;
  agentRole?: string;
  advisoryTask?: AITask;
  commandContext?: Record<string, unknown>;
  approvalGranted?: boolean;
};

export type AICommandExecutionResult = {
  ok: boolean;
  executed: boolean;
  status: 'completed' | 'running' | 'failed' | 'blocked' | 'approval_required' | 'advisory';
  message: string;
  tool?: string;
  risk?: 'low' | 'medium' | 'high' | 'critical';
  provider?: string;
  payload?: unknown;
  traceId?: string | null;
  requiredConfirmation?: string;
  toolRun?: AIToolExecutionResult['toolRun'];
  dispatchDisposition?: 'rejected_before_dispatch';
};

function safeToolData(payload: unknown): string {
  if (payload === null || payload === undefined) return 'No result body.';
  if (typeof payload === 'string') return payload.slice(0, 20_000);
  try {
    return JSON.stringify(payload, null, 2).slice(0, 20_000);
  } catch {
    return String(payload).slice(0, 20_000);
  }
}

function shouldSynthesize(command: string, toolName: string): boolean {
  if (toolName.startsWith('wioa.')) return true;
  return /\b(draft|write|summari[sz]e|narrative|report|analy[sz]e|explain|email|reminder|recommend|what does|tell me)\b/i.test(
    command,
  );
}

async function synthesizeReadResult(
  command: string,
  toolName: string,
  payload: unknown,
  context: AICommandExecutionContext,
): Promise<{ message: string; provider?: string }> {
  const result = await executeAiTask({
    task: context.advisoryTask ?? 'general_chat',
    prompt: [
      PARIS_SYSTEM_IDENTITY,
      'The data below came from an authenticated live platform tool.',
      'Answer only from that data. Do not invent missing records, eligibility, funding decisions, compliance conclusions, or contact information.',
      'If asked to draft an email/reminder, draft it but do not claim it was sent.',
      'If asked for a performance narrative, clearly label it as a draft for staff review.',
      `Admin request:\n${command}`,
      `Live tool: ${toolName}`,
      `Live result:\n${safeToolData(payload)}`,
    ].join('\n\n'),
    context: {
      userId: context.actorId,
      sessionId: context.correlationId ?? undefined,
      skipRAG: true,
    },
    maxTokens: 1800,
    temperature: 0.2,
  });
  return { message: result.content, provider: result.provider };
}

/**
 * Canonical execution entry point for an operational AI command.
 *
 * The command can only mutate the platform when it maps to a registered tool.
 * Unmapped commands are advisory-only and route through executeAiTask().
 */
export async function executeAICommand(
  command: string,
  context: AICommandExecutionContext,
  studioCapability?: ParisCapabilityRole,
): Promise<AICommandExecutionResult> {
  const started = Date.now();
  try {
    // Identity: each lane executes as itself. Only an explicit studio
    // capability override or a genuinely unset agent defaults to PARIS
    // (PARIS=unblock/repair, ELLIE=curriculum, LIZZY=logistics,
    // ZORA=compliance). Previously every caller was rewritten to PARIS,
    // so per-agent tool allowlists/audit never bound ELLIE/LIZZY/ZORA.
    const agent = studioCapability ?? context.agent ?? 'PARIS';
    const result = await executeCombinedCommand(command, {...context, agent, agentLabel: context.agentLabel ?? agent});
    await recordParisObservation({kind:'command',operation:result.tool ?? 'ai.advisory',status:result.status,
      actorId:context.actorId,correlationId:context.correlationId,durationMs:Date.now()-started,
      provider:result.provider,error:result.status === 'approval_required' ? 'approval required' : result.message});
    return result;
  } catch (error) {
    await recordParisObservation({kind:'command',operation:'ai.command',status:'failed',actorId:context.actorId,
      correlationId:context.correlationId,durationMs:Date.now()-started,error});
    throw error;
  }
}

async function executeCombinedCommand(command: string, context: AICommandExecutionContext): Promise<AICommandExecutionResult> {
  if (isUnregisteredInvoiceExecution(command)) {
    return {
      ok: false,
      executed: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      message: `${context.agentLabel ?? context.agent} cannot execute this invoice operation: no registered invoice action is available. No invoice was changed or sent.`,
      traceId: context.correlationId ?? null,
    };
  }
  const plannedTool = planAIToolFromCommand(command, context.commandContext ?? {});

  const tool = plannedTool ? getAITool(plannedTool.name) : null;
  if (requestsOperationalWrite(command) && tool?.classification !== 'write') {
    return {
      ok: false,
      executed: false,
      status: 'blocked',
      dispatchDisposition: 'rejected_before_dispatch',
      message: `${context.agentLabel ?? context.agent} has no registered write action for this request. No work was performed.`,
      traceId: context.correlationId ?? null,
    };
  }

  if (plannedTool) {
    const executionContext: AIToolExecutionContext = {
      ...context,
      confirmationText:
        context.approvalGranted && tool?.approvalRequired
          ? (tool.confirmationPhrase ?? `CONFIRM ${tool.name.toUpperCase()}`)
          : context.confirmationText,
    };
    const toolResult = await executeRegisteredAITool(
      plannedTool.name,
      plannedTool.input,
      executionContext,
    );

    if (toolResult.status === 'approval_required') {
      return {
        ok: false,
        executed: false,
        status: 'approval_required',
        message: `Human approval is required before ${toolResult.tool} can execute.`,
        tool: toolResult.tool,
        risk: toolResult.risk,
        traceId: toolResult.traceId,
        requiredConfirmation: toolResult.requiredConfirmation,
      };
    }

    if (!toolResult.ok) {
      const failedStatus: 'failed' | 'blocked' =
        toolResult.status === 'blocked' ? 'blocked' : 'failed';
      return {
        ok: false,
        executed: false,
        status: failedStatus,
        ...(toolResult.dispatchDisposition ? { dispatchDisposition: toolResult.dispatchDisposition } : {}),
        message: toolResult.error ?? 'Tool execution failed.',
        tool: toolResult.tool,
        risk: toolResult.risk,
        payload: toolResult.payload,
        traceId: toolResult.traceId,
      };
    }

    if (toolResult.status === 'accepted') {
      return {
        ok: true,
        executed: true,
        status: 'running',
        message: `${context.agentLabel ?? context.agent} dispatched ${toolResult.tool}; external execution is still running.`,
        tool: toolResult.tool,
        risk: toolResult.risk,
        payload: toolResult.payload,
        traceId: toolResult.traceId,
      };
    }

    if (toolResult.tool === 'quickbooks.syncPayroll' || toolResult.tool === 'quickbooks.syncExpenses') {
      const verification = evaluateExecution({ tool: toolResult.tool, result: toolResult.payload });
      if (verification.status !== 'PASS') {
        return {
          ok: false,
          executed: true,
          status: 'blocked',
          message: 'QuickBooks returned a lookup result, not a persisted synchronization receipt.',
          tool: toolResult.tool,
          risk: toolResult.risk,
          payload: toolResult.payload,
          traceId: toolResult.traceId,
        };
      }
    }

    let message = `${context.agentLabel ?? context.agent} executed ${toolResult.tool}.`;
    let provider: string | undefined;
    if (toolResult.classification === 'read' && shouldSynthesize(command, toolResult.tool)) {
      try {
        const synthesis = await synthesizeReadResult(
          command,
          toolResult.tool,
          toolResult.payload,
          context,
        );
        message = synthesis.message || message;
        provider = synthesis.provider;
      } catch (error) {
        logger.warn('[ai-command-executor] live-data synthesis failed', {
          tool: toolResult.tool,
          error: String(error),
        });
      }
    }

    return {
      ok: true,
      executed: true,
      status: 'completed',
      message,
      tool: toolResult.tool,
      ...(toolResult.toolRun ? { toolRun: toolResult.toolRun } : {}),
      risk: toolResult.risk,
      provider,
      payload: toolResult.payload,
      traceId: toolResult.traceId,
    };
  }

  const toolCatalog = getAIToolCatalogForPrompt(context.agent);
  const operationalKnowledge =
    context.agent === 'PARIS' ? communicationsKnowledgeFor(command) : null;
  const result = await executeAiTask({
    task: context.advisoryTask ?? 'general_chat',
    prompt: [
      PARIS_SYSTEM_IDENTITY,
      `Current capability: ${context.agentRole ?? 'authorized platform assistance'}.`,
      'You may explain, analyze, draft, or recommend.',
      'Do not claim a business action was executed unless a registered tool actually ran.',
      'Do not invent application status, funding approval, enrollment status, payment status, compliance outcomes, or current system state.',
      `Registered tools currently authorized for this agent:\n${toolCatalog || 'No tools assigned.'}`,
      ...(operationalKnowledge ? [`Approved operational knowledge:\n${operationalKnowledge}`] : []),
      `User command:\n${command}`,
    ].join('\n\n'),
    context: {
      userId: context.actorId,
      sessionId: context.correlationId ?? undefined,
    },
    maxTokens: 1400,
    temperature: 0.2,
  });

  return {
    ok: true,
    executed: false,
    status: 'advisory',
    message: result.content,
    provider: result.provider,
    traceId: context.correlationId ?? null,
  };
}
