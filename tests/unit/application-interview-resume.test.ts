import { interviewSession } from '@/lib/paris/admissions/interview-response';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/apps/marketing/app/api/paris/application-interview/route';

const service = vi.hoisted(() => ({
  getUser: vi.fn(),
  createProject: vi.fn(),
  loadProject: vi.fn(),
  loadLatestProject: vi.fn(),
  listMessages: vi.fn(),
  listEvents: vi.fn(),
  appendMessage: vi.fn(),
  recordEvent: vi.fn(),
  updateMetadata: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: service.getUser } }),
}));
vi.mock('@/lib/agentic/project-service', () => ({
  createAgenticProject: service.createProject,
  loadAgenticProject: service.loadProject,
  loadLatestAgenticProjectForUser: service.loadLatestProject,
  listAgenticMessages: service.listMessages,
  listAgenticEvents: service.listEvents,
  appendAgenticMessage: service.appendMessage,
  recordAgenticEvent: service.recordEvent,
  updateAgenticProjectMetadata: service.updateMetadata,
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

// Dec 31, 2026 sweep fix: a COMPLETED anonymous interview must never be
// auto-resumed into a fresh visitor's browser. The resume cookie lives 30
// days, so a completed QA test conversation (synthetic "PRUEBA Test"
// fixture) was served at 100% / 18-of-18 to the next visitor on the same
// browser as if it were their own application. The state below mirrors
// that fixture: every required answer present, critical answers confirmed.
const completedAnswers = {
  firstName: 'PRUEBA',
  lastName: 'Test',
  dateOfBirth: '01/01/1990',
  email: 'prueba-test@example.com',
  phone: '317-555-0100',
  address: '123 Prueba Street',
  city: 'Indianapolis',
  state: 'Indiana',
  zipCode: '46204',
  program: 'HVAC',
  goals: 'Work in HVAC',
  fundingSource: 'not_sure',
  employmentStatus: 'unemployed',
  highestEducation: 'High school diploma',
  idType: 'drivers_license',
  idState: 'Indiana',
  idExpiration: '2030-01-31',
  applicationCertification: 'yes',
};
const completedProject = {
  id: '11111111-2222-3333-4444-555555555555',
  locale: 'es',
  metadata: {
    applicationInterviewState: {
      locale: 'es',
      answers: completedAnswers,
      confirmed: Object.keys(completedAnswers),
      pendingConfirmation: null,
      lastQuestionField: 'applicationCertification',
    },
  },
};
const resumeCookie = 'paris_application_resume=11111111-2222-3333-4444-555555555555.resume-token-for-test-1234567890';

function anonymousWithCookie(headers?: Record<string, string>) {
  service.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError' } });
  service.loadProject.mockResolvedValue(completedProject);
  return headers;
}

it('does not resume a completed anonymous interview from the resume cookie', async () => {
  anonymousWithCookie();
  const response = await GET(new NextRequest(url, { headers: { cookie: resumeCookie } }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ ok: false, error: 'No resumable application interview found' });
  // The completed conversation is never even read for display.
  expect(service.listMessages).not.toHaveBeenCalled();
  // And the stale cookie is cleared so the browser stops offering it.
  expect(response.headers.get('set-cookie') || '').toContain('paris_application_resume=');
  expect(response.headers.get('set-cookie') || '').toMatch(/Max-Age=0/i);
});

it('starts a fresh interview instead of returning a completed one on start', async () => {
  anonymousWithCookie();
  service.createProject.mockResolvedValue({
    project: { id: 'fresh-interview', locale: 'en', metadata: {} },
    resumeToken: 'fresh-resume-token-1234567890',
  });
  service.appendMessage.mockResolvedValue(undefined);
  service.recordEvent.mockResolvedValue(undefined);
  service.listMessages.mockResolvedValue([]);
  service.listEvents.mockResolvedValue([]);
  const response = await POST(new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: resumeCookie },
    body: JSON.stringify({ action: 'start', locale: 'en' }),
  }));
  expect(response.status).toBe(200);
  expect(service.createProject).toHaveBeenCalled();
  expect(interviewSession.parse(await response.json()).projectId).toBe('fresh-interview');
});

it('still resumes an in-progress anonymous interview from the resume cookie', async () => {
  service.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError' } });
  service.loadProject.mockResolvedValue({ id: completedProject.id, locale: 'en', metadata: {} });
  service.listMessages.mockResolvedValue([]);
  service.listEvents.mockResolvedValue([]);
  const response = await GET(new NextRequest(url, { headers: { cookie: resumeCookie } }));
  expect(response.status).toBe(200);
  expect(interviewSession.parse(await response.json()).projectId).toBe(completedProject.id);
});
