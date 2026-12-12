// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { conversationDocuments, revisionInput } from '@/lib/paris/conversation-documents';

const id = '6a830332-2a54-4632-9e74-a7d21dae2e65';
function fixture() {
  const data = new Map<string, string>();
  const list = vi.fn(
    async (
      folder: string,
      options: { offset: number; limit: number; sortBy: { order: string } },
    ) => {
      const names = [
        ...new Set(
          [...data.keys()]
            .filter((k) => k.startsWith(folder + '/'))
            .map((k) => k.slice(folder.length + 1).split('/')[0]),
        ),
      ].sort();
      if (options.sortBy.order === 'desc') names.reverse();
      return {
        data: names
          .slice(options.offset, options.offset + options.limit)
          .map((name) => ({ name, created_at: '2026-01-01T00:00:00Z' })),
        error: null,
      };
    },
  );
  const upload = vi.fn(async (key: string, bytes: Buffer, options: { upsert: boolean }) => {
    expect(options.upsert).toBe(false);
    if (data.has(key)) return { error: { statusCode: '409' } };
    data.set(key, bytes.toString());
    return { error: null };
  });
  const download = vi.fn(async (key: string) =>
    data.has(key)
      ? { data: new Blob([data.get(key)!]), error: null }
      : { data: null, error: { code: 'NoSuchKey' } },
  );
  const db = {
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe('documents');
        return { list, upload, download };
      },
    },
  } as unknown as SupabaseClient;
  const scope = (actor = 'actor', session = 'paris:learner:subject-A:session-A') =>
    conversationDocuments(db, actor, session);
  return { scope, data, list, upload, download };
}
const save = (expectedVersion: number, content: string, documentId = id) =>
  revisionInput({ documentId, title: 'Notes', content, expectedVersion });

it('stores immutable versions, restores an older version as a new revision, and lists only summaries', async () => {
  const { scope, data } = fixture();
  const docs = scope();
  const first = await docs.append(save(0, 'Original'));
  await docs.append(save(1, 'Edited'));
  const historical = await docs.detail(id, 1, 0);
  expect(historical.document).toEqual(first.document);
  expect(historical.versions.map((v) => v.version)).toEqual([2, 1]);
  await docs.append(save(2, historical.document.content));
  expect((await docs.detail(id, undefined, 0)).document).toMatchObject({
    content: 'Original',
    version: 3,
  });
  expect((await docs.list(0)).documents).toEqual([
    expect.objectContaining({ id, title: 'Notes', version: 3 }),
  ]);
  expect((await docs.list(0)).documents[0]).not.toHaveProperty('content');
  expect([...data.keys()]).toHaveLength(3);
  expect(
    [...data.keys()].every(
      (path) => path.startsWith('paris-chat-documents/') && !path.includes('subject-A'),
    ),
  ).toBe(true);
});

it('makes duplicate retries idempotent and conflicting concurrent saves have one winner', async () => {
  const { scope, data } = fixture();
  const docs = scope();
  const first = await docs.append(save(0, 'base'));
  expect(await docs.append(save(0, 'base'))).toEqual({ document: first.document, replayed: true });
  const concurrent = await Promise.allSettled([
    docs.append(save(1, 'A')),
    docs.append(save(1, 'B')),
  ]);
  expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(concurrent.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { status: 409 },
  });
  expect(data.size).toBe(2);
  await expect(docs.append(save(21, 'skipped'))).rejects.toMatchObject({ status: 409 });
});

it('isolates the same document and conversation identifier across actors and verified workspace scopes', async () => {
  const { scope } = fixture();
  await scope().append(save(0, 'private'));
  for (const isolated of [
    scope('other'),
    scope('actor', 'paris:learner:subject-B:session-A'),
    scope('actor', 'paris:portal:subject-A:session-A'),
  ]) {
    expect((await isolated.list(0)).documents).toEqual([]);
    await expect(isolated.detail(id, 1, 0)).rejects.toMatchObject({ status: 404 });
    await expect(isolated.append(save(1, 'replace'))).rejects.toMatchObject({ status: 404 });
  }
  expect((await scope().detail(id, 1, 0)).document.content).toBe('private');
});

it('paginates folders and history without changing the current document returned', async () => {
  const { scope } = fixture();
  const docs = scope();
  for (let n = 0; n < 21; n++) await docs.append(save(0, 'content', randomUUID()));
  const page = await docs.list(0);
  expect(page.documents).toHaveLength(20);
  expect(page.nextOffset).toBe(20);
  expect((await docs.list(20)).documents).toHaveLength(1);
  for (let n = 0; n < 51; n++) await docs.append(save(n, 'text ' + n));
  const page2 = await docs.detail(id, undefined, 50);
  expect(page2.document.version).toBe(51);
  expect(page2.versions.map((v) => v.version)).toEqual([1]);
  expect((await docs.detail(id, undefined, 0)).nextHistoryOffset).toBe(50);
});

it('distinguishes a storage failure from absence and validates untrusted document paths and content', async () => {
  const { scope, upload } = fixture();
  upload.mockResolvedValueOnce({ error: { statusCode: '503' } });
  await expect(scope().append(save(0, 'text'))).rejects.toMatchObject({ operation: 'write_revision', upstreamStatus: 503 });
  for (const candidate of [
    { documentId: '../private' },
    { content: ' ' },
    { expectedVersion: -1 },
    { content: 'x'.repeat(32_001) },
  ])
    expect(() =>
      revisionInput({ documentId: id, expectedVersion: 0, title: 't', content: 't', ...candidate }),
    ).toThrow();
});
