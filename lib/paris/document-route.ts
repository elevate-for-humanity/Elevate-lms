import 'server-only';
import type { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { buildParisConversationSessionId, isValidParisConversationId } from './conversation-memory';
import {
  ParisAccessDenied,
  ParisWorkspaceChanged,
  resolveParisWorkspace,
} from './conversation-subject';
import {
  conversationDocuments,
  DocumentRequestError,
  ParisDocumentStorageError,
  revisionInput,
  validDocumentId,
} from './conversation-documents';

const MAX_BODY_BYTES = 200_000;
const response = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

function numeric(value: unknown, name: string, minimum: number) {
  if (typeof value !== 'string' || !/^\d{1,9}$/.test(value) || Number(value) < minimum)
    throw new DocumentRequestError(400, 'Invalid ' + name + '.');
  return Number(value);
}

async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    throw new DocumentRequestError(415, 'A JSON document is required.');
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES)
    throw new DocumentRequestError(413, 'Document payload is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new DocumentRequestError(400, 'A document body is required.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new DocumentRequestError(413, 'Document payload is too large.');
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new DocumentRequestError(400, 'Invalid document JSON.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new DocumentRequestError(400, 'Invalid document body.');
  return value;
}

async function handle(request: NextRequest) {
  const limit = await applyRateLimit(request, 'api');
  if (limit) return limit;
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return response({ error: 'Sign in to access PARIS documents.' }, 401);
    const write = request.method === 'POST';
    const input: Record<string, unknown> = write
      ? await readBody(request)
      : Object.fromEntries(request.nextUrl.searchParams);
    const { surface, conversationId, documentId, subjectId, page } = input;
    if (
      (surface !== 'learner' && surface !== 'portal') ||
      !isValidParisConversationId(conversationId) ||
      typeof page !== 'string' ||
      !page.startsWith('/') ||
      page.startsWith('//') ||
      page.length > 2048 ||
      (subjectId != null && (typeof subjectId !== 'string' || subjectId.length > 256))
    ) {
      throw new DocumentRequestError(400, 'Invalid conversation workspace.');
    }
    const revision = write ? revisionInput(input) : null;
    if (documentId !== undefined && !validDocumentId(documentId))
      throw new DocumentRequestError(400, 'Invalid document ID.');
    const version =
      input.version == null ? undefined : numeric(input.version, 'document version', 1);
    const offset = input.offset == null ? 0 : numeric(input.offset, 'offset', 0);
    const historyOffset =
      input.historyOffset == null ? 0 : numeric(input.historyOffset, 'history offset', 0);

    const { namespace } = await resolveParisWorkspace(db, user.id, surface, subjectId, page);
    const storage = await getAdminClient();
    if (!storage) throw new Error('Document storage unavailable');
    const documents = conversationDocuments(
      storage,
      user.id,
      buildParisConversationSessionId(surface, conversationId, namespace),
    );
    if (revision) {
      const saved = await documents.append(revision);
      return response(saved, saved.replayed ? 200 : 201);
    }
    if (validDocumentId(documentId))
      return response(await documents.detail(documentId, version, historyOffset));
    return response(await documents.list(offset));
  } catch (error) {
    if (error instanceof DocumentRequestError)
      return response({ error: error.message }, error.status);
    if (error instanceof ParisAccessDenied)
      return response({ error: 'Access to this workspace was denied.' }, 403);
    if (error instanceof ParisWorkspaceChanged)
      return response(
        { code: 'workspace_changed', error: 'The workspace changed. Reopen PARIS in the current dashboard.' },
        409,
      );
    const failure = error instanceof ParisDocumentStorageError ? error : new Error('PARIS document request unavailable');
    logger.error('PARIS document request unavailable', failure, {
      operation: error instanceof ParisDocumentStorageError ? error.operation : 'authorize_or_access',
      upstreamStatus: error instanceof ParisDocumentStorageError ? error.upstreamStatus : undefined,
      method: request.method,
    });
    return response(
      {
        error:
          'PARIS document storage is temporarily unavailable. Retry with the same document and version.',
      },
      503,
    );
  }
}

export const handleParisDocumentRequest = withApiAudit('/api/ai-chat/documents', handle, { skip_body: true });
