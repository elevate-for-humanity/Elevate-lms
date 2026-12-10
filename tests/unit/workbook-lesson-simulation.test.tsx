import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WorkbookLessonSimulation from '@/components/lms/WorkbookLessonSimulation';

vi.mock('@/components/lms/ScenarioSimulator', () => ({ default: ({ courseId, lessonId, interaction }: any) => <div role="status">{courseId}:{lessonId}:{interaction.id}</div> }));
vi.mock('@/components/lms/WorkbookNarration', () => ({ default: ({ text }: { text: string }) => <p>{text}</p> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const props = { courseId: 'assigned-course', lessonId: 'assigned-lesson', readOnly: false };
it('loads the assigned lesson lab through the authorized API and renders its real interaction', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ interactions: [{ id: 'capstone-simulation', type: 'simulation', title: 'Lab', position: 'end', attempts: 0, completed: false, data: { simulator: 'scenario-sim', title: 'Month-end lab', setting: 'Close the month', instructions: ['Trace each entry'], steps: [{ title: 'Reconcile', prompt: 'Calculate the balance' }] } }] }), { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  render(<WorkbookLessonSimulation {...props} />);
  expect(await screen.findByText('assigned-course:assigned-lesson:capstone-simulation')).toBeVisible();
  expect(fetcher.mock.calls[0][0]).toBe('/api/learner/interactions?courseId=assigned-course&lessonId=assigned-lesson');
  expect(screen.getByText(/Trace each entry/)).toBeVisible();
});
it('does not fetch or submit a scored lab from administrator preview', () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<WorkbookLessonSimulation {...props} readOnly />);
  expect(screen.getByText(/learner’s own account/)).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
it('reports denied access rather than rendering an invented local lab', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 403 })));
  render(<WorkbookLessonSimulation {...props} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your lesson lab could not be loaded');
  expect(screen.getByRole('button', { name: 'Retry lab' })).toBeVisible();
});
it('does not mistake a knowledge check for a simulation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ interactions: [{ type: 'knowledge-check', data: {} }] }), { status: 200 })));
  render(<WorkbookLessonSimulation {...props} />);
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
});
