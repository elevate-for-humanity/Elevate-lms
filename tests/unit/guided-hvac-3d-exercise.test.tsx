import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Hvac3dGuidedExercise from '@/components/lms/Hvac3dGuidedExercise';
import GuidedSimulationShell from '@/components/lms/GuidedSimulationShell';
import {
  buildHvac3dTaskView,
  replayHvac3dActions,
} from '@/lib/lms/hvac-3d-task-engine';
import { HVAC_3D_CONDENSER_EXAMPLE as example } from '@/lib/lms/hvac-3d-task-examples';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import type {
  Hvac3dAction,
  Hvac3dTaskRequest,
} from '@/lib/lms/hvac-3d-task-types';

configure({ asyncUtilTimeout: 30000 });

// The GLB scene renderer is replaced with a part-button scene: this suite
// tests the guide + dispatch wiring, not three.js rendering.
vi.mock('@/components/lms/Hvac3dSceneRenderer', async () => {
  const React = await import('react');
  return {
    default: (props: {
      parts: Array<{ id: string; label: string }>;
      onPartInteract: (partId: string) => void;
    }) =>
      React.createElement(
        'div',
        { 'data-testid': 'fake-scene' },
        props.parts.map((part) =>
          React.createElement(
            'button',
            {
              key: part.id,
              type: 'button',
              'data-testid': `scene-part-${part.id}`,
              onClick: () => props.onPartInteract(part.id),
            },
            part.label,
          ),
        ),
      ),
  };
});

const courseId = HVAC_COURSE_ID;
const lessonId = example.lessonId;
const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Same fake-server pattern as hvac-3d-task-player.test.tsx: replay through the real engine. */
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
      if (body.expectedRevision !== revision) return jsonResponse({ error: 'conflict' }, 409);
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

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  installFakeServer();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderExercise() {
  return render(
    <Hvac3dGuidedExercise
      courseId={courseId}
      lessonId={lessonId}
      simulationId={example.id}
      sceneId="condenser-glb"
    />,
  );
}

describe('Hvac3dGuidedExercise (guided 3D player in the lesson flow)', () => {
  it('demonstrates the first task before the attempt, with the activity inert', async () => {
    renderExercise();
    // The player loads the real Ch. 2 condenser exercise through the API envelope.
    expect(await screen.findByText('Find the compressor')).toBeTruthy();
    // Demonstration comes first (the guide state propagates from the player).
    expect(await screen.findByText('Demonstration — Find the compressor')).toBeTruthy();
    expect(screen.getAllByText(/Watch how this is done first/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Your turn — try this step' })).toBeTruthy();
    // The wrapped activity is inert while the demonstration shows.
    expect(document.querySelector('[inert]')).not.toBeNull();
  });

  it('hands off to guided mode, then re-demonstrates the next task after a correct attempt', async () => {
    renderExercise();
    expect(await screen.findByText('Demonstration — Find the compressor')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Your turn — try this step' }));
    expect(await screen.findByText(/Your turn — Find the compressor/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[inert]')).toBeNull());

    fireEvent.click(screen.getByTestId('scene-part-compressor'));
    // Next task arrives and the guide returns to demonstration for it.
    expect(await screen.findByText('Demonstration — Find the capacitor')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[inert]')).not.toBeNull());
  });

  it('surfaces incorrect-attempt feedback with its teaching explanation in the guide panel', async () => {
    renderExercise();
    expect(await screen.findByText('Demonstration — Find the compressor')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Your turn — try this step' }));
    fireEvent.click(screen.getByTestId('scene-part-compressor'));
    expect(await screen.findByText('Demonstration — Find the capacitor')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Your turn — try this step' }));
    fireEvent.click(screen.getByTestId('scene-part-fan-motor'));
    expect(await screen.findByText('Not yet — here is why')).toBeTruthy();
    // The guide panel and the player's own feedback box both surface it.
    expect(screen.getAllByText(/That is not the capacitor/).length).toBeGreaterThan(0);
    // Still on the same task — feedback teaches, it does not advance or reset.
    expect(screen.getByText(/Your turn — Find the capacitor/)).toBeTruthy();
  });
});

describe('GuidedSimulationShell step handoff', () => {
  it('keeps the current handoff on rerender, but demonstrates again on every step transition', () => {
    const stepA = { id: 'a', title: 'Step A', prompt: 'Inspect the first part.' };
    const stepB = { id: 'b', title: 'Step B', prompt: 'Inspect the next part.' };
    const view = (step: typeof stepA, stepNumber: number) => (
      <GuidedSimulationShell
        title="Practice"
        step={step}
        stepNumber={stepNumber}
        stepCount={2}
        finished={false}
        feedback={null}
      >
        <button type="button">Activity</button>
      </GuidedSimulationShell>
    );
    const { rerender } = render(view(stepA, 1));
    expect(screen.getByRole('heading', { name: 'Demonstration — Step A' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Your turn — try this step' }));
    rerender(view({ ...stepA }, 1));
    expect(screen.getByRole('heading', { name: /Your turn — Step A/ })).toBeTruthy();
    expect(document.querySelector('[inert]')).toBeNull();

    rerender(view(stepB, 2));
    expect(screen.getByRole('heading', { name: 'Demonstration — Step B' })).toBeTruthy();
    expect(document.querySelector('[inert]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Your turn — try this step' }));
    expect(screen.getByRole('heading', { name: /Your turn — Step B/ })).toBeTruthy();

    rerender(view(stepA, 1));
    expect(screen.getByRole('heading', { name: 'Demonstration — Step A' })).toBeTruthy();
    expect(document.querySelector('[inert]')).not.toBeNull();
  });
});
