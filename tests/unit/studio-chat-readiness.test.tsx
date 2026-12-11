import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import UnifiedEllieChat from '@/components/studio/UnifiedEllieChat';
import { shouldOrchestrateMessage, streamOrchestratedPlan, streamPlatformChat } from '@/lib/devstudio/ellie-unified-handlers';

vi.mock('@/components/studio/ParisCouncilPanel', () => ({
  default: ({ onDraft }: { onDraft: (text: string) => void }) => (
    <button onClick={() => onDraft('Check system health before choosing.')}>Attach test review</button>
  ),
}));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ play: vi.fn(), stop: vi.fn() }),
}));
vi.mock('@/lib/devstudio/ellie-unified-handlers', () => ({
  ELLIE_ROUTE_LABEL: {},
  fetchAiHealth: () => new Promise(() => {}),
  routeEllieMessage: vi.fn(),
  selectStudioAgent: vi.fn(),
  shouldOrchestrateMessage: vi.fn(),
  streamOrchestratedPlan: vi.fn(),
  streamPlatformChat: vi.fn(),
}));
beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('discards saved vendor preferences and sends live questions to the owned provider', async () => {
  window.localStorage.setItem('elevate:studio:provider', 'openai');
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ conversation: { id: 'owned-conversation' } }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
  vi.stubGlobal('fetch', fetcher);

  render(<UnifiedEllieChat embedded restoreLatest={false} />);

  const provider = screen.getByRole('combobox', { name: 'Choose inference provider' });
  expect(within(provider).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Elevate-owned AI',
  ]);
  expect(provider).toBeDisabled();
  expect(window.localStorage.getItem('elevate:studio:provider')).toBeNull();

  fireEvent.change(screen.getByRole('textbox', { name: 'Tell Paris what you need done...' }), {
    target: { value: 'What is the current course catalog?' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));

  await waitFor(() => expect(streamPlatformChat).toHaveBeenCalledTimes(1));
  expect(vi.mocked(streamPlatformChat).mock.calls[0]?.[1]).toMatchObject({
    agent: 'ADMIN_AI',
    conversationId: 'owned-conversation',
    provider: 'elevate',
  });
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
    config: { agent: 'PARIS', surface: 'unified-studio' },
  });
});
it('never claims runtime connection before a probe and keeps the composer usable while health is pending', () => {
  render(<UnifiedEllieChat embedded restoreLatest={false} />);
  expect(screen.getByText('AI configuration: checking…')).toBeInTheDocument();
  expect(screen.queryByText(/runtime: connected/)).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Tell Paris what you need done...' })).toHaveClass(
    'text-xl',
    'leading-[1.5]',
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Tell Paris what you need done...' }), {
    target: { value: 'Inspect current jobs' },
  });
  expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();
});
it('shows the exact restored approval checkpoint instead of losing it after a reload', () => {
  render(
    <UnifiedEllieChat
      embedded
      restoreLatest={false}
      restoredCheckpoint={{
        planId: 'plan-2',
        taskId: 'task-2',
        runId: 'run-2',
        title: 'Resume reviewed sample',
        status: 'awaiting_approval',
      }}
    />,
  );
  expect(screen.getByText('Approval needed: Resume reviewed sample')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Approve and continue this flow' })).toBeEnabled();
});

it('surfaces a failed restore and retries the same conversation without creating another', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        conversations: [
          { id: 'owned', messages: [{ role: 'assistant', content: 'Stored reviewed lesson' }] },
        ],
      }),
    });
  vi.stubGlobal('fetch', fetcher);
  render(<UnifiedEllieChat embedded restoreLatest={false} selectedConversationId="owned" />);
  expect(await screen.findByText('Could not restore this conversation.')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Tell Paris what you need done...' }), {
    target: { value: 'Resume' },
  });
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry conversation' }));
  expect(await screen.findByText('Stored reviewed lesson')).toBeInTheDocument();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/admin/dev-studio/conversations?id=owned',
    '/api/admin/dev-studio/conversations?id=owned',
  ]);
});

it('exposes the real attachment input to the workspace upload control', () => {
  render(
    <>
      <label htmlFor="studio-files">Upload files</label>
      <UnifiedEllieChat embedded restoreLatest={false} attachmentInputId="studio-files" />
    </>,
  );
  expect(screen.getByLabelText('Upload files')).toHaveAttribute('type', 'file');
  expect(screen.getByRole('button', { name: 'Attach a file', exact: true })).not.toHaveClass('hidden');
});

it('resumes saved team-review submissions after reload and gives new reviews a fresh identity', async () => {
  const brief = '/team Review the lesson plan';
  let savedMessages: { role: string; content: string; teamReviewSubmissionId?: string; teamReviewComplete?: boolean }[] = [];
  const ids: string[] = [];
  let completed = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes('tasks?')) return Response.json({ tasks: [] });
    if (init?.method === 'PUT' || init?.method === 'POST') {
      savedMessages = JSON.parse(String(init.body)).messages;
      return Response.json({ conversation: { id: 'owned' } });
    }
    return Response.json({ conversations: [{ id: 'owned', messages: savedMessages }] });
  });
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(streamPlatformChat).mockImplementation(async (_, options) => {
    const id = options.teamReviewSubmissionId!;
    expect(savedMessages.at(-1)).toMatchObject({ role: 'user', content: brief, teamReviewSubmissionId: id });
    ids.push(id);
    options.onToken('Review answer');
    options.onDone({ teamReviewComplete: completed });
  });
  const enterBrief = () => fireEvent.change(screen.getByRole('textbox', { name: 'Tell Paris what you need done...' }), { target: { value: brief } });
  const submit = async (name: string, expectedCount: number) => {
    await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => {
      expect(ids).toHaveLength(expectedCount);
      expect(savedMessages.at(-1)).toMatchObject({ role: 'assistant', teamReviewComplete: completed });
    });
  };
  const first = render(<UnifiedEllieChat embedded restoreLatest={false} />);
  enterBrief();
  await submit('Send request', 1);
  first.unmount();
  render(<UnifiedEllieChat embedded selectedConversationId="owned" />);
  await screen.findByText('Review answer');
  enterBrief();
  await submit('Send request', 2);
  expect(ids[1]).toBe(ids[0]);
  enterBrief();
  completed = true;
  await submit('Start a new review', 3);
  expect(ids[2]).not.toBe(ids[0]);
  enterBrief();
  expect(screen.queryByRole('button', { name: 'Start a new review' })).toBeNull();
  await submit('Send request', 4);
  expect(ids[3]).not.toBe(ids[2]);
});

it.each(['reservation', 'completion'] as const)('preserves newer turns on a stale %s save', async phase => {
  const first = '2026-12-07T01:00:00.000001Z';
  const accepted = '2026-12-07T01:00:00.000002Z';
  const latest = '2026-12-07T01:00:00.000003Z';
  const brief = '/team Review this plan';
  const newer = { role: 'assistant', content: 'Answer saved by the other tab' };
  let puts = 0;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes('tasks?')) return Response.json({ tasks: [] });
    if (init?.method === 'PUT') {
      const change = JSON.parse(String(init.body));
      expect(change.expectedUpdatedAt).toBe(puts++ ? accepted : first);
      if (phase === 'completion' && puts === 1)
        return Response.json({ conversation: { id: 'owned', updated_at: accepted } });
      return Response.json({ conversation: { id: 'owned', updated_at: latest, messages: [newer] } }, { status: 409 });
    }
    return Response.json({ conversations: [{ id: 'owned', updated_at: first, messages: [] }] });
  });
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(streamPlatformChat).mockImplementation(async (_, options) => {
    options.onToken('Completed review');
    options.onDone({ teamReviewComplete: true });
  });
  render(<UnifiedEllieChat embedded selectedConversationId="owned" />);
  const composer = screen.getByRole('textbox', { name: 'Tell Paris what you need done...' });
  fireEvent.change(composer, {target: {value: brief}});
  await waitFor(() => expect(screen.getByRole('button', {name: 'Send request'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button', {name: 'Send request'}));
  expect(await screen.findByText(newer.content)).toBeInTheDocument();
  if (phase === 'reservation') {
    expect(composer).toHaveValue(brief);
    expect(screen.getByText(/updated in another tab/)).toBeInTheDocument();
  } else {
    expect(composer).toHaveValue('');
    expect(screen.getByText('Completed review')).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Save completed reply'})).toBeEnabled();
  }
  expect(streamPlatformChat).toHaveBeenCalledTimes(phase === 'reservation' ? 0 : 1);
});


it.each(['before dispatch', 'during dispatch', 'save retry'] as const)(
  'protects planner requests when another tab advances %s', async phase => {
    const command = 'Build a plan for this course';
    const newer = { role: 'user', content: 'Another tab recorded this' };
    const first = '2026-12-07T10:00:00.000001Z';
    const second = '2026-12-07T10:00:00.000002Z';
    const third = '2026-12-07T10:00:00.000003Z';
    let changes = 0;
    let reserved: {role:string;content:string;turnId:string} | undefined;
    vi.mocked(shouldOrchestrateMessage).mockReturnValue(true);
    vi.mocked(streamOrchestratedPlan).mockImplementation(async (_command, append) => { append('Planner completed once'); });
    vi.stubGlobal('fetch', vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') return Response.json({conversations:[{id:'owned',updated_at:first,messages:[]}]});
      const {messages,expectedUpdatedAt} = JSON.parse(String(init.body));
      changes++;
      if (changes === 1) {
        expect(expectedUpdatedAt).toBe(first);
        expect(streamOrchestratedPlan).not.toHaveBeenCalled();
        reserved = messages[0];
        expect(reserved).toMatchObject({role:'user',content:command,turnId:expect.any(String)});
        if (phase === 'before dispatch') return Response.json({conversation:{id:'owned',updated_at:second,messages:[newer]}},{status:409});
        return Response.json({conversation:{id:'owned',updated_at:second}});
      }
      if (changes === 2) {
        expect(expectedUpdatedAt).toBe(second);
        if (phase === 'save retry') return new Response(null,{status:503});
        return Response.json({conversation:{id:'owned',updated_at:third,messages:[reserved,newer]}},{status:409});
      }
      expect(expectedUpdatedAt).toBe(phase==='save retry'?second:third);
      expect(messages.slice(0,2)).toEqual([reserved,expect.objectContaining({role:'assistant',content:'Planner completed once',turnId:reserved?.turnId})]);
      if (phase==='during dispatch') expect(messages[2]).toEqual(newer);
      return Response.json({conversation:{id:'owned',updated_at:'2026-12-07T10:00:00.000004Z'}});
    }));
    render(<UnifiedEllieChat embedded selectedConversationId="owned" />);
    const composer=screen.getByRole('textbox',{name:'Tell Paris what you need done...'});
    fireEvent.change(composer,{target:{value:command}});
    await waitFor(()=>expect(screen.getByRole('button',{name:'Send request'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Send request'}));
    if (phase==='before dispatch') {
      expect(await screen.findByText(newer.content)).toBeInTheDocument();
      expect(composer).toHaveValue(command);
      expect(streamOrchestratedPlan).not.toHaveBeenCalled();
    } else {
      if (phase==='save retry') fireEvent.click(await screen.findByRole('button',{name:'Save completed reply'}));
      await waitFor(()=>expect(changes).toBe(3));
      expect(await screen.findByText('Planner completed once')).toBeInTheDocument();
      expect(screen.queryByRole('button',{name:'Save completed reply'})).toBeNull();
      expect(streamOrchestratedPlan).toHaveBeenCalledTimes(1);
      expect(composer).toHaveValue('');
    }
  },
);

it.each([
  ['Which option is better?', false],
  ['Check system health', true],
] as const)('routes only the operator instruction with a Council review: %s', async (instruction, isPlan) => {
  const router = await vi.importActual<typeof import('@/lib/devstudio/ellie-message-router')>('@/lib/devstudio/ellie-message-router');
  vi.mocked(shouldOrchestrateMessage).mockImplementationOnce(router.shouldOrchestrateMessage);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ conversation: { id: 'owned-conversation' } }),
  }));
  render(<UnifiedEllieChat embedded restoreLatest={false} council="expanded" />);
  fireEvent.click(screen.getByRole('button', { name: 'Attach test review' }));
  const input = screen.getByRole('textbox', { name: 'Tell Paris what you need done...' });
  expect(input).toHaveValue('');
  fireEvent.change(input, { target: { value: instruction } });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(shouldOrchestrateMessage).toHaveBeenCalledWith(instruction));
  if (isPlan) {
    expect(streamOrchestratedPlan).toHaveBeenCalledWith(instruction, expect.any(Function),
      expect.objectContaining({ councilReference: 'Check system health before choosing.' }));
    expect(streamPlatformChat).not.toHaveBeenCalled();
  } else {
    expect(streamPlatformChat).toHaveBeenCalledWith(expect.any(Array),
      expect.objectContaining({ documentsContext: expect.stringContaining('Check system health before choosing.') }));
    expect(streamOrchestratedPlan).not.toHaveBeenCalled();
  }
});
