import { interviewSession } from '@/lib/paris/admissions/interview-response';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/apps/marketing/app/api/paris/application-interview/route';

const service = vi.hoisted(() => ({
  getUser: vi.fn(),
  createProject: vi.fn(),
  loadLatestProject: vi.fn(),
  listMessages: vi.fn(),
  listEvents: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: service.getUser } }),
}));
vi.mock('@/lib/agentic/project-service', () => ({
  createAgenticProject: service.createProject,
  loadLatestAgenticProjectForUser: service.loadLatestProject,
  listAgenticMessages: service.listMessages,
  listAgenticEvents: service.listEvents,
}));
const url = 'https://example.test/api/paris/application-interview';
beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

it('allows fresh anonymous intake when the auth provider reports no session', async () => {
  service.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError' } });
  const response = await GET(new NextRequest(url));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ ok: false, error: 'No resumable application interview found' });
  expect(service.loadLatestProject).not.toHaveBeenCalled();
});

it('keeps an auth provider outage from reporting an absent interview or creating a replacement', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  service.getUser.mockResolvedValue({ data: { user: null }, error: new Error('Auth service unavailable') });
  const resume = await GET(new NextRequest(url));
  const start = await POST(new NextRequest(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }),
  }));
  expect(resume.status).toBe(500);
  expect(start.status).toBe(500);
  expect(service.createProject).not.toHaveBeenCalled();
});

it('resumes the saved interview when the user is verified', async () => {
  service.getUser.mockResolvedValue({ data: { user: { id: 'known-applicant' } }, error: null });
  service.loadLatestProject.mockResolvedValue({ id: 'existing-interview', metadata: {}, locale: 'en' });
  service.listMessages.mockResolvedValue([]);
  service.listEvents.mockResolvedValue([]);
  const response = await GET(new NextRequest(url));
  expect(response.status).toBe(200);
  expect(service.loadLatestProject).toHaveBeenCalledWith({ userId: 'known-applicant', targetType: 'application' });
  expect(interviewSession.parse(await response.json()).projectId).toBe('existing-interview');
  expect(service.createProject).not.toHaveBeenCalled();
});
