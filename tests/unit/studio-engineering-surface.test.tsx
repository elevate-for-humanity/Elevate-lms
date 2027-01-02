// @vitest-environment jsdom
/**
 * Item 9 (b) — the Engineering door is first-class (Dec 28, 2026).
 * The repair intake previously lived only at the bottom of DeployPanel
 * inside a ~180px strip. These tests pin: a real /studio/engineering
 * page hosting the SAME ParisRepairPanel (same POST route, same
 * Idempotency-Key behaviour), a real admin nav entry, and a Studio
 * tool button (workspace registry → StudioCommandWorkspace tools list)
 * that opens the page.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn(async () => ({})) }));
vi.mock('@/components/studio/UnifiedEllieChat', () => ({ default: () => <div>chat</div> }));
vi.mock('@/components/admin/ParisSupervisionPanel', () => ({ default: () => <div /> }));
vi.mock('@/components/communications/CommunicationTodos', () => ({
  CommunicationTodos: () => <div />,
}));
vi.mock('@/components/studio/ResizableWorkspace', () => ({
  ResizableWorkspace: (props: { panel?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      {props.children}
      {props.panel}
    </div>
  ),
}));
vi.mock('@/components/studio/RepositoryLivePreview', () => ({
  default: (props: { initialUrl?: string }) => (
    <div data-testid="workspace-frame" data-url={props.initialUrl ?? ''} />
  ),
}));
vi.mock('@/components/studio/StudioCapabilityRail', () => ({
  default: (props: { children?: React.ReactNode }) => <div>{props.children}</div>,
}));
vi.mock('@/components/studio/useStudioViewport', () => ({
  useStudioViewport: () => ({ style: undefined, compact: false }),
}));
vi.mock('next/dynamic', () => ({
  default: () => () => <div />,
}));

import StudioEngineeringPage from '@/apps/admin/app/studio/engineering/page';
import StudioCommandWorkspace, {
  buildConversationWorkspaceUrl,
} from '@/components/studio/StudioCommandWorkspace';
import { getAvailableWorkspaces } from '@/lib/devstudio/workspace-registry';
import { DEFAULT_NAV } from '@/lib/admin/nav-config';

const REPAIR_ID = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      if (init?.method === 'POST') {
        return Response.json({ repairId: REPAIR_ID, status: 'queued', executed: false, engine: 'paris' }, { status: 202 });
      }
      return Response.json({ repairs: [] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Engineering page', () => {
  it('renders the repair intake as a full page, not a buried strip', async () => {
    render(await StudioEngineeringPage());
    expect(screen.getByRole('heading', { name: 'Engineering' })).toBeTruthy();
    expect(screen.getByLabelText('What needs repair?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send repair' })).toBeTruthy();
  });

  it('posts to the EXISTING engineering route with an Idempotency-Key and shows the returned repair ID/status', async () => {
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    render(await StudioEngineeringPage());
    fireEvent.change(screen.getByLabelText('What needs repair?'), {
      target: { value: 'The Studio chat loses repair filings' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send repair' }));
    await screen.findByText(new RegExp(`Repair ${REPAIR_ID} saved`));
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/admin/dev-studio/engineering' && init?.method === 'POST',
    );
    expect(post).toBeTruthy();
    const init = post![1] as { headers: Record<string, string>; body: string };
    expect(init.headers['Idempotency-Key']).toMatch(/^[a-f0-9-]{36}$/);
    expect(JSON.parse(init.body)).toEqual({ task: 'The Studio chat loses repair filings' });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(REPAIR_ID));
  });

  it('has a real admin nav entry under Dev Studio', () => {
    const studio = DEFAULT_NAV.find((section) => section.label === 'Dev Studio');
    expect(studio?.items).toContainEqual({ label: 'Engineering', href: '/studio/engineering' });
  });
});

describe('Studio tool button', () => {
  it('is registered as a Studio workspace with the Engineering page route', () => {
    const engineering = getAvailableWorkspaces().find((w) => w.id === 'engineering');
    expect(engineering).toMatchObject({ label: 'Engineering', route: '/studio/engineering' });
    expect(buildConversationWorkspaceUrl('/studio/engineering', null, null)).toBe(
      '/studio/engineering?embedded=studio',
    );
  });

  it('renders in the Studio tools list and opens the Engineering page', async () => {
    const workspaces = getAvailableWorkspaces().map(({ id, label, route }) => ({ id, label, route }));
    render(<StudioCommandWorkspace workspaces={workspaces} />);
    fireEvent.click(screen.getByRole('button', { name: /Tools/ }));
    const buttons = await screen.findAllByRole('button', { name: 'Engineering' });
    expect(buttons.length).toBeGreaterThan(0);
    fireEvent.click(buttons[0]);
    await waitFor(() => {
      const frame = screen.queryByTestId('workspace-frame');
      expect(frame?.getAttribute('data-url')).toContain('/studio/engineering');
    });
  });
});
