import { describe, expect, it } from 'vitest';
import {
  HVAC_3D_TASK_DEFINITIONS,
  Hvac3dActionError,
  assertHvac3dTaskDefinition,
  buildHvac3dTaskView,
  getHvac3dTaskDefinition,
  replayHvac3dActions,
  type Hvac3dTaskDefinition,
} from '@/lib/lms/hvac-3d-task-engine';
import { HVAC_3D_CONDENSER_EXAMPLE } from '@/lib/lms/hvac-3d-task-examples';
import type { Hvac3dAction } from '@/lib/lms/hvac-3d-task-types';

const example = HVAC_3D_CONDENSER_EXAMPLE;

function run(actions: Hvac3dAction[], definition: Hvac3dTaskDefinition = example) {
  return buildHvac3dTaskView(definition, replayHvac3dActions(definition, actions));
}

const correctRun: Hvac3dAction[] = [
  { type: 'interact-part', taskId: 'identify-compressor', partId: 'compressor' },
  { type: 'interact-part', taskId: 'identify-capacitor', partId: 'capacitor' },
  { type: 'set-part-state', taskId: 'isolate-power', partId: 'disconnect', value: 'open' },
  {
    type: 'attach-tool',
    taskId: 'attach-gauges',
    toolId: 'manifold-gauge-set',
    partId: 'service-valves',
  },
  { type: 'submit-reading', taskId: 'read-superheat', value: 10 },
];

describe('Tier-2 definition registry and validation', () => {
  it('registers the worked example against the Chapter 2 lesson', () => {
    expect(getHvac3dTaskDefinition(example.lessonId)).toBe(example);
    expect(HVAC_3D_TASK_DEFINITIONS).toContain(example);
    for (const definition of HVAC_3D_TASK_DEFINITIONS)
      expect(() => assertHvac3dTaskDefinition(definition)).not.toThrow();
  });

  it('rejects a definition whose task targets an unknown part', () => {
    const broken: Hvac3dTaskDefinition = {
      ...example,
      tasks: example.tasks.map((task) =>
        task.kind === 'identify-part' ? { ...task, partId: 'not-a-part' } : task,
      ),
    };
    expect(() => assertHvac3dTaskDefinition(broken)).toThrow(/unknown part/);
  });

  it('rejects duplicate task ids and a correct tool outside the options', () => {
    const duplicated: Hvac3dTaskDefinition = {
      ...example,
      tasks: [...example.tasks, example.tasks[0]],
    };
    expect(() => assertHvac3dTaskDefinition(duplicated)).toThrow(/duplicate task/);
    const badTool: Hvac3dTaskDefinition = {
      ...example,
      tasks: example.tasks.map((task) =>
        task.kind === 'attach-tool' ? { ...task, toolId: 'not-offered' } : task,
      ),
    };
    expect(() => assertHvac3dTaskDefinition(badTool)).toThrow(/not among its tool options/);
  });

  it('rejects a set-part-state task whose correct state is not an option', () => {
    const broken: Hvac3dTaskDefinition = {
      ...example,
      tasks: example.tasks.map((task) =>
        task.kind === 'set-part-state' ? { ...task, value: 'half-open' } : task,
      ),
    };
    expect(() => assertHvac3dTaskDefinition(broken)).toThrow(/not among its options/);
  });
});

describe('Tier-2 scoring — compatible with the 2D engine (100 − 10 per mistake, pass ≥ 80)', () => {
  it('scores a clean run at 100 and passes', () => {
    const view = run(correctRun);
    expect(view.finished).toBe(true);
    expect(view.score).toBe(100);
    expect(view.passed).toBe(true);
  });

  it('passes at exactly two mistakes (80) and fails at three (70)', () => {
    const wrongIdentify: Hvac3dAction = {
      type: 'interact-part',
      taskId: 'identify-compressor',
      partId: 'fan-motor',
    };
    const twoMistakes = run([wrongIdentify, wrongIdentify, ...correctRun]);
    expect(twoMistakes.score).toBe(80);
    expect(twoMistakes.passed).toBe(true);
    const threeMistakes = run([wrongIdentify, wrongIdentify, wrongIdentify, ...correctRun]);
    expect(threeMistakes.score).toBe(70);
    expect(threeMistakes.passed).toBe(false);
  });

  it('floors the score at 0', () => {
    const wrongIdentify: Hvac3dAction = {
      type: 'interact-part',
      taskId: 'identify-compressor',
      partId: 'fan-motor',
    };
    const view = run([...Array.from({ length: 12 }, () => wrongIdentify), ...correctRun]);
    expect(view.score).toBe(0);
    expect(view.passed).toBe(false);
  });

  it('does not expose a score before the attempt finishes', () => {
    const view = run(correctRun.slice(0, 2));
    expect(view.finished).toBe(false);
    expect(view.score).toBeNull();
    expect(view.task?.id).toBe('isolate-power');
    expect(view.taskNumber).toBe(3);
    expect(view.taskCount).toBe(5);
  });
});

describe('Tier-2 action validation', () => {
  it('throws for an action addressed to a later task', () => {
    expect(() =>
      replayHvac3dActions(example, [
        { type: 'interact-part', taskId: 'identify-capacitor', partId: 'capacitor' },
      ]),
    ).toThrow(Hvac3dActionError);
  });

  it('throws when the action kind does not match the current task', () => {
    expect(() =>
      replayHvac3dActions(example, [
        { type: 'submit-reading', taskId: 'identify-compressor', value: 10 },
      ]),
    ).toThrow(Hvac3dActionError);
  });

  it('throws for an action carrying unexpected fields', () => {
    const bloated = {
      type: 'interact-part',
      taskId: 'identify-compressor',
      partId: 'compressor',
      score: 100,
    } as unknown as Hvac3dAction;
    expect(() => replayHvac3dActions(example, [bloated])).toThrow(/Unexpected 3D task action/);
  });

  it('throws when a reading is submitted before the model can produce it', () => {
    // A read task whose reading only exists once the scene state changes:
    // submitting against the initial state must throw, not score a mistake.
    const gated: Hvac3dTaskDefinition = {
      ...example,
      id: 'hvac-3d:test-gated-reading:v1',
      initialPartStates: { disconnect: 'closed' },
      tasks: [
        {
          kind: 'read-value',
          id: 'read-gated',
          title: 'Report the gated reading',
          prompt: 'Report the value.',
          readingId: 'superheat',
          feedback: { correct: 'Right.', incorrect: 'Wrong.' },
        },
      ],
      readings: (state) =>
        state.partStates['disconnect'] === 'open'
          ? [{ id: 'superheat', label: 'Superheat', value: 10, unit: '°F', status: 'normal' }]
          : [],
    };
    expect(() =>
      replayHvac3dActions(gated, [{ type: 'submit-reading', taskId: 'read-gated', value: 10 }]),
    ).toThrow(/not available yet/);
  });
});

describe('Tier-2 per-error and safety feedback', () => {
  it('returns retry feedback for a wrong identified part without advancing', () => {
    const view = run([
      { type: 'interact-part', taskId: 'identify-compressor', partId: 'fan-motor' },
    ]);
    expect(view.task?.id).toBe('identify-compressor');
    expect(view.feedback?.kind).toBe('retry');
    expect(view.identifiedPartIds).toEqual([]);
  });

  it('returns safety feedback and applies the state when the disconnect is left closed', () => {
    const view = run([
      ...correctRun.slice(0, 2),
      { type: 'set-part-state', taskId: 'isolate-power', partId: 'disconnect', value: 'closed' },
    ]);
    expect(view.feedback?.kind).toBe('safety');
    expect(view.partStates['disconnect']).toBe('closed');
    expect(view.task?.id).toBe('isolate-power');
  });

  it('returns safety feedback for attaching gauges to an electrical part', () => {
    const view = run([
      ...correctRun.slice(0, 3),
      {
        type: 'attach-tool',
        taskId: 'attach-gauges',
        toolId: 'manifold-gauge-set',
        partId: 'capacitor',
      },
    ]);
    expect(view.feedback?.kind).toBe('safety');
    expect(view.attachments).toEqual({});
  });

  it('counts a wrong tool on the right part as a plain mistake', () => {
    const view = run([
      ...correctRun.slice(0, 3),
      {
        type: 'attach-tool',
        taskId: 'attach-gauges',
        toolId: 'clamp-meter',
        partId: 'service-valves',
      },
    ]);
    expect(view.feedback?.kind).toBe('retry');
    expect(view.task?.id).toBe('attach-gauges');
  });
});

describe('worked example — end to end', () => {
  it('a correct sequence finishes with the scene state and readings the tasks produced', () => {
    const view = run(correctRun);
    expect(view.identifiedPartIds).toEqual(['compressor', 'capacitor']);
    expect(view.partStates['disconnect']).toBe('open');
    expect(view.attachments).toEqual({ 'service-valves': 'manifold-gauge-set' });
    expect(view.readings.find((reading) => reading.id === 'superheat')?.value).toBe(10);
    expect(view.readings.find((reading) => reading.id === 'subcooling')?.value).toBe(10);
  });

  it('pressure readings stay unavailable until the gauges are attached', () => {
    const before = run(correctRun.slice(0, 3));
    expect(before.readings.map((reading) => reading.id)).toEqual(['disconnect-state']);
    const after = run(correctRun.slice(0, 4));
    expect(after.readings.map((reading) => reading.id)).toContain('superheat');
  });

  it('accepts readings inside the tolerance and rejects those outside it', () => {
    for (const value of [9, 10, 11]) {
      const view = run([...correctRun.slice(0, 4), { type: 'submit-reading', taskId: 'read-superheat', value }]);
      expect(view.finished).toBe(true);
      expect(view.score).toBe(100);
    }
    const rejected = run([
      ...correctRun.slice(0, 4),
      { type: 'submit-reading', taskId: 'read-superheat', value: 25 },
    ]);
    expect(rejected.finished).toBe(false);
    expect(rejected.feedback?.kind).toBe('retry');
  });

  it('a mixed wrong-then-right run lands on the expected deductions', () => {
    const view = run([
      { type: 'interact-part', taskId: 'identify-compressor', partId: 'contactor' },
      ...correctRun.slice(0, 2),
      { type: 'set-part-state', taskId: 'isolate-power', partId: 'disconnect', value: 'closed' },
      correctRun[2],
      {
        type: 'attach-tool',
        taskId: 'attach-gauges',
        toolId: 'vacuum-pump',
        partId: 'service-valves',
      },
      correctRun[3],
      { type: 'submit-reading', taskId: 'read-superheat', value: 30 },
      correctRun[4],
    ]);
    expect(view.finished).toBe(true);
    // Four mistakes: wrong part, energized disconnect (safety), wrong tool,
    // wrong reading → 100 − 40.
    expect(view.score).toBe(60);
    expect(view.passed).toBe(false);
  });

  it('the client view never carries answer keys', () => {
    const view = run([]);
    const task = view.task;
    expect(task).not.toBeNull();
    expect(Object.keys(task ?? {})).not.toContain('partId');
    const stateView = run(correctRun.slice(0, 2));
    for (const option of stateView.task?.stateOptions ?? [])
      expect(Object.keys(option).sort()).toEqual(['label', 'value']);
    const toolView = run(correctRun.slice(0, 3));
    for (const option of toolView.task?.toolOptions ?? [])
      expect(Object.keys(option).sort()).toEqual(['id', 'label']);
  });
});

describe('action-log shape — shared history envelope', () => {
  it('3D actions round-trip through the route history envelope and replay identically', () => {
    const envelope = {
      schemaVersion: 1 as const,
      simulationId: example.id,
      contentVersion: example.version,
      revision: correctRun.length,
      events: correctRun.map((action, index) => ({
        requestId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        expectedRevision: index,
        action,
      })),
    };
    const revived = JSON.parse(JSON.stringify(envelope)) as typeof envelope;
    expect(revived.events.map((event) => event.expectedRevision)).toEqual([0, 1, 2, 3, 4]);
    const fromLog = run(revived.events.map((event) => event.action));
    const direct = run(correctRun);
    expect(fromLog.score).toBe(direct.score);
    expect(fromLog.passed).toBe(direct.passed);
    expect(fromLog.identifiedPartIds).toEqual(direct.identifiedPartIds);
  });
});
