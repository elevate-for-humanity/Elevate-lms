// @vitest-environment node
import { logger } from '@/lib/logger';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/apps/lms/app/api/ai-chat/documents/route';
import { GET as adminGet, POST as adminPost } from '@/apps/admin/app/api/ai-chat/documents/route';
import { ParisAccessDenied, ParisWorkspaceChanged } from '@/lib/paris/conversation-subject';
const m = vi.hoisted(() => ({
  user: vi.fn(),
  workspace: vi.fn(),
  storage: vi.fn(),
  bucket: vi.fn(),
  list: vi.fn(),
  upload: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: m.limit }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_p: string, h: unknown) => h }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: m.user } }),
}));
vi.mock('@/lib/supabase/admin', () => ({ getAdminClient: m.storage }));
vi.mock('@/lib/paris/conversation-subject', () => ({
  resolveParisWorkspace: m.workspace,
  ParisAccessDenied: class extends Error {},
  ParisWorkspaceChanged: class extends Error {},
}));
const scope = {
  surface: 'learner',
  conversationId: 'session-12345',
  subjectId: 'verified-learner',
  page: '/learner/dashboard',
};
const payload = {
  ...scope,
  documentId: 'ba4f1a00-3ed9-48c0-9ef6-d0e8ac9ee0e2',
  expectedVersion: 0,
  title: 'Study notes',
  content: 'Unpublished content',
};
const base = 'https://lms.example.test/api/ai-chat/documents';
const get = (s = scope) => new NextRequest(base + '?' + new URLSearchParams(s));
const post = (body: unknown, header = 'application/json') =>
  new NextRequest(base, {
    method: 'POST',
    headers: { 'content-type': header },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.resetAllMocks();
  m.user.mockResolvedValue({ data: { user: { id: 'signed-actor' } } });
  m.workspace.mockResolvedValue({ namespace: 'actual-workspace' });
  m.storage.mockResolvedValue({ storage: { from: m.bucket } });
  m.bucket.mockReturnValue({ list: m.list, upload: m.upload });
  m.list.mockResolvedValue({ data: [], error: null });
  m.upload.mockResolvedValue({ error: null });
});

it('uses the same authenticated handlers on both mounted applications', () => {
  expect(adminGet).toBe(GET);
  expect(adminPost).toBe(POST);
});
it('requires login and workspace assurance before opening service-role storage', async () => {
  m.user.mockResolvedValueOnce({ data: { user: null } });
  expect((await GET(get())).status).toBe(401);
  m.workspace.mockRejectedValueOnce(new ParisAccessDenied());
  expect((await POST(post(payload))).status).toBe(403);
  m.workspace.mockRejectedValueOnce(new ParisWorkspaceChanged());
  expect((await GET(get())).status).toBe(409);
  expect(m.storage).not.toHaveBeenCalled();
});
it('validates scope, inputs, request size, and content type before writing', async () => {
  expect((await POST(post({ ...payload, surface: 'public' }))).status).toBe(400);
  expect((await POST(post({ ...payload, documentId: '../../elsewhere' }))).status).toBe(400);
  expect((await POST(post(payload, 'text/plain'))).status).toBe(415);
  expect((await POST(post({ ...payload, content: 'x'.repeat(200_005) }))).status).toBe(413);
  expect(m.storage).not.toHaveBeenCalled();
});
it('binds the creation to the server actor/workspace and omits object paths from the returned receipt', async () => {
  const res = await POST(
    post({
      ...payload,
      userId: 'forged',
      namespace: 'forged',
      storagePath: 'workbooks/student.pdf',
    }),
  );
  expect(m.workspace).toHaveBeenCalledWith(
    expect.anything(),
    'signed-actor',
    'learner',
    'verified-learner',
    '/learner/dashboard',
  );
  expect(m.upload.mock.calls[0][0]).toMatch(
    /^paris-chat-documents\/[0-9a-f]{64}\/ba4f1a00-3ed9-48c0-9ef6-d0e8ac9ee0e2\/000000001\.json$/,
  );
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  expect(res.status).toBe(201);
  const result = await res.json();
  expect(result.document.content).toBe(payload.content);
  expect(JSON.stringify(result)).not.toMatch(/storagePath|paris-chat-documents|forged/);
});
it('fails closed during storage outages instead of returning an empty document inventory', async () => {
  const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
  m.list.mockResolvedValueOnce({ error: { statusCode: '503', message: 'database or storage detail' } });
  const res = await GET(get());
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain('database or storage detail');
  expect(logged).toHaveBeenCalledWith('PARIS document request unavailable', expect.any(Error),
    { operation: 'list_documents', upstreamStatus: 503, method: 'GET' });
  expect(JSON.stringify(logged.mock.calls)).not.toContain('database or storage detail');
  logged.mockRestore();
});
