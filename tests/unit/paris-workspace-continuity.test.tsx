import { Suspense, useState } from 'react';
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
    expect(savedScopes[0]).toBe('dashboard-v1-qa-holder-a');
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
    type('A question I have not sent');
    fireEvent.click(screen.getByRole('button', { name: 'Show my dashboard summary' }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Ask PARIS a question')).toHaveValue('A question I have not sent');
    expect(screen.getByLabelText('Document text')).toHaveValue('Draft notes');
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockClear();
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

it('keeps documents saved from a second legacy tab visible in a fresh tab and reopens both transcripts', async () => {
  const legacyKey = 'elevate:paris:conversation:id:portal:program_holder:qa-holder-a';
  const firstId = 'earlier-first-tab';
  const secondId = 'earlier-second-tab';
  const canonical = 'dashboard-v1-qa-holder-a';
  const byThread = new Map<string, {id: string; title: string; content: string; version: number}[]>();
  byThread.set(secondId, [{ id: '9194acbe-768e-4b29-8bb6-6d9d0a5eec65', title: 'Previous notes', content: 'Original', version: 1 }]);
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'https://example.invalid');
    const thread = url.searchParams.get('conversationId')!;
    if (url.pathname === '/api/ai-chat') return Response.json({ messages: [{role: 'assistant', content: 'History ' + thread}] });
    if (init?.method === 'POST') {
      const data = JSON.parse(String(init.body));
      writes.push(data.conversationId);
      const doc = { id: data.documentId, title: data.title, content: data.content, version: 1 };
      byThread.set(data.conversationId, [doc]);
      return Response.json({ document: doc });
    }
    const records = byThread.get(thread) ?? [];
    const selected = records.find(doc => doc.id === url.searchParams.get('documentId'));
    if (selected) return Response.json({ document: selected, versions: [selected], nextHistoryOffset: null });
    return Response.json({ documents: records, nextOffset: null });
  }));
  sessionStorage.setItem(legacyKey, firstId);
  const first = render(chat());
  await screen.findByText('History ' + firstId);
  first.unmount();
  sessionStorage.setItem(legacyKey, secondId);
  const second = render(chat());
  await screen.findByText('History ' + secondId);
  fireEvent.click(docButton());
  await screen.findByText('No saved documents in this conversation.');
  fireEvent.click(screen.getByRole('button', { name: 'New document' }));
  fireEvent.change(screen.getByLabelText('Document title'), { target: { value: 'Shared notes' } });
  fireEvent.change(screen.getByLabelText('Document text'), { target: { value: 'Saved from tab two' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save document' }));
  await screen.findByText('Saved version 1.');
  expect(writes).toEqual([canonical]);
  second.unmount();
  sessionStorage.clear();
  render(chat());
  await screen.findByText('History ' + firstId);
  fireEvent.click(docButton());
  const shared = await screen.findByRole('option', { name: 'Shared notes' });
  fireEvent.change(screen.getByLabelText('Saved documents'), { target: { value: shared.getAttribute('value') } });
  await screen.findByDisplayValue('Saved from tab two');
  fireEvent.change(screen.getByLabelText('Dashboard conversation'), { target: { value: secondId } });
  await screen.findByText('History ' + secondId);
  expect(screen.queryByText('History ' + firstId)).toBeNull();
  fireEvent.click(screen.getByLabelText('View documents from this earlier conversation'));
  fireEvent.click(docButton());
  const previous = await screen.findByRole('option', { name: 'Previous notes' });
  fireEvent.change(screen.getByLabelText('Saved documents'), { target: { value: previous.getAttribute('value') } });
  expect(await screen.findByDisplayValue('Original')).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
  expect(writes).toEqual([canonical]);
});

it('reopens the explicitly selected dashboard thread and sends only after the restored selection is verified', async () => {
  const legacy = 'previous-session-thread';
  const dashboard = 'dashboard-v1-qa-holder-a';
  const expectedSessionKey = 'elevate:paris:conversation:id:portal:program_holder:qa-holder-a';
  sessionStorage.setItem(expectedSessionKey, legacy);
  const posts: string[] = [];
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)).context.conversationId);
      return Response.json({ reply: 'Continued on the selected thread.' });
    }
    const id = new URL(path, 'https://example.invalid').searchParams.get('conversationId');
    return Response.json({messages: [{role: 'assistant', content: 'History ' + id}]});
  });
  vi.stubGlobal('fetch', fetcher);
  const first = render(chat());
  await screen.findByText('History ' + legacy);
  fireEvent.change(screen.getByLabelText('Dashboard conversation'), {target: {value: dashboard}});
  await screen.findByText('History ' + dashboard);
  first.unmount();
  let authorize!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(resolve => { authorize = resolve; }));
  render(chat());
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('conversationId=' + dashboard);
  expect(screen.queryByText('History ' + dashboard)).toBeNull();
  expect(screen.queryByRole('button', {name: 'Documents'})).toBeNull();
  await act(async () => authorize(Response.json({messages: [{role: 'assistant', content: 'Reopened selected thread'}]})));
  await screen.findByText('Reopened selected thread');
  type('Continue our previous discussion');
  fireEvent.click(sendButton());
  await screen.findByText('Continued on the selected thread.');
  expect(posts).toEqual([dashboard]);
  expect(sessionStorage.getItem(expectedSessionKey)).toBe(legacy);
});

it('returns to a long conversation without losing older visible turns and clears its snapshot on denial', async () => {
  const legacy = 'earlier-long-thread';
  const dashboard = 'dashboard-v1-qa-holder-a';
  sessionStorage.setItem('elevate:paris:conversation:id:portal:program_holder:qa-holder-a', legacy);
  const turns = Array.from({length:40}, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: 'Stored turn ' + (i + 1),
  }));
  let deny = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      turns.push({role: 'user',content: 'Extra question'}, {role: 'assistant', content: 'Extra answer'});
      return Response.json({reply: 'Extra answer'});
    }
    const id = new URL(path, 'https://example.invalid').searchParams.get('conversationId');
    if (id === legacy && deny) return new Response(null, {status: 403});
    return Response.json({messages: id === legacy ? turns.slice(-40) : [{role: 'assistant',content: 'Dashboard history'}]});
  });
  vi.stubGlobal('fetch', fetcher);
  render(chat());
  await screen.findByText('Stored turn 1');
  type('Extra question');
  fireEvent.click(sendButton());
  await screen.findByText('Extra answer');
  const select = (id: string) => fireEvent.change(screen.getByLabelText('Dashboard conversation'), {target: {value:id}});
  select(dashboard);
  await screen.findByText('Dashboard history');
  expect(screen.queryByText('Stored turn 1')).toBeNull();
  select(legacy);
  await screen.findByText('Extra answer');
  expect(screen.getByText('Stored turn 1')).toBeVisible();
  expect(screen.getAllByText('Extra question')).toHaveLength(1);
  select(dashboard);
  await screen.findByText('Dashboard history');
  deny = true;
  select(legacy);
  await screen.findByText(/Your session or workspace changed/);
  expect(screen.queryByText('Stored turn 1')).toBeNull();
  deny = false;
  window.dispatchEvent(new Event('online'));
  await screen.findByText('Extra answer');
  expect(screen.queryByText('Stored turn 1')).toBeNull();
});

it('locks the dirty editor only while an approved command transition is pending', async () => {
  let release!: () => void;
  let ready = false;
  let start!: () => void;
  const gate = new Promise<void>(resolve => { release = () => { ready = true; resolve(); }; });
  function SharedLayout() {
    const [navigated, setNavigated] = useState(false);
    start = () => setNavigated(true);
    if (navigated && !ready) throw gate;
    return chat();
  }
  const router = navigation.useRouter();
  const spy = vi.spyOn(navigation, 'useRouter').mockReturnValue({ ...router, push: () => start() });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json(
    path.includes('/documents') ? { documents: [], nextOffset: null } : { messages: [] }
  )));
  try {
    render(<Suspense fallback="Loading the next route"><SharedLayout /></Suspense>);
    fireEvent.click(await screen.findByRole('button', { name: 'Documents' }));
    await screen.findByText('No saved documents in this conversation.');
    fireEvent.click(screen.getByRole('button', { name: 'New document' }));
    const body = screen.getByLabelText('Document text');
    fireEvent.change(body, { target: { value: 'Original draft' } });
    type('Open my profile');
    fireEvent.click(sendButton());
    expect(confirm).toHaveBeenCalledOnce();
    expect(body).toBeDisabled();
    await act(async () => { release(); });
    expect(screen.getByLabelText('Document text')).toBeEnabled();
    expect(screen.getByLabelText('Document text')).toHaveValue('Original draft');
  } finally {
    spy.mockRestore();
    confirm.mockRestore();
  }
});
