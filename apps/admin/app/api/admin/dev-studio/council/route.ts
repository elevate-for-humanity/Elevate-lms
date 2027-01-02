import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { getAiCharterContext } from '@/lib/devstudio/platform-control-plane';
import { getRAGContext } from '@/lib/platform/rag';
import { hydrateProcessEnv } from '@/lib/secrets';
import { COUNCIL_BRIEF_MAX_LENGTH, CouncilSynthesisError, getElevateCouncilAvailability, runElevateCouncil } from '@/lib/ai/elevate-council';
import { randomUUID } from 'node:crypto';
import { recordCouncilFailure, type CouncilFailureStage } from '@/lib/ai/council-diagnostics';
import { isOwnedStudioProviderRequest } from '@/lib/devstudio/owned-provider-policy';
import { isOwnedTeamReviewRequest } from '@/lib/devstudio/owned-team-intent';
import { admitStudioTeamReview } from '@/lib/devstudio/studio-team-review-admission';
import { requireAdminClient } from '@/lib/supabase/admin';
import type { ChatMessage } from '@/lib/ai/types';

export const maxDuration = 300;

const sharedJob = z.object({
  mode: z.literal('collaborative'),
  taskBrief: z.string().trim().min(1).max(COUNCIL_BRIEF_MAX_LENGTH),
  requestId: z.string().uuid(),
}).strict();

function privateMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(message => {
    // A caller-supplied system message cannot change the server's instructions.
    if (message?.role !== 'user' && message?.role !== 'assistant') return [];
    const content = typeof message.content === 'string' ? message.content.trim() : '';
    return content ? [{ role: message.role, content: content.slice(0, 30_000) }] : [];
  });
}

const systemPrompt = [
  'You are the Elevate AI Council for production engineering and workforce-platform operations.',
  'Use the supplied evidence. Identify missing verification. Never invent tests, deployments, approvals, credentials, or live observations.',
].join('\n');

async function _POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireDevStudio(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  if (!isOwnedStudioProviderRequest(body?.provider)) {
    return NextResponse.json({ error: 'Studio Council uses Elevate-owned inference.' }, { status: 403 });
  }
  const parsedId = z.string().uuid().safeParse(body?.requestId);
  const correlationId = parsedId.success ? parsedId.data : randomUUID();
  let stage: CouncilFailureStage = 'configuration';
  try {
    await hydrateProcessEnv();
    let options: Parameters<typeof runElevateCouncil>[0];
    if (body?.mode === 'collaborative') {
      const parsed = sharedJob.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: 'Provide a shareable brief of up to 8,000 characters and a valid job ID.' }, { status: 400 });
      }
      const { taskBrief, requestId } = parsed.data;
      options = {
        messages: [{ role: 'user', content: taskBrief }],
        systemPrompt,
        collaboration: { actorId: auth.userId, taskBrief, requestId },
        signal: req.signal,
      };
    } else {
      const messages = privateMessages(body?.messages);
      const lastUserMessage = [...messages].reverse().find(message => message.role === 'user');
      if ((body?.mode && body.mode !== 'owned-only') || !lastUserMessage) {
        return NextResponse.json({ error: 'Provide a conversation containing a user message.' }, { status: 400 });
      }
      if (isOwnedTeamReviewRequest(lastUserMessage.content)) {
        const submissionId = body?.teamReviewSubmissionId === undefined ? randomUUID() : body.teamReviewSubmissionId;
        const admitted = await admitStudioTeamReview(req, await requireAdminClient(), {
          actorId: auth.userId,
          conversationId: body?.conversationId,
          submissionId,
          brief: lastUserMessage.content,
        });
        if (admitted instanceof Response) return admitted;
        const { runId, review } = admitted;
        return NextResponse.json({
          runId, teamReviewSubmissionId: submissionId, message: review.content, provider: review.roles.length ? 'elevate' : null,
          model: review.synthesisModel ?? null, contributors: review.roles,
          contributionCount: review.roles.length, degraded: !review.complete,
          availability: getElevateCouncilAvailability(),
        }, { headers: { 'Cache-Control': 'private, no-store' } });
      }
      const context = typeof body.context === 'string' ? body.context.slice(0, 20_000) : '';
      const { maxTokens, temperature } = body;
      stage = 'context';
      const ragContext = await getRAGContext(lastUserMessage.content, { providerPolicy: 'owned-only' });
      options = {
        messages: context ? [...messages, { role: 'user', content: context }] : messages,
        systemPrompt: [systemPrompt, getAiCharterContext(), ragContext].filter(Boolean).join('\n\n'),
        actorId: auth.userId,
        maxTokens: typeof maxTokens === 'number' ? Math.min(Math.max(maxTokens, 512), 4096) : undefined,
        temperature: typeof temperature === 'number' ? Math.min(Math.max(temperature, 0), 1) : undefined,
        signal: req.signal,
      };
    }
    stage = 'synthesis';
    const result = await runElevateCouncil(options);
    return NextResponse.json({
      message: result.content,
      provider: result.provider,
      model: result.model,
      contributors: result.contributors,
      degraded: result.degraded,
      availability: getElevateCouncilAvailability(),
      contributionCount: result.contributions.length,
      mode: result.mode,
      collaborationStatus: result.collaborationStatus,
      outcomes: result.outcomes,
      requestId: options.collaboration?.requestId,
    });
  } catch (error) {
    recordCouncilFailure(stage, correlationId, 'elevate', error instanceof CouncilSynthesisError ? error.cause : error);
    if (error instanceof CouncilSynthesisError) {
      const contributors = error.outcomes.filter(outcome => outcome.status === 'fulfilled').map(outcome => outcome.provider);
      return NextResponse.json({
        error: error.message, synthesisStatus: 'failed', outcomes: error.outcomes,
        contributors, contributionCount: contributors.length, requestId: body?.requestId,
      }, { status: 503 });
    }
    return NextResponse.json({ error: 'The Council review could not finish. Retry the same job to check its status.', requestId: correlationId }, { status: 503 });
  }
}

export const POST = withApiAudit('/api/admin/dev-studio/council', _POST, { skip_body: true });
