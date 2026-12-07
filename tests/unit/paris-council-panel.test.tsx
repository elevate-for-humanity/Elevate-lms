import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ParisCouncilPanel from '@/components/studio/ParisCouncilPanel';

const brief = 'Compare these public outlines.';
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function submit() {
  fireEvent.change(screen.getByRole('textbox', { name: 'Shareable task brief' }), { target: { value: brief } });
  fireEvent.click(screen.getByRole('button', { name: 'Share brief and request review' }));
}

it('uses one explicit brief, accurately shows participation and hands its synthesis to the current draft only on request', async () => {
  const onDraft = vi.fn();
  const request = vi.fn(async (_, init) => {
    const posted = JSON.parse(init.body);
    return { ok: true, json: async () => ({
      mode: 'collaborative', requestId: posted.requestId, collaborationStatus: 'single-advisor',
      model: 'owned-engine', provider: 'elevate', contributors: ['openai'], message: 'Check competency alignment.',
      outcomes: [
        { provider: 'openai', role: 'Approach', status: 'fulfilled' },
        { provider: 'gemini', role: 'Cross-check', status: 'approval_required' },
      ],
    }) };
  });
  vi.stubGlobal('fetch', request);
  render(<ParisCouncilPanel expanded onDraft={onDraft} />);
  expect(request).not.toHaveBeenCalled();
  submit();
  expect(await screen.findByRole('heading', { name: 'One reviewer contributed' })).toBeVisible();
  expect(screen.getByText(/approval required/)).toBeVisible();
  const payload = JSON.parse(request.mock.calls[0][1].body);
  expect(payload).toEqual({ mode: 'collaborative', taskBrief: brief, requestId: expect.any(String) });
  expect(onDraft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add review to PARIS draft' }));
  expect(onDraft.mock.calls[0][0]).toContain(brief);
  expect(onDraft.mock.calls[0][0]).toContain('Check competency alignment.');
  expect(onDraft.mock.calls[0][0]).toContain(payload.requestId);
  expect(request).toHaveBeenCalledOnce();
  cleanup();
  render(<ParisCouncilPanel expanded onDraft={vi.fn()} />);
  submit();
  expect(await screen.findByRole('heading', { name: 'One reviewer contributed' })).toBeVisible();
  expect(JSON.parse(request.mock.calls[1][1].body).requestId).not.toEqual(payload.requestId);
});
it('reuses the same job ID after an interrupted response, including after reloading the panel', async () => {
  const request = vi.fn(async (_url, _options) => ({ ok: false, status: 503, json: async () => ({ error: 'Review interrupted' }) }));
  vi.stubGlobal('fetch', request);
  const first = render(<ParisCouncilPanel expanded onDraft={vi.fn()} />);
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('Review interrupted');
  const original = JSON.parse(request.mock.calls[0][1].body);
  first.unmount();
  render(<ParisCouncilPanel expanded onDraft={vi.fn()} />);
  submit();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual(original);
  expect(sessionStorage.getItem('paris.council.last-job.v1')).not.toContain(brief);
});

it('shows verified participation without offering a handoff when synthesis failed', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => ({
    ok: false, status: 503, json: async () => ({
      requestId: JSON.parse(init.body).requestId, synthesisStatus: 'failed', error: 'Owned synthesis unavailable',
      outcomes: [{ provider: 'openai', role: 'Review', status: 'fulfilled' }],
    }),
  })));
  render(<ParisCouncilPanel expanded onDraft={vi.fn()} />);
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('Owned synthesis unavailable');
  expect(screen.getByRole('list', { name: 'Reviewer participation' })).toHaveTextContent('openai');
  expect(screen.queryByRole('button', { name: 'Add review to PARIS draft' })).toBeNull();
});
