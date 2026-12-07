import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as navigation from 'next/navigation';
import ParisChat from '@/components/paris/ParisChat';

vi.mock('@/components/voice/useNaturalVoice', () => ({ useNaturalVoice: () => ({}) }));
const chat = () => (
  <ParisChat surface="portal" portalRole="program_holder" subjectId="qa-holder-a" />
);
const sendButton = () => screen.getByRole('button', { name: 'Send message' });
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText('Ask PARIS a question'), { target: { value } });
const docButton = () => screen.getByRole('button', { name: 'Documents' });
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
});

it.each([false, true])(
  'opens the same saved document in a fresh tab including an authorized legacy dashboard (%s)',
  async (legacy) => {
    if (legacy)
      sessionStorage.setItem(
        'elevate:paris:conversation:id:portal:program_holder:qa-holder-a',
        'previous-session-thread',
      );
    const documents = new Map<string, object>();
    const savedScopes: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, opts?: RequestInit) => {
        const url = new URL(input, 'https://example.invalid');
        if (url.pathname === '/api/ai-chat') return Response.json({ messages: [] });
        if (opts?.method === 'POST') {
          const data = JSON.parse(String(opts.body));
          const doc = {
            id: data.documentId,
            title: data.title,
            content: data.content,
            version: 1,
            updatedAt: '2026-12-07',
          };
          documents.set(data.conversationId, doc);
          return Response.json({ document: doc });
        }
        const scope = url.searchParams.get('conversationId')!;
        savedScopes.push(scope);
        return Response.json({
          documents: documents.has(scope) ? [documents.get(scope)] : [],
          nextOffset: null,
        });
      }),
    );
    const first = render(chat());
    fireEvent.click(await screen.findByRole('button', { name: 'Documents' }));
    await screen.findByText('No saved documents in this conversation.');
    fireEvent.click(screen.getByRole('button', { name: 'New document' }));
    fireEvent.change(screen.getByLabelText('Document title'), {
      target: { value: 'Interview notes' },
    });
    fireEvent.change(screen.getByLabelText('Document text'), {
      target: { value: 'Confirmed next appointment' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }));
    await screen.findByText('Saved version 1.');
    first.unmount();
    sessionStorage.clear();
    if (!legacy) localStorage.clear();
    render(chat());
    fireEvent.click(await screen.findByRole('button', { name: 'Documents' }));
    await screen.findByRole('option', { name: 'Interview notes' });
    expect(savedScopes).toEqual([savedScopes[0], savedScopes[0]]);
    if (legacy) expect(savedScopes[0]).toBe('previous-session-thread');
  },
);

it('keeps a second question in the composer while the original reply is being recovered', async () => {
  let finish!: (response: Response) => void;
  let exchange = '';
  let posts = 0;
  const fetcher = vi.fn(async (input: string, opts?: RequestInit) => {
    if (opts?.method === 'POST') {
      posts++;
      if (posts === 1) {
        exchange = JSON.parse(String(opts.body)).context.exchangeId;
        throw new Error('connection dropped');
      }
      return Response.json({ reply: 'Second answer' });
    }
    if (new URL(input, 'https://example.invalid').searchParams.has('exchangeId'))
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    return Response.json({ messages: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  render(chat());
  await screen.findByRole('button', { name: 'Documents' });
  type('First question');
  fireEvent.click(sendButton());
  await screen.findByText('Checking for your saved reply…', { exact: false });
  type('Second question');
  fireEvent.keyDown(screen.getByLabelText('Ask PARIS a question'), { key: 'Enter' });
  expect(posts).toBe(1);
  expect((screen.getByLabelText('Ask PARIS a question') as HTMLTextAreaElement).value).toBe(
    'Second question',
  );
  await act(async () => {
    finish(
      Response.json({
        exchangeId: exchange,
        exchangeStatus: 'saved',
        question: 'First question',
        reply: 'Original answer',
        messages: [
          { role: 'user', content: 'First question' },
          { role: 'assistant', content: 'Original answer' },
        ],
      }),
    );
  });
  await screen.findByText('Original answer');
  fireEvent.click(sendButton());
  await screen.findByText('Second answer');
  expect(posts).toBe(2);
  expect(screen.getByText('Second question')).toBeTruthy();
});

it('offers a successful answer to the editor and excludes a subsequent model error', async () => {
  let attempt = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, opts?: RequestInit) => {
      if (opts?.method === 'POST')
        return ++attempt === 1
          ? Response.json({ reply: 'Original live answer' })
          : Response.json({ error: 'The model could not answer.' }, { status: 503 });
      return Response.json(
        input.includes('/documents') ? { documents: [], nextOffset: null } : { messages: [] },
      );
    }),
  );
  render(chat());
  await screen.findByRole('button', { name: 'Documents' });
  type('Question one');
  fireEvent.click(sendButton());
  await screen.findByText('Original live answer');
  fireEvent.click(docButton());
  await screen.findByText('No saved documents in this conversation.');
  fireEvent.click(screen.getByRole('button', { name: 'New document' }));
  expect(screen.getByRole('button', { name: 'Review latest PARIS reply' })).toBeTruthy();
  type('Question two');
  fireEvent.click(sendButton());
  await screen.findByText('The model could not answer.');
  expect(screen.queryByRole('button', { name: 'Review latest PARIS reply' })).toBeNull();
});

it('bounds initial transcript retries, then restores the workspace on a manual retry without sending a prompt', async () => {
  vi.useFakeTimers();
  let healthy = false;
  let requests = 0;
  const fetcher = vi.fn(async () => {
    requests++;
    return healthy
      ? Response.json({ messages: [] })
      : Response.json({ error: 'unavailable' }, { status: 503 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(chat());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  const attempts = requests;
  expect(attempts).toBeGreaterThanOrEqual(3);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(requests).toBe(attempts);
  expect(screen.queryByRole('button', { name: 'Documents' })).toBeNull();
  type('Hold my question');
  expect(sendButton().hasAttribute('disabled')).toBe(true);
  healthy = true;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading conversation' }));
  });
  expect(docButton()).toBeTruthy();
  expect(sendButton().hasAttribute('disabled')).toBe(false);
});

it('keeps an unverified workspace closed after an explicit access denial', async () => {
  const fetcher = vi.fn(async (_url: string, _options?: RequestInit) =>
    Response.json({ error: 'Verify your account' }, { status: 403 }),
  );
  vi.stubGlobal('fetch', fetcher);
  render(chat());
  await screen.findByText(
    'Your session or workspace changed. Reopen PARIS in your current account.',
  );
  type('A private question');
  expect(sendButton().hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Documents' })).toBeNull();
  fireEvent.keyDown(screen.getByLabelText('Ask PARIS a question'), { key: 'Enter' });
  expect(fetcher.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

it('preserves the command and draft when navigation is declined and prompts once when accepted', async () => {
  const events = new EventTarget();
  vi.stubGlobal('navigation', events);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const push = vi.fn((href: string) => {
    const event = Object.assign(new Event('navigate', { cancelable: true }), {
      destination: { url: new URL(href, location.href).href, sameDocument: true },
    });
    expect(events.dispatchEvent(event)).toBe(true);
  });
  const router = navigation.useRouter();
  const useRouter = vi.spyOn(navigation, 'useRouter').mockReturnValue({ ...router, push });
  const fetcher = vi.fn(async (input: string) => Response.json(
    input.includes('/documents') ? { documents: [], nextOffset: null } : { messages: [] },
  ));
  vi.stubGlobal('fetch', fetcher);
  try {
    render(chat());
    fireEvent.click(await screen.findByRole('button', { name: 'Documents' }));
    await screen.findByText('No saved documents in this conversation.');
    fireEvent.click(screen.getByRole('button', { name: 'New document' }));
    fireEvent.change(screen.getByLabelText('Document text'), { target: { value: 'Draft notes' } });
    const command = 'Open my profile';
    type(command);
    fireEvent.click(sendButton());
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Ask PARIS a question')).toHaveValue(command);
    expect(screen.getByLabelText('Document text')).toHaveValue('Draft notes');
    expect(screen.queryByText('Opening your profile.')).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    fireEvent.click(sendButton());
    expect(push).toHaveBeenCalledExactlyOnceWith('/account/profile');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    confirm.mockRestore();
    useRouter.mockRestore();
  }
});
