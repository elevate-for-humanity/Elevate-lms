import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParisApplicationWorkspace from '@/apps/marketing/app/apply/student/interview/ParisApplicationWorkspace';

vi.mock('next/link', () => ({
  default: ({children,href,className}: {children:ReactNode;href:string;className?:string}) => (
    <a href={href} className={className} data-next-client-route="true">{children}</a>
  ),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ play: vi.fn(), stop: vi.fn() }),
}));
vi.mock('@/apps/marketing/app/apply/student/interview/ApplicationDocumentsPanel', () => ({
  default: ({ locale }: { locale: string }) => (
    <section aria-label="Session document panel">{locale}</section>
  ),
}));
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('application document session lifecycle', () => {
  it('waits for interview initialization before mounting document requests', async () => {
    let finishStart!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finishStart = resolve;
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: false, error: 'No resumable application interview found' }),
      })
      .mockReturnValueOnce(pending);
    vi.stubGlobal('fetch', fetch);
    render(<ParisApplicationWorkspace programs={[]} />);
    // Dec 18, 2026: a new interview no longer auto-starts in English. The
    // applicant first picks a language at the top of the interview; only
    // that choice fires the start request.
    const startButton = await screen.findByRole('button', { name: 'Continue in English' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/paris/application-interview', {
      cache: 'no-store',
      // The workspace bounds the resume request with a 15s timeout signal
      // (ParisApplicationWorkspace); the ordering contract this test guards
      // is unchanged.
      signal: expect.any(AbortSignal),
    });
    fireEvent.click(startButton);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/paris/application-interview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'start', locale: 'en' }),
      }),
    );
    expect(
      screen.queryByRole('region', { name: 'Session document panel' }),
    ).not.toBeInTheDocument();
    finishStart({
      ok: true,
      json: async () => ({
        ok: true,
        projectId: 'session-1',
        state: { locale: 'en', answers: { program: 'barber-apprenticeship' }, confirmed: ['program'] },
        progress: {
          percent: 0,
          required: ['applicationCertification'],
          complete: [],
          missing: ['applicationCertification'],
        },
        nextQuestion: {
          field: 'firstName',
          prompt: 'Your first name?',
          required: true,
          critical: true,
        },
        readyForSubmission: false,
        applicationPayload: null,
        messages: [],
        events: [],
      }),
    });
    expect(await screen.findByRole('region', { name: 'Session document panel' })).toHaveTextContent(
      'en',
    );
    expect(screen.getByText('Application certification')).toBeInTheDocument();
    expect(screen.queryByText('applicationCertification')).not.toBeInTheDocument();
  });
  it('does not mount document requests when session initialization fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: 'No resumable application interview found' }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: async () => ({ ok: false, error: 'Unable to initialize interview' }),
        }),
    );
    render(<ParisApplicationWorkspace programs={[]} />);
    // The start now happens from the language gate (Dec 18, 2026).
    fireEvent.click(await screen.findByRole('button', { name: 'Continue in English' }));
    expect(await screen.findByText('Unable to initialize interview')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Session document panel' }),
    ).not.toBeInTheDocument();
  });
  it('does not replace an existing interview or mount document requests when resume is unavailable', async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, error: 'Temporarily unavailable' }),
    });
    vi.stubGlobal('fetch', fetch);
    render(<ParisApplicationWorkspace programs={[]} initialProgram="barber-apprenticeship" paymentPreference="plan" fundingPreference="workone" />);
    expect(screen.getByRole('link', { name: 'Continue with the standard application / Continuar con la solicitud estándar' })).toHaveAttribute(
      'href', '/apply/student/form?program=barber-apprenticeship&intent=inquiry&payment=plan&funding=workone',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to resume the application interview');
  expect(screen.getByRole('link', {name:'Continue with the standard application / Continuar con la solicitud estándar'})).not.toHaveAttribute('data-next-client-route');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Continue with the standard application / Continuar con la solicitud estándar' })).toHaveAttribute(
      'href', '/apply/student/form?program=barber-apprenticeship&intent=inquiry&payment=plan&funding=workone',
    );
    expect(screen.queryByRole('region', { name: 'Session document panel' })).not.toBeInTheDocument();
  });
});

it.each([
  ['a generic failure', { ok: false, error: 'Temporarily unavailable' }],
  ['an incomplete session', { ok: true, projectId: 'existing' }],
])('keeps standard intake usable without replacing the interview for %s returned with HTTP 200', async (_name, body) => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
  vi.stubGlobal('fetch', fetch);
  render(<ParisApplicationWorkspace programs={[]} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to resume the application interview');
  expect(screen.getByRole('link', {name:'Continue with the standard application / Continuar con la solicitud estándar'})).not.toHaveAttribute('data-next-client-route');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Continue with the standard application / Continuar con la solicitud estándar' })).toHaveAttribute(
    'href', '/apply/student/form?intent=inquiry',
  );
});

it.each([
  ['transport error', () => Promise.reject(new TypeError('Load failed'))],
  ['unreadable body', async () => ({
    ok: true,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input'); },
  })],
])('preserves the existing interview and intake fallback after a resume %s', async (_name, reply) => {
  const fetch = vi.fn(reply);
  vi.stubGlobal('fetch', fetch);
  render(<ParisApplicationWorkspace programs={[]} initialProgram="barber-apprenticeship" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to resume the application interview');
  expect(screen.getByRole('link', {name:'Continue with the standard application / Continuar con la solicitud estándar'})).not.toHaveAttribute('data-next-client-route');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Continue with the standard application / Continuar con la solicitud estándar' })).toHaveAttribute(
    'href', '/apply/student/form?program=barber-apprenticeship&intent=inquiry',
  );
  expect(screen.queryByRole('region', { name: 'Session document panel' })).not.toBeInTheDocument();
});

it('can resume and start only after a confirmed absence even without AbortSignal.timeout', async () => {
  vi.stubGlobal('AbortSignal', {});
  const fetch = vi.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: false, error: 'No resumable application interview found' }),
    })
    .mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: 'Unable to initialize interview' }),
    });
  vi.stubGlobal('fetch', fetch);
  render(<ParisApplicationWorkspace programs={[]} />);
  // Dec 18, 2026 design: after a confirmed absence the applicant picks a
  // language first; the start POST fires only on that choice, still with
  // no AbortSignal.timeout anywhere in the deadline path.
  fireEvent.click(await screen.findByRole('button', { name: /Continue in English/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to initialize interview');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
  expect(fetch.mock.calls[1][1]).toEqual(expect.objectContaining({
    method: 'POST',
    signal: expect.objectContaining({ aborted: false }),
    body: JSON.stringify({ action: 'start', locale: 'en' }),
  }));
});

it('aborts an unread response body at the resume deadline without starting a replacement', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async (_url: string, init: RequestInit) => ({
    ok: true,
    json: () => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }),
  }));
  vi.stubGlobal('fetch', fetch);
  render(<ParisApplicationWorkspace programs={[]} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to resume the application interview');
  expect(fetch).toHaveBeenCalledTimes(1);
});
