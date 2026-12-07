import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ParisChat from '@/components/paris/ParisChat';

vi.mock('@/components/voice/useNaturalVoice', () => ({ useNaturalVoice: () => ({}) }));
it('uses the signed-in workspace conversation across connections and recovers a lost POST response without resending it', async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const oldKey = 'elevate:paris:conversation:id:portal::';
  sessionStorage.setItem(oldKey, 'old-browser-chat');
  const operation = { id: '', posts: 0, requested: [] as URL[], postConversation: '' };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input.toString(), 'https://elevate.invalid');
    if (init?.method === 'POST') {
      const { context } = JSON.parse(String(init.body));
      operation.id = context.exchangeId;
      operation.postConversation = context.conversationId;
      operation.posts++;
      throw new TypeError('Browser connection lost');
    }
    operation.requested.push(url);
    if (!url.searchParams.has('exchangeId')) return Response.json({ messages: [] });
    const turns = [
      { role: 'user', content: 'What did I write?' },
      { role: 'assistant', content: 'My original answer' },
    ];
    return Response.json({
      exchangeStatus: 'saved',
      exchangeId: operation.id,
      question: turns[0].content,
      reply: turns[1].content,
      messages: turns,
    });
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    const view = render(
      <ParisChat surface="portal" workspaceConversationId="personal-workspace-v1" />,
    );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'What did I write?' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send message' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('My original answer');
    expect(operation.posts).toBe(1);
    expect(operation.postConversation).toBe('personal-workspace-v1');
    expect(
      new Set(operation.requested.map((url) => url.searchParams.get('conversationId'))),
    ).toEqual(new Set(['personal-workspace-v1']));
    expect(operation.requested.flatMap((url) => url.searchParams.getAll('exchangeId'))).toEqual([
      operation.id,
    ]);
    expect(sessionStorage.getItem(oldKey)).toBe('old-browser-chat');
    view.rerender(<ParisChat surface="portal" workspaceConversationId="changed-workspace" />);
    expect(screen.queryByText('My original answer')).toBeNull();
    await waitFor(() =>
      expect(operation.requested.at(-1)?.searchParams.get('conversationId')).toBe(
        'changed-workspace',
      ),
    );
  } finally {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});

it.each([401, 403, 409])(
  'removes private chat and documents when an explicitly revalidated session returns %i',
  async (status) => {
    Element.prototype.scrollIntoView = vi.fn();
    let access = true;
    const fetcher = vi.fn(async () =>
      access
        ? Response.json({
            messages: [
              { role: 'user', content: 'Sensitive private question' },
              { role: 'assistant', content: 'Sensitive private answer' },
            ],
          })
        : Response.json({ error: 'Session no longer permits the workspace' }, { status }),
    );
    vi.stubGlobal('fetch', fetcher);
    try {
      render(
        <ParisChat
          surface="portal"
          subjectId="actor"
          workspaceConversationId="personal-workspace-v1"
        />,
      );
      await screen.findByText('Sensitive private answer');
      expect(screen.getByRole('button', { name: 'Documents' })).toBeTruthy();
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Private unsent text' } });
      access = false;
      fireEvent(window, new Event('online'));
      await screen.findByText(
        'Your session or workspace changed. Reopen PARIS in your current account.',
      );
      expect(screen.queryByText('Sensitive private answer')).toBeNull();
      expect(screen.queryByText('Sensitive private question')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Documents' })).toBeNull();
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
      expect(screen.getByRole('button', { name: 'Send message' }).hasAttribute('disabled')).toBe(
        true,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
