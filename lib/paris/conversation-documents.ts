import 'server-only';
import { parisDocumentFolder } from './conversation-storage-keys.mjs';
import type { SupabaseClient } from '@supabase/supabase-js';

const DOC_ID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const REVISION_FILE = /^(\d{9})\.json$/;
const MAX_VERSION = 999_999_999;
const PAGE_SIZE = 20;
const HISTORY_SIZE = 50;

export type ParisDocument = {
  id: string;
  title: string;
  content: string;
  version: number;
  updatedAt: string;
};
export class DocumentRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type StorageOperation = 'list_documents' | 'list_revisions' | 'read_revision' | 'decode_revision' | 'write_revision';

export class ParisDocumentStorageError extends Error {
  readonly upstreamStatus?: number;

  constructor(readonly operation: StorageOperation, upstream?: unknown) {
    super('PARIS document storage failed: ' + operation);
    if (upstream && typeof upstream === 'object') {
      const response = upstream as { statusCode?: string | number; status?: string | number };
      const value = String(response.statusCode ?? response.status ?? '');
      if (/^[45]\d\d$/.test(value)) this.upstreamStatus = Number(value);
    }
  }
}

export function validDocumentId(value: unknown): value is string {
  return typeof value === 'string' && DOC_ID.test(value);
}

export function revisionInput(input: Record<string, unknown>) {
  const { documentId, title, content, expectedVersion } = input;
  if (
    !validDocumentId(documentId) ||
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0 ||
    expectedVersion >= MAX_VERSION ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 160 ||
    typeof content !== 'string' ||
    !content.trim() ||
    content.length > 32_000
  ) {
    throw new DocumentRequestError(
      400,
      'Provide a document ID, current version, title (1–160 characters) and text (1–32,000 characters).',
    );
  }
  return { documentId, expectedVersion, title: title.trim(), content };
}

function fileName(version: number) {
  return String(version).padStart(9, '0') + '.json';
}
type RevisionFile = { name: string; created_at: string };
function versionOf(file: RevisionFile) {
  return Number(file.name.slice(0, 9));
}

function notFound(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: number; statusCode?: string; code?: string; message?: string };
  return (
    e.status === 404 ||
    e.statusCode === '404' ||
    e.code === 'NoSuchKey' ||
    e.message === 'Object not found'
  );
}

function duplicate(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: number; statusCode?: string; code?: string; message?: string };
  return (
    e.status === 409 ||
    e.statusCode === '409' ||
    e.code === 'Duplicate' ||
    e.code === 'ResourceAlreadyExists' ||
    e.message === 'The resource already exists'
  );
}

// The reserved prefix is outside user-writable UUID folders. No client path, storage URL,
// actor id or namespace is accepted by the controller. Only the scoped API can append.
export function conversationDocuments(db: SupabaseClient, actorId: string, sessionId: string) {
  const store = db.storage.from('documents');
  const folder = parisDocumentFolder(actorId, sessionId);

  async function revisionFiles(id: string, limit: number, offset = 0) {
    const { data, error } = await store.list(folder + '/' + id, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'desc' },
    });
    if (error || !data) throw new ParisDocumentStorageError('list_revisions', error);
    if (data.some((file) => !REVISION_FILE.test(file.name)))
      throw new ParisDocumentStorageError('list_revisions');
    return data;
  }

  async function read(id: string, version: number): Promise<ParisDocument> {
    const path = [folder, id, fileName(version)].join('/');
    const { data, error } = await store.download(path);
    if (notFound(error)) throw new DocumentRequestError(404, 'Document revision not found.');
    if (error || !data) throw new ParisDocumentStorageError('read_revision', error);
    let value;
    try { value = JSON.parse(await data.text()); }
    catch { throw new ParisDocumentStorageError('decode_revision'); }
    if (
      !value ||
      value.id !== id ||
      value.version !== version ||
      typeof value.title !== 'string' ||
      typeof value.content !== 'string' ||
      typeof value.updatedAt !== 'string'
    )
      throw new ParisDocumentStorageError('decode_revision');
    return value;
  }

  async function list(offset: number) {
    const { data, error } = await store.list(folder, {
      offset,
      limit: PAGE_SIZE + 1,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error || !data) throw new ParisDocumentStorageError('list_documents', error);
    const documents: Omit<ParisDocument, 'content'>[] = [];
    const directories = data.slice(0, PAGE_SIZE);
    for (let start = 0; start < directories.length; start += 4) {
      const batch = await Promise.all(
        directories.slice(start, start + 4).map(async ({ name }) => {
          if (!validDocumentId(name)) throw new ParisDocumentStorageError('list_documents');
          const [latest] = await revisionFiles(name, 1);
          if (!latest) throw new ParisDocumentStorageError('list_revisions');
          const { id, title, updatedAt, version } = await read(name, versionOf(latest));
          return { id, title, updatedAt, version };
        }),
      );
      documents.push(...batch);
    }
    return { documents, nextOffset: data.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
  }

  async function detail(id: string, version: number | undefined, offset: number) {
    const files = await revisionFiles(id, HISTORY_SIZE + 1, offset);
    const head = offset ? (await revisionFiles(id, 1))[0] : files[0];
    if (!head) throw new DocumentRequestError(404, 'Document not found.');
    return {
      document: await read(id, version ?? versionOf(head)),
      versions: files
        .slice(0, HISTORY_SIZE)
        .map((file) => ({ version: versionOf(file), updatedAt: file.created_at })),
      nextHistoryOffset: files.length > HISTORY_SIZE ? offset + HISTORY_SIZE : null,
    };
  }

  async function append(input: ReturnType<typeof revisionInput>) {
    const { documentId: id, expectedVersion, title, content } = input;
    const version = expectedVersion + 1;
    async function replay() {
      const existing = await read(id, version);
      if (existing.title === title && existing.content === content)
        return { document: existing, replayed: true };
      throw new DocumentRequestError(
        409,
        'This document has a newer revision. Reload it before saving your changes.',
      );
    }
    const latest = (await revisionFiles(id, 1))[0];
    const headVersion = latest ? versionOf(latest) : 0;
    if (headVersion > expectedVersion) return replay();
    if (headVersion < expectedVersion)
      throw new DocumentRequestError(
        headVersion ? 409 : 404,
        headVersion ? 'Document version does not match.' : 'Document not found.',
      );
    const document: ParisDocument = {
      id,
      title,
      content,
      version,
      updatedAt: new Date().toISOString(),
    };
    // A single create-only object is the commit. Concurrent writers contend for exactly the same key.
    const { error } = await store.upload(
      [folder, id, fileName(version)].join('/'),
      Buffer.from(JSON.stringify(document)),
      {
        contentType: 'application/json',
        upsert: false,
        cacheControl: '0',
      },
    );
    if (duplicate(error)) return replay();
    if (error) throw new ParisDocumentStorageError('write_revision', error);
    return { document, replayed: false };
  }

  return { list, detail, append };
}
