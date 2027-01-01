import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  attachRunToGoal,
  attachRunToSpace,
  getRunSummaries,
  listChatMessages,
  listRecentChatMessages,
  recordChatMessage,
} from '@/lib/invicta/hub';
import { getInvictaAccess } from '@/lib/invicta/access';
import { warmCustomerPoolOnArrival } from '@/lib/invicta/customer-pool-warmup';
import { directInvictaJob, resumeWaitingInvictaJobs } from '@/lib/invicta/direct-job';
import type { DirectInvictaJobResult } from '@/lib/invicta/direct-job';
import {
  answerInvictaChatMessage,
  streamInvictaChatMessage,
  type InvictaChatAnswer,
  type InvictaChatAttachmentContext,
  type InvictaChatMode,
} from '@/lib/invicta/chat-answer';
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

/**
 * The submission receipt for a directed job, in the customer's words:
 * the job's own goal, its plan, where it runs, and what it cost. The
 * outcome message that follows when the job settles is recorded by
 * the drain (lib/invicta/job-outcome.ts).
 */
function jobReceiptBody(result: Extract<DirectInvictaJobResult, { ok: true }>): string {
  const steps = result.plan.steps.map((step) => step.title).join(' \u2192 ');
  const where = result.target.repo
    ? `It runs in your repository ${result.target.repo}.`
    : result.kind === 'browser'
      ? 'It runs in Invicta\u2019s isolated browser.'
      : 'It runs in your Invicta workspace — no connection needed.';
  const charge =
    result.creditCost > 0
      ? `${result.creditCost} credits charged${typeof result.creditBalance === 'number' ? ` — ${result.creditBalance} left` : ''}.`
      : 'No credits charged.';
  const state =
    result.plan.status === 'done'
      ? 'already finished'
      : result.plan.status === 'failed'
        ? 'already settled'
        : 'is running';
  return `Job accepted — \u201c${result.plan.goal}\u201d ${state}. Plan: ${steps}. ${where} ${charge} I\u2019ll post the result here when it finishes.`;
}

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

  // Warm-on-arrival (owner ruling, Dec 29, 2026): the thread load is
  // the studio's session start. The studio page already fired a warm
  // on load; this covers direct chat entry (deep links, the installed
  // app) and re-warms a pool that cooled mid-session. Fire-and-forget.
  warmCustomerPoolOnArrival();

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
 * reply's meta. Plain chat also carries the conversation's memory
 * (the thread tail rides as prior turns) and any attachments the
 * composer uploaded (attachmentIds — prepared and moderated by the
 * attachments route); with stream: true the same turn is delivered
 * as SSE deltas with a closing event carrying the recorded reply.
 * With direct === true the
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

  // Warm-on-arrival (owner ruling, Dec 29, 2026): a chat turn is a
  // customer arrival at the pool's work — if the pool cooled since
  // the page loaded, the warm restarts behind this turn instead of
  // the next one paying the full cold load. Fire-and-forget.
  warmCustomerPoolOnArrival();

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

  // Access gate (parity seam, closed Dec 28, 2026): the Studio page
  // walls a shut-down account, and this route now applies the same
  // canonical gate itself instead of relying on the UI. Accounts
  // WITH access — trial, active plan, or purchased-credit standing
  // — chat freely: plain chat is never charged, and an empty work
  // purse never blocks it (work credits gate the Browser only).
  const access = await getInvictaAccess(user.id, db).catch(() => null);
  if (!access?.allowed) {
    return NextResponse.json(
      {
        error: 'INVICTA_ACCESS_REQUIRED',
        message:
          'Your Invicta account is not active right now. Add credits or upgrade to a plan to keep going.',
        upgradeUrl: access?.upgradeUrl ?? null,
      },
      { status: 403 },
    );
  }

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

  // Attachments (gap build-out, Dec 27, 2026): the composer uploads
  // files first (POST /api/apps/invicta/chat/attachments — stored,
  // described/extracted, and moderated there) and sends their ids
  // with the message. Load them, scoped to this customer, BEFORE the
  // message is recorded: an unknown id fails the send cleanly, and
  // the recorded message carries the attachment record in its meta.
  const rawAttachmentIds: unknown = payload?.attachmentIds;
  let attachmentIds: string[] = [];
  if (rawAttachmentIds !== undefined) {
    if (
      !Array.isArray(rawAttachmentIds) ||
      rawAttachmentIds.length > 3 ||
      rawAttachmentIds.some((id) => typeof id !== 'string' || !id)
    ) {
      return NextResponse.json(
        { error: 'Attachments must be a list of at most 3 attachment ids.' },
        { status: 400 },
      );
    }
    attachmentIds = [...new Set(rawAttachmentIds as string[])];
  }
  type AttachmentRow = {
    id: string;
    file_name: string;
    mime_type: string;
    kind: 'image' | 'file';
    context_text: string | null;
    vision_model: string | null;
  };
  let attachmentRows: AttachmentRow[] = [];
  if (attachmentIds.length > 0) {
    const { data: rows } = await db
      .from('invicta_chat_attachments')
      .select('id, file_name, mime_type, kind, context_text, vision_model')
      .eq('user_id', user.id)
      .in('id', attachmentIds);
    const byId = new Map((rows ?? []).map((row) => [row.id as string, row as AttachmentRow]));
    if (attachmentIds.some((id) => !byId.has(id))) {
      return NextResponse.json({ error: 'An attachment could not be found.' }, { status: 400 });
    }
    attachmentRows = attachmentIds.map((id) => byId.get(id) as AttachmentRow);
  }

  // Conversation memory (gap build-out): the thread tail BEFORE this
  // message is recorded — the model receives it as prior turns
  // (chat-answer windows it), so an answer can build on what the
  // customer already said instead of starting cold every time.
  const history =
    payload?.direct === true
      ? []
      : (await listRecentChatMessages(db, user.id)).map((entry) => ({
          role: entry.role,
          body: entry.body,
        }));

  const message = await recordChatMessage(db, user.id, {
    role: 'customer',
    body: text,
    ...(attachmentRows.length > 0
      ? {
          meta: {
            attachments: attachmentRows.map((row) => ({
              id: row.id,
              name: row.file_name,
              kind: row.kind,
              mimeType: row.mime_type,
            })),
          },
        }
      : {}),
  });
  if (attachmentRows.length > 0) {
    await db
      .from('invicta_chat_attachments')
      .update({ message_id: message.id })
      .eq('user_id', user.id)
      .in('id', attachmentIds)
      .then(() => undefined, () => undefined);
  }

  if (payload?.direct !== true) {
    // The mode is the surface's choice — 'general' (the universal
    // chat, default) or 'domain' (the grounded work-surface assistant).
    const mode: InvictaChatMode = payload?.mode === 'domain' ? 'domain' : 'general';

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

    const answerContext = {
      db,
      userId: user.id,
      mode,
      modelId: isInvictaModelId(payload?.model) ? payload.model : null,
      history,
      attachments: attachmentRows.map(
        (row): InvictaChatAttachmentContext => ({
          kind: row.kind,
          name: row.file_name,
          contextText: row.context_text ?? '',
        }),
      ),
    };

    // The outbound side of the moderation seam, shared by the whole-
    // reply and streaming paths: a reply that trips the filter is
    // withheld, replaced, and logged before it is recorded — on the
    // streaming path the recorded reply (this one) is what the
    // client's closing event carries, replacing the provisional text.
    const finalizeReply = async (answer: InvictaChatAnswer) => {
      let body = answer.body;
      let receipt: Record<string, unknown> = { ...answer.receipt };
      if (attachmentRows.length > 0) {
        receipt.attachments = attachmentRows.length;
        const visionModel = attachmentRows.find((row) => row.vision_model)?.vision_model;
        if (visionModel) receipt.visionModel = visionModel;
      }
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
      return recordChatMessage(db, user.id, { role: 'studio', body, meta: receipt });
    };

    // Streaming (gap build-out): the same turn as deltas over SSE,
    // then a closing event with the recorded message + reply — the
    // record stays the source of truth, the stream is its preview.
    if (payload?.stream === true) {
      const encoder = new TextEncoder();
      const eventStream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: unknown) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          };
          let answer: InvictaChatAnswer | null = null;
          try {
            const gen = streamInvictaChatMessage(text.trim(), answerContext);
            let step = await gen.next();
            while (!step.done) {
              send(step.value);
              step = await gen.next();
            }
            answer = step.value;
          } catch {
            answer = null;
          }
          if (!answer) {
            // streamInvictaChatMessage is built never to throw; if
            // the impossible happens, answer whole rather than
            // strand the customer's turn.
            answer = await answerInvictaChatMessage(text.trim(), answerContext).catch(() => null);
          }
          if (!answer) {
            send({ type: 'error', error: 'The reply could not be completed. Please try again.' });
            controller.close();
            return;
          }
          const reply = await finalizeReply(answer);
          send({ type: 'final', message, reply });
          controller.close();
        },
      });
      return new NextResponse(eventStream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    }

    const answer = await answerInvictaChatMessage(text.trim(), answerContext);
    const reply = await finalizeReply(answer);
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

  // The receipt must describe the job that was actually admitted —
  // until Dec 27, 2026 every successful submission was answered with
  // the workspace-inspection sentence ("Workspace verification
  // recorded; no code or model execution…") whatever the job was,
  // which told customers a build had not run while it was in fact
  // admitted (and, in the failed cases Elizabeth screenshotted, left
  // the thread with no truthful word at all). The inspection sentence
  // is now recorded only for the inspection itself; every other job
  // gets its own plan, its own target, and its own charge, and the
  // terminal outcome is posted back by the drain when the job settles
  // (lib/invicta/job-outcome.ts).
  const isInspectionReceipt = result.plan.steps.some(
    (step) => step.runner === 'invicta-workspace-inspection',
  );
  const receipt = await recordChatMessage(db, user.id, {
    role: 'studio',
    body: isInspectionReceipt
      ? 'Workspace verification recorded; no code or model execution and no credits charged.'
      : jobReceiptBody(result),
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
