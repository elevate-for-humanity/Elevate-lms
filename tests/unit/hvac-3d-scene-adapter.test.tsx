import type { ReactNode } from 'react';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The adapter playthrough renders a REAL library scene (ManifoldGaugeSetScene
// through the real HvacSceneShell) — only the WebGL renderer itself is
// stubbed, because jsdom has no GL context. Canvas becomes a passthrough,
// Html renders its pin buttons inline, and useThree returns inert stubs.
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children?: ReactNode }) => (
    <div data-testid="r3f-canvas">{children}</div>
  ),
  useThree: () => ({
    camera: { zoom: 1, updateProjectionMatrix: () => {} },
    size: { width: 880, height: 640 },
    invalidate: () => {},
    gl: { domElement: document.createElement('div') },
  }),
}));
vi.mock('@react-three/drei', () => ({
  Html: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  OrbitControls: () => null,
  RoundedBox: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

import Hvac3dTaskPlayer, { type Hvac3dPlayerState } from '@/components/lms/Hvac3dTaskPlayer';
import Hvac3dSceneRenderer from '@/components/lms/Hvac3dSceneRenderer';
import HvacChapterEquipmentScenes from '@/components/lms/HvacChapterEquipmentScenes';
import {
  buildHvac3dTaskView,
  replayHvac3dActions,
  type Hvac3dTaskDefinition,
} from '@/lib/lms/hvac-3d-task-engine';
import { getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import { toHvacSceneProps } from '@/components/lms/hvac-3d/Hvac3dSceneAdapter';
import type {
  Hvac3dAction,
  Hvac3dSceneRenderProps,
  Hvac3dTaskRequest,
} from '@/lib/lms/hvac-3d-task-types';

configure({ asyncUtilTimeout: 10000 });

const courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';

/** A minimal Tier-2 definition authored against a real library scene. */
const definition: Hvac3dTaskDefinition = {
  id: 'hvac-3d:adapter-manifold:v1',
  version: 'v1',
  lessonId: 'adapter-manifold-lesson',
  chapter: 12,
  title: 'Manifold bench — adapter playthrough',
  scenario: 'Bench practice proving the scene adapter drives real framework tasks.',
  objective: 'Identify both gauges and connect the leak detector, working in the 3D scene.',
  scene: {
    id: 'manifold-gauge-set',
    label: 'Manifold gauge set',
    parts: getSceneParts('manifold-gauge-set'),
  },
  initialPartStates: {},
  tasks: [
    {
      kind: 'identify-part',
      id: 'find-low-gauge',
      title: 'Find the low-side gauge',
      prompt: 'Select the low-side gauge in the scene.',
      partId: 'low-gauge',
      feedback: {
        correct: 'That is the low-side (compound) gauge.',
        incorrect: 'That is not the low-side gauge.',
      },
    },
    {
      kind: 'attach-tool',
      id: 'connect-detector',
      title: 'Connect the leak detector',
      prompt: 'Attach the leak detector to the center hose.',
      toolId: 'leak-detector',
      partId: 'hose-center',
      tools: [
        { id: 'leak-detector', label: 'Leak detector' },
        { id: 'wrench', label: 'Adjustable wrench' },
      ],
      feedback: {
        correct: 'The leak detector is connected to the center hose.',
        incorrect: 'The leak detector connects to the center (yellow) hose.',
      },
    },
    {
      kind: 'identify-part',
      id: 'find-high-gauge',
      title: 'Find the high-side gauge',
      prompt: 'Select the high-side gauge in the scene.',
      partId: 'high-gauge',
      feedback: {
        correct: 'That is the high-side gauge.',
        incorrect: 'That is not the high-side gauge.',
      },
    },
  ],
  readings: () => [],
  sources: [],
};

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Same fake-server pattern as the player suite: real engine, real views. */
function installFakeServer() {
  let current: Hvac3dAction[] = [];
  let revision = 0;
  let resets = 0;
  let bestScore: number | null = null;
  let mastered = false;
  const respond = () => {
    const view = buildHvac3dTaskView(definition, replayHvac3dActions(definition, current));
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

function postedRequests(): Hvac3dTaskRequest[] {
  return fetchMock.mock.calls
    .filter((call) => call[1]?.method === 'POST')
    .map((call) => JSON.parse(String(call[1]?.body)) as Hvac3dTaskRequest);
}

function pin(container: HTMLElement, partId: string): HTMLButtonElement {
  const el = container.querySelector(`[data-part-id="${partId}"]`);
  if (!(el instanceof HTMLButtonElement)) throw new Error(`no scene pin for part ${partId}`);
  return el;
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

describe('toHvacSceneProps', () => {
  it('maps the player contract onto the scene contract without double-firing', () => {
    const onPartInteract = vi.fn();
    const onSelectPart = vi.fn();
    const renderProps: Hvac3dSceneRenderProps = {
      parts: [],
      partStates: { disconnect: 'open' },
      attachments: { 'service-valves': 'manifold-gauge-set' },
      identifiedPartIds: ['compressor'],
      selectedPartId: 'capacitor',
      activeTask: null,
      disabled: true,
      onPartInteract,
      onSelectPart,
    };
    const sceneProps = toHvacSceneProps(renderProps);
    expect(sceneProps.selected).toBe('capacitor');
    expect(sceneProps.identifiedPartIds).toEqual(['compressor']);
    expect(sceneProps.attachedPartIds).toEqual(['service-valves']);
    expect(sceneProps.partStates).toEqual({ disconnect: 'open' });
    expect(sceneProps.disabled).toBe(true);
    sceneProps.onSelect('compressor');
    expect(onSelectPart).toHaveBeenCalledWith('compressor');
    expect(onPartInteract).not.toHaveBeenCalled();
    sceneProps.onPartInteract?.('compressor');
    expect(onPartInteract).toHaveBeenCalledWith('compressor');
  });
});

describe('Hvac3dTaskPlayer with a real library scene through the adapter', () => {
  it('keeps the first pin selection made when the next saved task is announced', async () => {
    let selections = 0;
    const selectWhenReady = (state: Hvac3dPlayerState) => {
      if (state.task?.id !== 'connect-detector') return;
      // The new task is observable after its DOM commits. Exercise an input
      // at that boundary without a sleep or waiting for a later effect.
      selections += 1;
      pin(document.body, 'hose-center').click();
    };
    const { container } = render(
      <Hvac3dTaskPlayer
        courseId={courseId}
        lessonId={definition.lessonId}
        simulationId={definition.id}
        renderScene={(props) => <Hvac3dSceneRenderer {...props} sceneId="manifold-gauge-set" />}
        onStateChange={selectWhenReady}
      />,
    );
    expect(await screen.findByText('Find the low-side gauge')).toBeTruthy();
    // The task text can commit before the scene canvas mounts its pins on a
    // loaded runner; the sibling exercise test below already waits for the
    // canvas for exactly this reason.
    await waitFor(() => expect(container.querySelector('[data-testid="r3f-canvas"]')).toBeTruthy());
    fireEvent.click(pin(container, 'low-gauge'));
    expect(await screen.findByText('Connect the leak detector')).toBeTruthy();

    // The task title commits before the passive onStateChange effect can
    // announce it. Keep the click in the callback and observe its DOM update.
    await waitFor(() => {
      expect(selections).toBe(1);
      expect(pin(container, 'hose-center').getAttribute('aria-pressed')).toBe('true');
    });
    expect(postedRequests()).toHaveLength(1);
    const attach = screen.getByRole('button', { name: 'Attach Leak detector' });
    expect(attach).toBeEnabled();
    fireEvent.click(attach);
    expect(await screen.findByText('Find the high-side gauge')).toBeTruthy();
    expect(selections).toBe(1);
    expect(postedRequests()).toHaveLength(2);
    expect(postedRequests()[1]).toMatchObject({
      expectedRevision: 1,
      action: {
        type: 'attach-tool',
        taskId: 'connect-detector',
        toolId: 'leak-detector',
        partId: 'hose-center',
      },
    });
  });

  it('plays the manifold exercise end to end on scene pins', async () => {
    const { container } = render(
      <Hvac3dTaskPlayer
        courseId={courseId}
        lessonId={definition.lessonId}
        simulationId={definition.id}
        renderScene={(props) => <Hvac3dSceneRenderer {...props} sceneId="manifold-gauge-set" />}
      />,
    );

    // The real scene rendered its pins (one per manifest part).
    expect(await screen.findByText('Find the low-side gauge')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-testid="r3f-canvas"]')).toBeTruthy());
    expect(pin(container, 'low-gauge')).toBeTruthy();
    expect(pin(container, 'leak-detector')).toBeTruthy();

    // Task 1: a pin click answers the identify task outright.
    fireEvent.click(pin(container, 'low-gauge'));
    expect(await screen.findByText('Connect the leak detector')).toBeTruthy();
    expect(pin(container, 'low-gauge').dataset.identified).toBe('true');

    // Task 2: a pin click selects the part; the tool button attaches to it.
    fireEvent.click(pin(container, 'hose-center'));
    expect(pin(container, 'hose-center').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(await screen.findByRole('button', { name: 'Attach Leak detector' }));
    expect(await screen.findByText('Find the high-side gauge')).toBeTruthy();
    expect(pin(container, 'hose-center').dataset.attached).toBe('true');

    // Task 3: identify the high-side gauge to finish at 100%.
    fireEvent.click(pin(container, 'high-gauge'));
    expect(await screen.findByText('Hands-on exercise mastered')).toBeTruthy();
    expect(screen.getAllByText('100%').length).toBeGreaterThanOrEqual(1);

    // Exactly one action per pin click — the adapter never double-fires.
    await waitFor(() => expect(postedRequests()).toHaveLength(3));
    expect(postedRequests().map((r) => r.action)).toEqual([
      { type: 'interact-part', taskId: 'find-low-gauge', partId: 'low-gauge' },
      {
        type: 'attach-tool',
        taskId: 'connect-detector',
        toolId: 'leak-detector',
        partId: 'hose-center',
      },
      { type: 'interact-part', taskId: 'find-high-gauge', partId: 'high-gauge' },
    ]);
    expect(postedRequests().map((r) => r.expectedRevision)).toEqual([0, 1, 2]);
  });
});

describe('actual chapter equipment exploration', () => {
  it('mounts registered chapter scenes and inspects parts without changing scored progress', async () => {
    const view = render(
      <HvacChapterEquipmentScenes
        courseId={courseId}
        lessonId="9fc1e9bc-707e-4b3f-95a1-d3f727d1fce1"
      />,
    );
    expect(screen.getByRole('heading', { name: 'Explore chapter equipment' })).toBeVisible();
    await waitFor(() =>
      expect(view.container.querySelector('[data-hvac-scene="manifold-gauge-set"]')).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText('Equipment scene'), { target: { value: 'txv-cutaway' } });
    await waitFor(() =>
      expect(view.container.querySelector('[data-hvac-scene="txv-cutaway"]')).toBeTruthy(),
    );
    const first = view.container.querySelector('[data-part-id]');
    expect(first).toBeTruthy();
    fireEvent.click(first!);
    expect(screen.getByText(/Selected part:/)).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not add equipment or completion requirements to unrelated lessons', () => {
    const view = render(
      <HvacChapterEquipmentScenes courseId="unrelated-course" lessonId={definition.lessonId} />,
    );
    expect(view.container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
