import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Hvac3dTaskPlayer from '@/components/lms/Hvac3dTaskPlayer';
import {
  buildHvac3dTaskView,
  replayHvac3dActions,
} from '@/lib/lms/hvac-3d-task-engine';
import { HVAC_3D_CONDENSER_EXAMPLE as example } from '@/lib/lms/hvac-3d-task-examples';
import type {
  Hvac3dAction,
  Hvac3dSceneRenderProps,
  Hvac3dTaskRequest,
} from '@/lib/lms/hvac-3d-task-types';

configure({ asyncUtilTimeout: 10000 });

const courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
const lessonId = example.lessonId;
const fetchMock = vi.fn<typeof fetch>();

function FakeScene(props: Hvac3dSceneRenderProps) {
  return (
    <div data-testid="fake-scene">
      {props.parts.map((part) => (
        <button
          key={part.id}
          type="button"
          data-testid={`scene-part-${part.id}`}
          onClick={() => props.onPartInteract(part.id)}
        >
          {part.label}
        </button>
      ))}
    </div>
  );
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * A minimal stand-in for the API route: it keeps the attempt's action log,
 * replays it through the real Tier-2 engine, and answers with the same
 * envelope the route returns — so this test exercises the player against
 * genuine server views, not hand-drawn ones.
 */
function installFakeServer() {
  let current: Hvac3dAction[] = [];
  let revision = 0;
  let resets = 0;
  let bestScore: number | null = null;
  let mastered = false;
  const respond = () => {
    const view = buildHvac3dTaskView(example, replayHvac3dActions(example, current));
    if (view.score !== null) {
      bestScore = bestScore === null ? view.score : Math.max(bestScore, view.score);
      mastered ||= view.passed;
    }
    return jsonResponse({
      success: true,
      simulation: view,
      progress: {
        revision,
        attemptCount: resets + (revision > 0 ? 1 : 0),
        mastered,
        bestScore,
        lastSavedAt: null,
      },
    });
  };
  fetchMock.mockImplementation(async (_url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Hvac3dTaskRequest;
      if (body.expectedRevision !== revision)
        return jsonResponse({ error: 'conflict' }, 409);
      if (body.action.type === 'reset') {
        current = [];
        resets += 1;
      } else {
        current = [...current, body.action];
      }
      revision += 1;
      return respond();
    }
    return respond();
  });
}

function postedRequests(): Hvac3dTaskRequest[] {
  return fetchMock.mock.calls
    .filter((call) => call[1]?.method === 'POST')
    .map((call) => JSON.parse(String(call[1]?.body)) as Hvac3dTaskRequest);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  installFakeServer();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPlayer() {
  return render(
    <Hvac3dTaskPlayer
      courseId={courseId}
      lessonId={lessonId}
      simulationId={example.id}
      renderScene={(props) => <FakeScene {...props} />}
    />,
  );
}

describe('Hvac3dTaskPlayer', () => {
  it('loads the first task and posts scene interactions in the shared request envelope', async () => {
    renderPlayer();
    expect(await screen.findByText('Find the compressor')).toBeTruthy();
    expect(screen.getByText('Task 1 of 5')).toBeTruthy();

    fireEvent.click(screen.getByTestId('scene-part-compressor'));
    expect(await screen.findByText('Find the capacitor')).toBeTruthy();

    const [request] = postedRequests();
    expect(request.courseId).toBe(courseId);
    expect(request.lessonId).toBe(lessonId);
    expect(request.simulationId).toBe(example.id);
    expect(request.expectedRevision).toBe(0);
    expect(typeof request.requestId).toBe('string');
    expect(request.action).toEqual({
      type: 'interact-part',
      taskId: 'identify-compressor',
      partId: 'compressor',
    });
  });

  it('keeps the learner on the task with retry feedback after a wrong part', async () => {
    renderPlayer();
    expect(await screen.findByText('Find the compressor')).toBeTruthy();

    fireEvent.click(screen.getByTestId('scene-part-fan-motor'));
    expect(await screen.findByText('Review and try again')).toBeTruthy();
    expect(screen.getByText('Find the compressor')).toBeTruthy();
    expect(screen.getByText('Task 1 of 5')).toBeTruthy();
  });

  it('plays the whole exercise through the UI to a mastered 100%', async () => {
    renderPlayer();
    expect(await screen.findByText('Find the compressor')).toBeTruthy();

    fireEvent.click(screen.getByTestId('scene-part-compressor'));
    expect(await screen.findByText('Find the capacitor')).toBeTruthy();
    fireEvent.click(screen.getByTestId('scene-part-capacitor'));
    expect(await screen.findByText('Isolate the unit')).toBeTruthy();

    fireEvent.click(screen.getByTestId('scene-part-disconnect'));
    fireEvent.click(await screen.findByRole('button', { name: 'Open — isolated and locked out' }));
    expect(await screen.findByText('Connect the manifold gauge set')).toBeTruthy();

    fireEvent.click(screen.getByTestId('scene-part-service-valves'));
    fireEvent.click(await screen.findByRole('button', { name: 'Attach Manifold gauge set' }));
    expect(await screen.findByText('Report the superheat')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Superheat/), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Report reading' }));

    expect(await screen.findByText('Hands-on exercise mastered')).toBeTruthy();
    expect(screen.getByText(/This attempt:/)).toBeTruthy();
    expect(screen.getAllByText('100%').length).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(postedRequests()).toHaveLength(5));
    expect(postedRequests().map((request) => request.expectedRevision)).toEqual([0, 1, 2, 3, 4]);
  });
});
