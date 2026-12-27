import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  attachRunToGoal,
  attachRunToSpace,
  getRunSummaries,
  listChatMessages,
  recordChatMessage,
} from '@/lib/invicta/hub';
import { directInvictaJob, resumeWaitingInvictaJobs } from '@/lib/invicta/direct-job';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';
import { answerInvictaChatMessage } from '@/lib/invicta/chat-answer';
import {
  assessChatText,
  moderationBlockReply,
  MODERATION_OUTBOUND_REPLACEMENT,
  type ChatModerationCategory,
} from '@/lib/invicta/chat-moderation';
import { isInvictaIntensity, isInvictaModelId } from '@/lib/invicta/model-catalog';
import { isInvictaEnvironmentId } from '@/lib/invicta/environments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MESSAGE_LENGTH = 4000;

type AuthedUser = { id: string; email?: string };

/**
 * Shared session resolution for the Invicta customer API, mirroring the
 * jobs route idiom: a provider outage is a 503 (retryable), a missing
 * session is a 401. Every query below is scoped to the returned user's id
 * server-side — a client-supplied user id is never read or trusted.
 */
async function resolveCustomer(): Promise<
  { user: AuthedUser; supabase: Awaited<ReturnType<typeof createClient>> } | { response: NextResponse }
> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  return { user: { id: user.id, email: user.email }, supabase };
}

/**
 * GET /api/apps/invicta/chat
 *
 * The signed-in customer's hub chat thread (oldest first), plus a
 * run-summary map for every job referenced by a message in the thread,
 * so the client can render job cards inline without extra requests.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const messages = await listChatMessages(db, user.id);
  const runIds = [...new Set(messages.map((message) => message.run_id).filter((runId) => Boolean(runId)))];
  const summaries = await getRunSummaries(db, user.id, runIds as string[]);

  return NextResponse.json({ messages, jobs: Object.fromEntries(summaries) });
}

/**
 * POST /api/apps/invicta/chat  { body, direct?, kind?, targetContext?, spaceId?, goalId? }
 *
 * Records the customer's message. With direct !== true the studio also
 * answers the message in the thread (201 { message, reply }) — plain
 * chat is fully usable with no accounts connected, is never charged,
 * and is never answered with a connect demand. Plain chat runs in
 * GENERAL mode by default (the universal assistant; a work surface may
 * pass mode: 'domain' for the grounded assistant), passes through the
 * consumer-chat moderation filter in both directions, and records the
 * turn's serving receipt (mode/provider/model/tier/search) on the
 * reply's meta. With direct === true the
 * message is also dispatched immediately as a job through
 * directInvictaJob, and a studio receipt message is recorded either
 * way: the job summary on success, or the reason on failure (the job
 * error is also returned in the jobError field so the client can
 * surface upgrade / connect actions). A job that needs a workspace
 * connection the customer has not made yet is not refused: it is
 * parked as a waiting job and the receipt carries the point-of-need
 * ask, with the waiting run attached.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  const text = typeof payload?.body === 'string' ? payload.body : '';
  if (!text.trim()) {
    return NextResponse.json({ error: 'Message is empty.' }, { status: 400 });
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  // If the customer's workspace has become ready since a job was
  // parked, pick the waiting jobs up first (best-effort; the resume
  // receipts land in this same thread).
  await resumeWaitingInvictaJobs(db, user.id).catch(() => undefined);

  // The composer's model picker applies to plain chat too: a
  // customer-selected model is validated against the same catalog
  // the jobs route uses, before anything is recorded.
  if (
    payload?.direct !== true &&
    payload?.model !== undefined &&
    !isInvictaModelId(payload.model)
  ) {
    return NextResponse.json({ error: 'Unknown model.' }, { status: 400 });
  }

  const message = await recordChatMessage(db, user.id, { role: 'customer', body: text });

  if (payload?.direct !== true) {
    // The mode is the surface's choice — 'general' (the universal
    // chat, default) or 'domain' (the grounded work-surface assistant).
    const mode = payload?.mode === 'domain' ? 'domain' : 'general';

    // Consumer-chat moderation (Dec 27, 2026): a blocking filter on
    // the chat path. A blocked message is answered in-thread with the
    // reason, and the block is logged (category + rule, excerpt
    // capped) — proportionate, auditable, and the model is never
    // called. Report-AI remains the customer's own reporting path.
    const inbound = assessChatText(text);
    if (inbound.blocked && inbound.category) {
      const category: ChatModerationCategory = inbound.category;
      await db
        .from('invicta_chat_moderation_events')
        .insert({
          user_id: user.id,
          direction: 'inbound',
          category,
          rule: inbound.rule,
          excerpt: text.trim().slice(0, 200),
        })
        .then(() => undefined, () => undefined);
      const reply = await recordChatMessage(db, user.id, {
        role: 'studio',
        body: moderationBlockReply(category),
        meta: { mode, moderation: { blocked: true, direction: 'inbound', category } },
      });
      return NextResponse.json(
        { message, reply, moderation: { blocked: true, category } },
        { status: 201 },
      );
    }

    const answer = await answerInvictaChatMessage(text.trim(), {
      db,
      userId: user.id,
      mode,
      modelId: isInvictaModelId(payload?.model) ? payload.model : null,
    });

    // The same filter guards the outbound side: a reply that trips it
    // is withheld, replaced, and logged.
    let body = answer.body;
    let receipt: Record<string, unknown> = { ...answer.receipt };
    const outbound = assessChatText(body);
    if (outbound.blocked && outbound.category) {
      await db
        .from('invicta_chat_moderation_events')
        .insert({
          user_id: user.id,
          direction: 'outbound',
          category: outbound.category,
          rule: outbound.rule,
          excerpt: body.slice(0, 200),
        })
        .then(() => undefined, () => undefined);
      body = MODERATION_OUTBOUND_REPLACEMENT;
      receipt = {
        ...receipt,
        moderation: { blocked: true, direction: 'outbound', category: outbound.category },
      };
    }

    const reply = await recordChatMessage(db, user.id, {
      role: 'studio',
      body,
      meta: receipt,
    });
    return NextResponse.json({ message, reply }, { status: 201 });
  }

  const rawKind = payload?.kind;
  if (rawKind !== undefined && rawKind !== 'studio' && rawKind !== 'browser') {
    return NextResponse.json({ error: 'Job kind must be "studio" or "browser".' }, { status: 400 });
  }
  const kind: 'studio' | 'browser' = rawKind === 'browser' ? 'browser' : 'studio';
  const targetContext =
    typeof payload?.targetContext === 'string' ? payload.targetContext : undefined;

  // The composer's model/intensity/environment pickers ride along when
  // present — validated against the same catalogs the jobs route uses.
  if (payload?.model !== undefined && !isInvictaModelId(payload.model)) {
    return NextResponse.json({ error: 'Unknown model.' }, { status: 400 });
  }
  if (payload?.intensity !== undefined && !isInvictaIntensity(payload.intensity)) {
    return NextResponse.json({ error: 'Unknown intensity.' }, { status: 400 });
  }
  if (payload?.environment !== undefined && !isInvictaEnvironmentId(payload.environment)) {
    return NextResponse.json({ error: 'Unknown environment.' }, { status: 400 });
  }

  const result = await directInvictaJob(db, user.id, {
    goal: text.trim(),
    kind,
    targetContext,
    model: isInvictaModelId(payload?.model) ? payload.model : null,
    intensity: isInvictaIntensity(payload?.intensity) ? payload.intensity : null,
    environment: isInvictaEnvironmentId(payload?.environment) ? payload.environment : null,
    spaceId: typeof payload?.spaceId === 'string' ? payload.spaceId : null,
    goalId: typeof payload?.goalId === 'string' ? payload.goalId : null,
    requestId: request.headers.get('Idempotency-Key'),
  });

  if (!result.ok) {
    // Extract (not discriminant narrowing): this repo's tsconfig runs
    // with strictNullChecks off, under which `!result.ok` does not
    // narrow the union for property access.
    const failure = result as Extract<DirectInvictaJobResult, { ok: false }>;
    const receipt = await recordChatMessage(db, user.id, {
      role: 'studio',
      body: failure.error,
      runId: failure.waiting ? (failure.runId ?? null) : null,
    });
    return NextResponse.json(
      {
        message,
        receipt,
        job: null,
        jobError: {
          error: failure.error,
          code: failure.code ?? null,
          upgradeUrl: failure.upgradeUrl ?? null,
          connectUrl: failure.connectUrl ?? null,
          waiting: failure.waiting ?? false,
          runId: failure.runId ?? null,
        },
      },
      { status: 201 },
    );
  }

  const receipt = await recordChatMessage(db, user.id, {
    role: 'studio',
    body: 'Workspace verification recorded; no code or model execution and no credits charged.',
    runId: result.runId,
  });

  // The job is already running at this point; attaching it to the
  // requested space / goal is bookkeeping and never fails the request.
  const spaceId = typeof payload?.spaceId === 'string' ? payload.spaceId : '';
  if (spaceId) {
    await attachRunToSpace(db, user.id, spaceId, result.runId).catch(() => undefined);
  }
  const goalId = typeof payload?.goalId === 'string' ? payload.goalId : '';
  if (goalId) {
    await attachRunToGoal(db, user.id, goalId, result.runId).catch(() => undefined);
  }

  return NextResponse.json(
    {
      message,
      receipt,
      job: {
        runId: result.runId,
        kind: result.kind,
        creditCost: result.creditCost,
        creditBalance: result.creditBalance,
        plan: result.plan,
        target: result.target,
      },
    },
    { status: 201 },
  );
}
