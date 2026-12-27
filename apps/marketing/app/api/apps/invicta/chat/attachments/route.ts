import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { aiDescribeImage } from '@/lib/ai/ai-service';
import {
  executePaidInference,
  paidArtifactFingerprint,
  reservePaidInference,
  usageFromChatResult,
} from '@/lib/ai/paid-inference-gateway';
import { computeActualCostMicros } from '@/lib/ai/model-rate-card';
import { MODEL_DEFAULTS } from '@/lib/ai/model-defaults';
import { ensureChatGovernorPolicy } from '@/lib/invicta/chat-answer';
import {
  assessChatText,
  moderationBlockReply,
  type ChatModerationCategory,
} from '@/lib/invicta/chat-moderation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUCKET = 'invicta-chat-attachments';
const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const FILE_MAX_BYTES = 2 * 1024 * 1024;
const FILE_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'log']);
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const BINARY_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const CONTEXT_TEXT_CHARS = 20000;

/**
 * POST / GET / DELETE /api/apps/invicta/chat/attachments
 *
 * File/image input for the customer chat (gap build-out, Dec 27,
 * 2026). An upload is prepared completely before it can ride a chat
 * turn:
 *   - the bytes land in the private invicta-chat-attachments bucket,
 *     under the customer's own prefix, and a ledger row records them
 *     (migration 20261227160000);
 *   - an image is described by the platform's vision model through
 *     the paid-inference governor (operation invicta-chat-vision,
 *     the customer's own Invicta policy) — the description is the
 *     context the chat turn receives, and the serving model is
 *     recorded on the row;
 *   - a document's text is extracted before storage: plain-text
 *     formats are read directly, PDFs go through the platform's own
 *     extraction library (lib/ocr/tesseract-ocr — the same autoExtract
 *     the marketing OCR route and the student document flows run on),
 *     and Word documents through mammoth (the document-intelligence
 *     pattern). A file with no readable text is refused plainly
 *     rather than guessed at;
 *   - BOTH pass through the consumer-chat moderation filter before
 *     the row exists. A blocked upload is refused, logged in
 *     invicta_chat_moderation_events, and nothing is stored — the
 *     moderation seam covers this input path exactly like typed text.
 * GET returns a short-lived signed URL for the customer's own
 * attachment; DELETE removes the object and the row. Every query is
 * scoped to the session user's id — a client-supplied user id is
 * never read or trusted.
 */

async function resolveCustomer() {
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
    } as const;
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return {
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    } as const;
  }
  return { user: { id: user.id, email: user.email } } as const;
}

async function logModerationBlock(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  userId: string,
  category: ChatModerationCategory,
  rule: string | null,
  excerpt: string,
) {
  await db
    .from('invicta_chat_moderation_events')
    .insert({
      user_id: userId,
      direction: 'inbound',
      category,
      rule,
      excerpt: excerpt.slice(0, 200),
    })
    .then(() => undefined, () => undefined);
}

/** Describe an image through the governed vision path. Returns null
 * when vision cannot serve (unconfigured, governor-denied, provider
 * error, no rate on the card) — the upload is then refused plainly,
 * because an image the platform cannot see cannot be moderated or
 * answered about. */
async function describeImageGoverned(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  userId: string,
  dataUrl: string,
): Promise<{ description: string; model: string } | null> {
  const model = process.env.OPENAI_VISION_MODEL || MODEL_DEFAULTS.openaiChat;
  const projected = computeActualCostMicros({
    provider: 'openai',
    model,
    inputTokens: 1200,
    outputTokens: 220,
    latencyMs: 0,
  });
  if (projected === null || projected <= 0) return null;
  const turnId = randomUUID();
  try {
    await ensureChatGovernorPolicy(db, userId).catch(() => undefined);
    const execution = await executePaidInference<string>({
      db,
      authorize: () =>
        reservePaidInference(db, {
          scopeKey: `invicta:${userId}`,
          actorId: userId,
          artifactFingerprint: paidArtifactFingerprint({
            turnId,
            provider: 'openai',
            model,
            operation: 'invicta-chat-vision',
          }),
          idempotencyKey: `invicta-chat-vision:${turnId}`,
          provider: 'openai',
          model,
          operation: 'invicta-chat-vision',
          projectedCostMicros: projected,
        }),
      dispatch: async () => {
        const description = await aiDescribeImage(dataUrl);
        if (!description?.trim()) throw new Error('INVICTA_VISION_EMPTY');
        return description;
      },
      usageOf: usageFromChatResult,
      meterAs: { provider: 'openai', model },
    });
    if (execution.decision !== 'approved' || !execution.value) return null;
    return { description: execution.value, model };
  } catch {
    return null;
  }
}

/** Extract a PDF's text through the platform's own extraction
 * library — the same autoExtract the marketing OCR route runs for
 * enrollment and eligibility documents (pdf-parse for embedded text,
 * OCR fallback for scans). Dynamically imported, like that route, so
 * the extraction stack stays out of the main handler bundle. Returns
 * null when the PDF carries no readable text — the upload is then
 * refused plainly, exactly as the OCR route refuses it. */
async function extractPdfText(bytes: Buffer): Promise<string | null> {
  try {
    const { autoExtract } = await import('@/lib/ocr/tesseract-ocr');
    const result = await autoExtract(bytes, 'application/pdf');
    const text = (result.text ?? '').trim();
    return text ? text : null;
  } catch {
    return null;
  }
}

/** Extract a Word document's text with mammoth — the pattern
 * lib/ai/document-intelligence.ts reads DOCX with. Returns null when
 * the document carries no readable text. */
async function extractDocxText(bytes: Buffer): Promise<string | null> {
  try {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer: bytes });
    const text = (result.value ?? '').trim();
    return text ? text : null;
  } catch {
    return null;
  }
}

/** The stored context cap, shared by every document kind: the first
 * CONTEXT_TEXT_CHARS characters, with the truncation said out loud. */
function capContextText(text: string): string {
  return text.length > CONTEXT_TEXT_CHARS
    ? `${text.slice(0, CONTEXT_TEXT_CHARS)}\n[File truncated at ${CONTEXT_TEXT_CHARS.toLocaleString()} characters]`
    : text;
}

export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Attach a file to upload.' }, { status: 400 });
  }
  const fileName = (file.name || 'attachment').slice(0, 120);
  const extension = (fileName.split('.').pop() || '').toLowerCase();
  const isImage = IMAGE_MIME_TYPES.has(file.type);
  const isPdf = !isImage && (file.type === 'application/pdf' || extension === 'pdf');
  const isDocx =
    !isImage && !isPdf && (file.type === DOCX_MIME_TYPE || extension === 'docx');
  const isDocument = !isImage && !isPdf && !isDocx && FILE_EXTENSIONS.has(extension);
  if (!isImage && !isDocument && !isPdf && !isDocx) {
    return NextResponse.json(
      {
        error:
          'That file type is not supported yet. Attach a PNG, JPEG, WebP or GIF image, or a PDF, Word (.docx), .txt, .md, .csv, .json or .log document.',
      },
      { status: 415 },
    );
  }
  const maxBytes = isImage
    ? IMAGE_MAX_BYTES
    : isPdf || isDocx
      ? BINARY_DOCUMENT_MAX_BYTES
      : FILE_MAX_BYTES;
  if (file.size === 0 || file.size > maxBytes) {
    return NextResponse.json(
      { error: `That file is too large (max ${maxBytes === FILE_MAX_BYTES ? '2 MB' : '10 MB'}).` },
      { status: 413 },
    );
  }
  const mimeType =
    file.type ||
    (isPdf ? 'application/pdf' : isDocx ? DOCX_MIME_TYPE : 'application/octet-stream');

  const db = await requireAdminClient();
  const bytes = Buffer.from(await file.arrayBuffer());

  // Prepare the context BEFORE anything is stored: vision description
  // for an image, extracted text for a document — then moderation.
  let contextText: string;
  let visionModel: string | null = null;
  if (isImage) {
    const dataUrl = `data:${file.type};base64,${bytes.toString('base64')}`;
    const described = await describeImageGoverned(db, user.id, dataUrl);
    if (!described) {
      return NextResponse.json(
        { error: 'The vision model could not read this image right now. Try again in a moment.' },
        { status: 503 },
      );
    }
    contextText = described.description;
    visionModel = described.model;
  } else if (isPdf) {
    const extracted = await extractPdfText(bytes);
    if (!extracted) {
      return NextResponse.json(
        {
          error:
            'No readable text was found in that PDF. If it is a scan, try a clearer copy or a photo of the page.',
        },
        { status: 422 },
      );
    }
    contextText = capContextText(extracted);
  } else if (isDocx) {
    const extracted = await extractDocxText(bytes);
    if (!extracted) {
      return NextResponse.json(
        { error: 'No readable text was found in that Word document.' },
        { status: 422 },
      );
    }
    contextText = capContextText(extracted);
  } else {
    const text = bytes.toString('utf8');
    if (text.includes('\0') || Buffer.from(text, 'utf8').compare(bytes) !== 0) {
      return NextResponse.json(
        { error: 'That document could not be read as text.' },
        { status: 415 },
      );
    }
    contextText = capContextText(text);
  }

  const verdict = assessChatText(contextText);
  if (verdict.blocked && verdict.category) {
    await logModerationBlock(db, user.id, verdict.category, verdict.rule, contextText);
    return NextResponse.json(
      {
        error: moderationBlockReply(verdict.category),
        moderation: { blocked: true, category: verdict.category },
      },
      { status: 422 },
    );
  }

  const safeExtension = extension.replace(/[^a-z0-9]/g, '') || (isImage ? 'img' : 'txt');
  const storagePath = `${user.id}/${randomUUID()}.${safeExtension}`;
  const upload = await db.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: mimeType,
    upsert: false,
  });
  if (upload.error) {
    return NextResponse.json(
      { error: 'The attachment could not be stored. Try again in a moment.' },
      { status: 500 },
    );
  }

  const { data: row, error: insertError } = await db
    .from('invicta_chat_attachments')
    .insert({
      user_id: user.id,
      storage_path: storagePath,
      file_name: fileName,
      mime_type: mimeType,
      size_bytes: file.size,
      kind: isImage ? 'image' : 'file',
      context_text: contextText,
      vision_model: visionModel,
    })
    .select('id, file_name, mime_type, kind')
    .single();
  if (insertError || !row) {
    await db.storage.from(BUCKET).remove([storagePath]).catch(() => undefined);
    return NextResponse.json(
      { error: 'The attachment could not be recorded. Try again in a moment.' },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      attachment: {
        id: row.id,
        name: row.file_name,
        kind: row.kind,
        mimeType: row.mime_type,
      },
    },
    { status: 201 },
  );
}

export async function GET(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Attachment id is required.' }, { status: 400 });

  const db = await requireAdminClient();
  const { data: row } = await db
    .from('invicta_chat_attachments')
    .select('id, file_name, mime_type, kind, storage_path')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!row) return NextResponse.json({ error: 'Attachment not found.' }, { status: 404 });

  const signed = await db.storage.from(BUCKET).createSignedUrl(row.storage_path, 300);
  if (signed.error || !signed.data?.signedUrl) {
    return NextResponse.json({ error: 'The attachment could not be read.' }, { status: 500 });
  }
  return NextResponse.json({
    url: signed.data.signedUrl,
    name: row.file_name,
    kind: row.kind,
    mimeType: row.mime_type,
  });
}

export async function DELETE(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Attachment id is required.' }, { status: 400 });

  const db = await requireAdminClient();
  const { data: row } = await db
    .from('invicta_chat_attachments')
    .select('id, storage_path')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!row) return NextResponse.json({ error: 'Attachment not found.' }, { status: 404 });

  await db.storage.from(BUCKET).remove([row.storage_path]).catch(() => undefined);
  await db.from('invicta_chat_attachments').delete().eq('id', row.id).eq('user_id', user.id);
  return NextResponse.json({ deleted: true });
}
