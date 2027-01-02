import { randomUUID } from 'node:crypto';
import { ParisAccessDenied, ParisWorkspaceChanged, resolveParisWorkspace, resolveSignedHolderWorkspace } from '@/lib/paris/conversation-subject';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';
import {
  authenticatePartnerPortalGuidance,
  executePortalReadCommand,
} from '@/lib/paris/portal-read-tools';
import {
  buildParisConversationSessionId,
  persistParisExchange,
  loadParisExchange,
  isValidParisConversationId,
  loadParisConversationHistory,
  PARIS_CONVERSATION_CONTEXT_LIMIT,
  PARIS_CONTEXT_CHARS_PER_TURN,
  type ParisConversationSurface,
  type ParisConversationTurn,
} from '@/lib/paris/conversation-memory';
import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { getPortalKeyFromPath } from '@/lib/routing/portal-map';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { VERIFIED_WORKFORCE_FUNDED_PROGRAMS } from '@/lib/programs/funding-registry';
import { refreshSecrets } from '@/lib/secrets';
import { aiChat, aiChatStream } from '@/lib/ai/ai-service';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const maxDuration = 120;

const verifiedFundingList = VERIFIED_WORKFORCE_FUNDED_PROGRAMS.map(
  (program) => `${program.title}: ${program.description}`,
).join('\n- ');

const PARIS_SYSTEM_PROMPT = `${PARIS_SYSTEM_IDENTITY}\n\nYou are PARIS, the AI assistant for ${PLATFORM_DEFAULTS.orgName}.

PUBLIC-SURFACE RULES:
- This is public admissions and career navigation, not an authenticated learner workspace.
- Never promise that training is free, fully funded, guaranteed, or covered at a specific percentage.
- Never claim that a visitor qualifies for WIOA, Workforce Ready Grant, Job Ready Indy, or another funding source. Written authorization from the responsible agency controls funding.
- Never promise enrollment, employment, placement, wages, licensing, exam passage, or credential attainment.
- Direct visitors to the exact program record or application step instead of guessing.

VERIFIED PUBLIC WORKFORCE-FUNDING PROGRAM RECORDS:
- ${verifiedFundingList || 'No program-level public funding records are currently configured.'}

REGISTERED BEAUTY APPRENTICESHIP FACTS — 2Exclusive LLC-S, 2025-IN-132301:
- Barber 0030CB V1: competency-based; 14 Appendix A competencies; 260 RTI hours; 500-hour probation.
- Esthetician 2089CB V1: competency-based; 20 Appendix A competencies; 300 RTI hours; 500-hour probation.
- Nail Tech / Manicurist 2090CB V1: competency-based; 19 Appendix A competencies; 210 RTI hours; 500-hour probation.
- Hair Stylist / Cosmetologist 0096HY V1: hybrid; 2,000–2,500-hour registered term; 154 RTI hours; 500-hour probation.
- 500 hours is probation, not graduation. Do not replace registered apprenticeship requirements with traditional beauty-school hours.
- Indiana examination and licensing are separate from registered-program completion.

CONTACT:
- Phone: ${PLATFORM_DEFAULTS.supportPhone}
- Website: https://${PLATFORM_DEFAULTS.canonicalDomain}

RESPONSE STYLE:
- Answer directly, distinguish verified facts from eligibility screening, stay under 180 words, and provide one official next step.`;

type TrustedLearnerContext = {
  courseId: string;
  courseTitle: string;
  nextLessonTitle: string | null;
  courseProgress: number;
  completedLessons: number;
  totalLessons: number;
};

function learnerSystemPrompt(context: TrustedLearnerContext) {
  return `${PARIS_SYSTEM_IDENTITY}\n\nYou are PARIS, the authenticated learning assistant for ${PLATFORM_DEFAULTS.orgName}.

TRUSTED LEARNER DASHBOARD CONTEXT:
- Current course: ${context.courseTitle}
- Completed lessons: ${context.completedLessons} of ${context.totalLessons}
- Dashboard progress: ${context.courseProgress}%
- Next lesson: ${context.nextLessonTitle || 'No incomplete published lesson is currently available'}

SCOPE AND LEARNER-SAFETY RULES:
- Help the learner understand concepts in the current course, study effectively, navigate the learner portal, and prepare for the next lesson.
- Correlate guidance to the trusted course and progress above. Do not claim access to any other private student information.
- Never complete a graded assignment, quiz, checkpoint, practical artifact, or exam for the learner. Do not provide answer keys or impersonate the learner.
- You may explain concepts, ask guiding questions, create ungraded practice examples, and suggest a study plan.
- Never mark a lesson complete, change progress, certify mastery, or claim that an instructor approved work.
- If the learner asks about an account, grade, payment, accommodation, or enrollment decision, direct them to the appropriate dashboard record or a human staff member rather than guessing.
- Keep answers under 180 words and give one clear next step.`;
}

async function hasAuthenticatedPortalSession(): Promise<boolean> {
  const supabase = await createClient();
  const verifiedSession2 = await getVerifiedUser(supabase);
  const user = verifiedSession2.user;
  return Boolean(user);
}

type ParisMemoryContext = {
  db: Awaited<ReturnType<typeof getAdminClient>>;
  userId: string;
  sessionId: string;
  stored: ParisConversationTurn[] | null;
  question: ParisConversationTurn;
};

function transcriptReadKeys(surface: ParisConversationSurface, conversationId: string, namespace: string, actorId: string) {
  const current = buildParisConversationSessionId(surface, conversationId, namespace);
  // The old learner route always resolved the signed-in actor's own course.
  // Never consult its unscoped namespace for another subject or a portal.
  return surface === 'learner' && namespace === actorId + ':learner'
    ? [current, buildParisConversationSessionId('learner', conversationId)]
    : current;
}

// Workspace authorization is shared by transcript reads, writes and model context.
// The signed-in actor owns storage, including when viewing an authorized preview.
async function resolveParisRequest(
  surface: ParisConversationSurface | null,
  conversationId: unknown,
  question: ParisConversationTurn,
  visibleSubject: unknown,
  page: string,
): Promise<{ memory: ParisMemoryContext | null; learnerContext: TrustedLearnerContext | null; signedHolderPreview?: true }> {
  if (!surface) return { memory: null, learnerContext: null };
  const db = await createClient();
  const verifiedSession = await getVerifiedUser(db);
  const user = verifiedSession.user;
  if (!user) {
    if (surface === 'portal' && getPortalKeyFromPath(page) === 'programholder' && isValidParisConversationId(conversationId)) {
      await resolveSignedHolderWorkspace(visibleSubject);
      return { memory: null, learnerContext: null, signedHolderPreview: true };
    }
    return { memory: null, learnerContext: null };
  }
  const { namespace, learnerContext } = await resolveParisWorkspace(db, user.id, surface, visibleSubject, page);
  if (!isValidParisConversationId(conversationId)) return { memory: null, learnerContext };
  const sessionId = buildParisConversationSessionId(surface, conversationId, namespace);
  // Only history lookup can degrade. Authorization and enrollment errors propagate.
  const storage = await getAdminClient();
  const stored = storage ? await loadParisConversationHistory(storage, user.id, transcriptReadKeys(surface, conversationId, namespace, user.id)).catch(() => null) : null;
  return { memory: { db: storage, userId: user.id, sessionId, stored, question }, learnerContext };
}

const PORTAL_SYSTEM_PROMPT = `${PARIS_SYSTEM_IDENTITY}\n\nYou are PARIS, the authenticated portal assistant for ${PLATFORM_DEFAULTS.orgName}.

REGISTERED BEAUTY APPRENTICESHIP FACTS — 2Exclusive LLC-S, 2025-IN-132301:
- Barber 0030CB V1: competency-based; 14 competencies + 260 RTI; 500-hour probation.
- Esthetician 2089CB V1: competency-based; 20 competencies + 300 RTI; 500-hour probation.
- Nail Tech / Manicurist 2090CB V1: competency-based; 19 competencies + 210 RTI; 500-hour probation.
- Hair Stylist / Cosmetologist 0096HY V1: hybrid; 2,000–2,500-hour term + 154 RTI; 500-hour probation.
- Never call 500 hours graduation. Never substitute traditional school-hour rules for the registered apprenticeship standard.

PORTAL OPERATING RULES:
- For applicant/student counts, pending-hour counts or a dashboard summary, the dedicated record tool answers before you are called. Never invent counts or claim to query records yourself.
- When asked to send, update, approve, enroll, sign or pay, clearly state that you have not performed the action. Draft requested text and link the correct dashboard form for review and submission.
- Help the signed-in user navigate their dashboard, understand required red to-dos, organize onboarding, draft notes and student outreach, and prepare progress updates.
- You may draft or prefill proposed text, checklists, and next steps. Clearly label drafts.
- Never claim you submitted, approved, signed, certified, paid, enrolled, messaged, or changed a record unless a dedicated tool confirms it.
- The human user must review and submit official hours, milestones, compliance records, agreements, certifications, payments, and outbound messages.
- Do not request or expose sensitive student data. Do not guess private information or claim access to dashboard records.
- Keep answers under 180 words and give one clear next step.`;

function getSmartFallback(
  userMessage: string,
  learnerContext?: TrustedLearnerContext | null,
): string {
  if (learnerContext) {
    if (learnerContext.nextLessonTitle) {
      return `Your current course is **${learnerContext.courseTitle}**. You have completed ${learnerContext.completedLessons} of ${learnerContext.totalLessons} published lessons (${learnerContext.courseProgress}%). Your next lesson is **${learnerContext.nextLessonTitle}**. Open it from your learner dashboard. I can help you study the concepts, but I cannot complete graded work for you.`;
    }
    return `Your current course is **${learnerContext.courseTitle}**. No incomplete published lesson is available right now. Check the course record on your learner dashboard or contact your instructor; I will not guess about unpublished content or mark progress for you.`;
  }

  const lower = userMessage.toLowerCase();

  if (lower.includes('program') || lower.includes('course') || lower.includes('training')) {
    return `Elevate publishes career-training pathways across healthcare, skilled trades, beauty and personal services, technology, and business. Requirements, tuition, duration, credentials, and funding status differ by program. Review the exact record at https://${PLATFORM_DEFAULTS.canonicalDomain}/programs.`;
  }

  if (lower.includes('apply') || lower.includes('start') || lower.includes('enroll')) {
    return `Start at https://${PLATFORM_DEFAULTS.canonicalDomain}/apply and choose the exact program and payment or funding pathway you want reviewed. An application is not an enrollment or funding guarantee. For help, call ${PLATFORM_DEFAULTS.supportPhone}.`;
  }

  if (
    lower.includes('free') ||
    lower.includes('cost') ||
    lower.includes('pay') ||
    lower.includes('fund')
  ) {
    const titles = VERIFIED_WORKFORCE_FUNDED_PROGRAMS.map((program) => program.title).join(', ');
    return `Funding is program- and participant-specific and is not guaranteed by the website or application. Elevate's current public funding registry contains: ${titles || 'no published program-level funding records'}. Review https://${PLATFORM_DEFAULTS.canonicalDomain}/funding, then submit the exact program through https://${PLATFORM_DEFAULTS.canonicalDomain}/apply.`;
  }

  if (lower.includes('contact') || lower.includes('call') || lower.includes('human')) {
    return `You can reach us at:

📞 ${PLATFORM_DEFAULTS.supportPhone}
📧 info@${PLATFORM_DEFAULTS.canonicalDomain}
🌐 ${PLATFORM_DEFAULTS.canonicalDomain}

Ask about the exact program so staff can verify the correct requirements.`;
  }

  return `I can help you find the correct program, application, funding guidance, or apprenticeship information. I will not guess about eligibility, funding awards, placement, wages, licensing, or program approvals. Start at https://${PLATFORM_DEFAULTS.canonicalDomain}/programs, or tell me the exact program you are asking about.`;
}

/**
 * Stream a PARIS reply as server-sent events so the LMS chat shows the first
 * words as soon as the model produces them, instead of staring at a spinner
 * for the whole 700-token generation. This is the same envelope the marketing
 * route produces (`data: {"delta": ...}` chunks plus a final
 * `data: {"done": true, ...}` event) and the one ParisChat already parses.
 * The JSON path below stays the default for non-stream clients and for the
 * portal/learner error paths. On model failure the stream ends with the
 * guided-fallback final event, mirroring marketing.
 */
function streamReplyResponse(
  stream: AsyncIterable<string> | null,
  lastUserMessage: string,
  learnerContext?: TrustedLearnerContext | null,
): Response {
  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      if (!stream) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ done: true, mode: 'guided', liveAiAvailable: false, reply: getSmartFallback(lastUserMessage, learnerContext) })}\n\n`,
          ),
        );
        controller.close();
        return;
      }
      let assembled = '';
      try {
        for await (const chunk of stream) {
          if (!chunk) continue;
          assembled += chunk;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta: chunk })}\n\n`));
        }
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ done: true, mode: 'ai', liveAiAvailable: true, reply: assembled })}\n\n`,
          ),
        );
        controller.close();
      } catch (error) {
        logger.error('PARIS stream error', normalizeError(error, 'PARIS stream failed'));
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ done: true, mode: 'guided', liveAiAvailable: false, reply: getSmartFallback(lastUserMessage, learnerContext) })}\n\n`,
          ),
        );
        controller.close();
      }
    },
  });
  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    },
  });
}

async function _POST(req: NextRequest) {
  let learnerRequested = false;
  let portalRequested = false;
  try {
    await refreshSecrets().catch((error) => {
      logger.warn('[ai-chat] Secret refresh failed; checking runtime environment', error);
    });
    const body = await req.json().catch(() => null);

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return NextResponse.json({ error: 'Missing messages array' }, { status: 400 });
    }

    const messages = body.messages.slice(-20).map((item: any) => ({
      role: item.role === 'user' ? 'user' : 'assistant',
      content: String(item.content || '').slice(0, PARIS_CONTEXT_CHARS_PER_TURN),
    }));

    learnerRequested = body.context?.surface === 'learner';
    portalRequested = body.context?.surface === 'portal';
    const question = messages.at(-1);
    if ((learnerRequested || portalRequested) && (question.role !== 'user' || !question.content.trim()))
      return NextResponse.json({ error: 'A current user message is required.' }, { status: 400 });
    const exchangeId = body.context?.exchangeId ?? randomUUID();
    if ((learnerRequested || portalRequested) && !isValidParisConversationId(exchangeId))
      return NextResponse.json({ error: 'Invalid exchange id.' }, { status: 400 });
    const { memory, learnerContext, signedHolderPreview } = await resolveParisRequest(
      learnerRequested ? 'learner' : portalRequested ? 'portal' : null,
      body.context?.conversationId,
      question, body.context?.subjectId, String(body.context?.page || ''),
    );
    if (learnerRequested && !learnerContext) {
      return NextResponse.json({ error: 'Authenticated learner course context is unavailable.' }, { status: 403 });
    }
    if (body.context?.exchangeId && memory?.db && memory.stored !== null) {
      const saved = await loadParisExchange(memory.db, memory.userId, memory.sessionId, exchangeId);
      if (saved.status === 'saved' && saved.question === question.content) {
        return NextResponse.json({ reply: saved.reply, provider: 'conversation-memory' });
      }
      if (saved.status === 'saved' || saved.status === 'conflict') {
        return NextResponse.json({ error: 'This exchange id is already in use.' }, { status: 409 });
      }
    }
    // Persist only this exchange. Browser history may contain expired or
    // locally generated messages and cannot renew their retention.
    const replyWithHistory = async (reply: string, provider: string) => {
      if (!memory) {
        const historyStatus = portalRequested && isValidParisConversationId(body.context?.conversationId) ? 'unavailable' : undefined;
        return NextResponse.json({ reply, provider, historyStatus });
      }
      const result = memory.stored === null || !memory.db
        ? { status: 'unavailable' as const }
        : await persistParisExchange(memory.db, memory.userId, memory.sessionId, exchangeId, memory.question, reply);
      if (result.status === 'conflict') {
        return NextResponse.json({ error: 'This exchange id already belongs to a different message.' }, { status: 409 });
      }
      if (result.status === 'saved') return NextResponse.json({ reply: result.reply, provider });
      return NextResponse.json({ reply, provider, historyStatus: 'unavailable' });
    };
    if (portalRequested) {
      const commandReply = await executePortalReadCommand(
        messages.at(-1)?.content || '',
        String(body.context?.page || ''),
      );
      if (commandReply) {
        return await replyWithHistory(commandReply, 'portal-records');
      }
    }
    if (
      portalRequested &&
      !(await authenticatePartnerPortalGuidance(String(body.context?.page || ''))) &&
      !(await hasAuthenticatedPortalSession())
    ) {
      return NextResponse.json(
        { error: 'Authenticated portal session is unavailable.' },
        { status: 403 },
      );
    }
    const systemPrompt = learnerContext
      ? learnerSystemPrompt(learnerContext)
      : portalRequested
        ? PORTAL_SYSTEM_PROMPT
        : PARIS_SYSTEM_PROMPT;

    // Only the server transcript and current user message enter remembered conversations.
    const modelMessages = memory
      ? [...(memory.stored ?? []), memory.question]
          .slice(-PARIS_CONVERSATION_CONTEXT_LIMIT)
          .map(turn => ({ role: turn.role, content: turn.content.slice(0, PARIS_CONTEXT_CHARS_PER_TURN) }))
      : portalRequested && !signedHolderPreview && isValidParisConversationId(body.context?.conversationId) ? [question] : messages;
    const wantsStream = req.headers.get('accept')?.includes('text/event-stream') ?? false;
    if (wantsStream) {
      return streamReplyResponse(
        aiChatStream({
          actorId: memory?.userId ?? null,
          messages: [{ role: 'system', content: systemPrompt }, ...modelMessages],
          providerPolicy: 'owned-only',
          temperature: 0.25,
          maxTokens: 700,
          signal: AbortSignal.timeout(110_000),
        }),
        messages.slice(-1)?.[0]?.content || '',
        learnerContext,
      );
    }

    try {
      const result = await aiChat({
        actorId: memory?.userId ?? null,
        messages: [{ role: 'system', content: systemPrompt }, ...modelMessages],
        providerPolicy: 'owned-only',
        temperature: 0.25,
        maxTokens: 700,
        signal: AbortSignal.timeout(110_000),
      });
      if (!result.content.trim()) throw new Error('PARIS_EMPTY_REPLY');
      return await replyWithHistory(result.content, result.provider);
    } catch (error) {
      logger.error(
        'PARIS owned inference unavailable',
        normalizeError(error, 'PARIS inference failed'),
      );
      if (learnerRequested || portalRequested) {
        return NextResponse.json(
          {
            error:
              'PARIS language service is unavailable. No message was sent and no record was changed. You can still request assigned record counts or open dashboard pages.',
          },
          { status: 503 },
        );
      }
    }

    const userMessage = messages.slice(-1)?.[0]?.content || '';

    // Use smart fallback
    const fallbackReply = getSmartFallback(userMessage, learnerContext);

    return await replyWithHistory(fallbackReply, 'demo');
  } catch (error) {
    if (error instanceof ParisAccessDenied) return NextResponse.json({error: error.message || 'Portal access is unavailable.'}, {status: 403});
    if (error instanceof ParisWorkspaceChanged) return NextResponse.json({error: error.message, code: 'workspace_changed'}, {status: 409});
    logger.error(
      'Chat API error',
      normalizeError(error, 'Chat API failed'),
      getErrorContext(error),
    );
    if (learnerRequested || portalRequested) {
      return NextResponse.json(
        { error: 'PARIS guidance is temporarily unavailable. No task was completed.' },
        { status: 503 },
      );
    }
    const fallbackReply = `I'm having technical difficulties. Please call ${PLATFORM_DEFAULTS.supportPhone} or visit ${PLATFORM_DEFAULTS.canonicalDomain}/apply to get started!`;
    return NextResponse.json({ reply: fallbackReply, provider: 'demo' });
  }
}

export const POST = withRuntime(withApiAudit('/api/ai-chat', _POST));

/**
 * Return the signed-in user's own stored PARIS conversation turns so the
 * portal chat can restore its history after a reload or remount. The user
 * id is resolved from the session; a conversation id on its own returns
 * nothing for anyone else's rows.
 */
async function _GET(req: NextRequest) {
  const conversationId = req.nextUrl.searchParams.get('conversationId');
  const surfaceParam = req.nextUrl.searchParams.get('surface');
  const exchangeId = req.nextUrl.searchParams.get('exchangeId');
  if (
    (exchangeId !== null && !isValidParisConversationId(exchangeId)) ||
    !isValidParisConversationId(conversationId) ||
    (surfaceParam !== 'learner' && surfaceParam !== 'portal')
  ) {
    return NextResponse.json({ error: 'Invalid conversation request' }, { status: 400 });
  }
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user) {
    return NextResponse.json(
      { error: 'Authenticated session is unavailable.' },
      { status: 401 },
    );
  }
  try {
    const workspace = await resolveParisWorkspace(supabase, user.id, surfaceParam,
      req.nextUrl.searchParams.get('subjectId'), req.nextUrl.searchParams.get('page') || '');
    const readKeys = transcriptReadKeys(surfaceParam, conversationId, workspace.namespace, user.id);
    const storage = await getAdminClient();
    if (!storage) throw new Error('PARIS_TRANSCRIPT_STORAGE_UNAVAILABLE');
    if (exchangeId !== null) {
      const sessionId = buildParisConversationSessionId(
        surfaceParam,
        conversationId,
        workspace.namespace,
      );
      const exchange = await loadParisExchange(storage, user.id, sessionId, exchangeId);
      const headers = { 'Cache-Control': 'private, no-store' };
      if (exchange.status === 'unavailable')
        return NextResponse.json(
          { error: 'Stored reply temporarily unavailable.' },
          { status: 503, headers },
        );
      if (exchange.status === 'conflict')
        return NextResponse.json(
          { error: 'Stored reply is incomplete.' },
          { status: 409, headers },
        );
      if (exchange.status === 'missing')
        return NextResponse.json({ exchangeStatus: 'not_saved', exchangeId }, { headers });
      const messages = await loadParisConversationHistory(storage, user.id, readKeys);
      return NextResponse.json(
        {
          exchangeStatus: 'saved',
          exchangeId,
          reply: exchange.reply,
          question: exchange.question,
          messages,
        },
        { headers },
      );
    }
    const messages = await loadParisConversationHistory(storage, user.id, readKeys);
    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    logger.warn('[PARIS] conversation history verification failed', {
      surface: surfaceParam,
      page: req.nextUrl.searchParams.get('page') || '',
      error: error instanceof Error ? error.message : JSON.stringify(error),
    });
    if (error instanceof ParisAccessDenied) return NextResponse.json({error: error.message || 'Portal access is unavailable.'}, {status: 403});
    if (error instanceof ParisWorkspaceChanged) return NextResponse.json({error: error.message, code: 'workspace_changed'}, {status: 409});
    return NextResponse.json({error: 'Conversation history is temporarily unavailable.'}, {status: 503});
  }
}

export const GET = withRuntime(withApiAudit('/api/ai-chat', _GET));
