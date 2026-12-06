import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ParisChat from '@/components/paris/ParisChat';
import { ParisFloatingWrapper } from '@/components/paris/ParisFloatingWrapper';

vi.mock('next/navigation', () => ({ usePathname: () => '/program-holder/dashboard', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/voice/useNaturalVoice', () => ({ useNaturalVoice: () => ({ play: vi.fn(), stop: vi.fn() }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.sessionStorage.clear(); });

it.each([403, 409, 503])('shows the server explanation for HTTP %i without treating it as a successful answer', async status => {
  const onComplete = vi.fn();
  const explanation = 'The service could not answer this request.';
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: explanation }, { status })));
  Element.prototype.scrollIntoView ??= () => {};
  render(<ParisChat surface="public" onComplete={onComplete} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'What should I study next?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  expect(await screen.findByText(explanation)).toBeVisible();
  expect(onComplete).not.toHaveBeenCalled();
});

it('reopens a separate conversation for each holder, even when their displayed names and roles match', async () => {
  const restore = vi.fn(async (input: string) => {
    const url = new URL(input, 'https://example.invalid');
    const subject = url.searchParams.get('subjectId');
    return Response.json({ messages: [{ role: 'user', content: 'My question' }, { role: 'assistant', content: 'Saved reply for ' + subject }] });
  });
  vi.stubGlobal('fetch', restore);
  Element.prototype.scrollIntoView ??= () => {};
  const portal = (subjectId: string) =>
    <ParisFloatingWrapper surface="portal" portalRole="program_holder" personName="Same name" subjectId={subjectId} />;
  const view = render(portal('qa-holder-a'));
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open PARIS Portal Assistant' }));
  open();
  await screen.findByText('Saved reply for qa-holder-a');
  const ids = () => restore.mock.calls.map(([url]) => new URL(url, 'https://example.invalid').searchParams.get('conversationId'));
  const a = ids()[0];
  view.rerender(portal('qa-holder-b'));
  expect(screen.queryByText('Saved reply for qa-holder-a')).toBeNull();
  open();
  await screen.findByText('Saved reply for qa-holder-b');
  expect(ids()[1]).not.toBe(a);
  view.rerender(portal('qa-holder-a'));
  open();
  await screen.findByText('Saved reply for qa-holder-a');
  await waitFor(() => expect(ids()[2]).toBe(a));
});

it('keeps older restored turns visible after sending while bounding the request context', async () => {
  const stored = Array.from({ length: 28 }, (_, index) => ({
    content: 'Restored turn ' + index, role: index % 2 === 0 ? 'user' : 'assistant',
  }));
  const transport = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? Response.json({ reply: 'New reply', historyStatus: 'unavailable' }) : Response.json({ messages: stored }));
  vi.stubGlobal('fetch', transport);
  Element.prototype.scrollIntoView ??= () => {};
  render(<ParisFloatingWrapper surface="portal" portalRole="program_holder" subjectId="qa-holder-a" />);
  fireEvent.click(screen.getByRole('button', { name: 'Open PARIS Portal Assistant' }));
  await screen.findByText('Restored turn 0');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A new question for this fixture' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  await screen.findByText('New reply');
  expect(screen.getByText(/could not confirm this exchange was saved/i)).toBeVisible();
  expect(screen.getByText('Restored turn 0')).toBeVisible();
  const submission = transport.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(submission?.[1]?.body)).messages).toHaveLength(20);
});

it('retains the tab conversation ID from the previous learner dashboard', async () => {
  window.sessionStorage.setItem('elevate:paris:conversation:id:learner:', 'legacy-learner-chat');
  const restore = vi.fn(async (_url: string) => Response.json({ messages: [] }));
  vi.stubGlobal('fetch', restore);
  render(<ParisFloatingWrapper surface="learner" subjectId="learner-owner" />);
  fireEvent.click(screen.getByRole('button', {name: 'Need help? Open PARIS'}));
  await waitFor(() => expect(restore).toHaveBeenCalled());
  expect(new URL(restore.mock.calls[0][0], 'https://example.invalid').searchParams.get('conversationId'))
    .toBe('legacy-learner-chat');
});
