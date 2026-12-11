import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  useParisReplyRecovery,
  type RecoveryScope,
} from '@/components/paris/useParisReplyRecovery';

const scope: RecoveryScope = {
  surface: 'portal',
  conversationId: 'personal-workspace-v1',
  page: '/account/ai-team',
  subjectId: 'current-workspace',
};
const id = 'exchange-original';
const key = 'paris:pending:portal:current-workspace:personal-workspace-v1';
const transcript = [
  { role: 'user', content: 'My question' },
  { role: 'assistant', content: 'Original reply' },
];
const saved = {
  exchangeId: id,
  exchangeStatus: 'saved',
  question: 'My question',
  reply: 'Original reply',
  messages: transcript,
};
beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('remounts a disconnected request with only an opaque marker and retrieves the exact saved response via GET', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(saved));
  vi.stubGlobal('fetch', fetcher);
  const restore = vi.fn();
  const first = renderHook(() => useParisReplyRecovery(scope, restore));
  act(() => first.result.current.remember(id));
  expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ id, created: expect.any(Number) });
  first.unmount();
  const next = renderHook(() => useParisReplyRecovery(scope, restore));
  await waitFor(() => expect(restore).toHaveBeenCalledWith(transcript));
  expect(next.result.current.status).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0];
  expect(new URL(url, 'https://example.invalid').searchParams.get('exchangeId')).toBe(id);
  expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store' });
});
it('waits for the original in-flight answer to be committed without submitting another prompt', async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ exchangeStatus: 'not_saved', exchangeId: id }))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal('fetch', fetcher);
  const restore = vi.fn();
  const view = renderHook(() => useParisReplyRecovery(scope, restore));
  act(() => view.result.current.remember(id));
  await act(async () => {
    void view.result.current.recover(id);
    await vi.advanceTimersByTimeAsync(1550);
  });
  expect(restore).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET']);
});
it('clears a revoked workspace marker and never restores the previous account transcript', async () => {
  sessionStorage.setItem(key, JSON.stringify({ id, created: Date.now() }));
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const restore = vi.fn();
  renderHook(() => useParisReplyRecovery(scope, restore));
  await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
  expect(restore).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('keeps public and unverified chats free of private resume requests', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useParisReplyRecovery(null, vi.fn()));
  act(() => result.current.remember(id));
  expect(sessionStorage.length).toBe(0);
  expect(fetcher).not.toHaveBeenCalled();
});

it('requires the user to stop recovery before another operation may take its place', () => {
  const restore = vi.fn();
  const { result } = renderHook(() => useParisReplyRecovery(scope, restore));
  act(() => {
    expect(result.current.remember(id)).toBe(true);
    expect(result.current.remember('exchange-second')).toBe(false);
  });
  expect(JSON.parse(sessionStorage.getItem(key)!).id).toBe(id);
  act(() => {
    result.current.stopChecking();
    expect(result.current.remember('exchange-second')).toBe(true);
  });
  expect(JSON.parse(sessionStorage.getItem(key)!).id).toBe('exchange-second');
});

it('shares one pending recovery read between automatic resume, repeated triggers and equivalent scopes', async () => {
  sessionStorage.setItem(key, JSON.stringify({ id, created: Date.now() }));
  let resolveResponse!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { resolveResponse = resolve; });
  const fetcher = vi.fn(() => response);
  vi.stubGlobal('fetch', fetcher);
  const restore = vi.fn();
  const view = renderHook(({ current }) => useParisReplyRecovery(current, restore), { initialProps: { current: scope } });
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  act(() => { void view.result.current.recover(id); });
  view.rerender({ current: { ...scope } });
  act(() => { void view.result.current.recover(id); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { resolveResponse(Response.json(saved)); });
  expect(restore).toHaveBeenCalledExactlyOnceWith(transcript);
  expect(sessionStorage.getItem(key)).toBeNull();
});

it('ignores an old workspace response arriving after a scope change', async () => {
  sessionStorage.setItem(key, JSON.stringify({ id, created: Date.now() }));
  let finish!: (response: Response) => void;
  const fetcher = vi.fn((_url: string, _options: RequestInit) => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const restore = vi.fn();
  const view = renderHook(({ current }) => useParisReplyRecovery(current, restore), { initialProps: { current: scope } });
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  view.rerender({ current: { ...scope, subjectId: 'another-workspace' } });
  expect(fetcher.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => { finish(Response.json(saved)); });
  expect(restore).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(key)).not.toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
});
